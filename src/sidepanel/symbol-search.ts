/**
 * Symbol search: find any of the ~700 indexed symbols and structural
 * templates by describing them – "for all", "open face R", "square root" –
 * without knowing the LaTeX command. Two boxes share it: the Symbols search,
 * at the top of the Symbols section above the curated category tabs, and the
 * quick search that Ctrl+/ opens under the equation field.
 *
 * The searchable index (src/assets/symbol-index.json, via symbol-index.ts)
 * and the MiniSearch engine are both lazy-loaded on first use, so the
 * panel's first paint never pays for them. No network is involved at any
 * point.
 *
 * Accessibility: the ARIA 1.2 editable-combobox pattern. The input is a
 * combobox controlling an inline listbox (in document flow, like the matrix
 * picker – nothing is overlaid or clipped); Arrow keys move the active
 * option via aria-activedescendant. In the Symbols box, Enter inserts
 * without moving focus (the palette convention – consecutive inserts cost
 * one keypress each) and Escape closes the list, then clears the query, then
 * returns to the equation field; the quick search closes on either and hands
 * focus back to the field. Result counts are announced politely, and every option is
 * named by its description ("For all"), never by its glyph.
 */
import type { EditorController, UserEntry } from './editor';
import { SEARCH_SHORTCUT_KEYS } from './shortcut-labels';
import { createOption, displayName, setActiveOption, shownCommand } from './symbol-list';
import type { ListEntry } from './symbol-list';
import { loadSymbolIndex } from './symbol-index';
import { addRecent } from './recent';
import { announce } from './a11y';
import { bindPart, bindToSettings } from './part-visibility';
import { getLibraryEntries, onLibraryChange } from './library';
import type { LibraryEntry } from './library';
import { spokenName } from './name-maths';
import { getShortcuts, onShortcutsChange } from './shortcuts';
import { fromLibrary, fromShortcut, insertUserEntry } from './triggers';
import type { Shortcut } from './shortcuts';
import { CATEGORIES } from './palette-categories';

/** Shown and announced when a search finds nothing. */
const NO_MATCH = 'No matching symbols – try a shorter word';

export interface SymbolEntry extends ListEntry {
  /**
   * Set on the user's own hits only: the library formula or shortcut, which
   * inserts through the same path as its tab's row. Such a hit's `u` is
   * empty – the result row renders the saved LaTeX itself in the glyph slot
   * instead.
   */
  own?: UserEntry & { trigger?: string };
}

interface SearchEngine {
  /**
   * The best matches – all of them up to SHOW_ALL_UP_TO, otherwise the
   * first MAX_RESULTS, or every one when `all` is set – and how many
   * matched in all.
   */
  search(query: string, all?: boolean): { entries: SymbolEntry[]; total: number };
}

const MAX_RESULTS = 8;
/** Up to this many matches all show: paging away one or two rows saves nothing. */
const SHOW_ALL_UP_TO = 10;
const SEARCH_DEBOUNCE_MS = 150;

/** How a MiniSearch document is built from one of the user's own entries. */
interface OwnEntries<E extends { id: string }> {
  /** Document id prefix: `u:` library, `k:` shortcuts (`s:` is built in). */
  prefix: string;
  get: () => readonly E[];
  onChange: (listener: (entries: readonly E[]) => void) => void;
  /** The searchable prose; a change here re-indexes the document. */
  doc: (entry: E) => { d: string; a: string };
  hit: (entry: E) => SymbolEntry;
}

function ownHit(own: UserEntry & { trigger?: string }): SymbolEntry {
  return { c: own.body, u: '', d: `${own.name}; ${own.keywords ?? ''}`, own };
}

const LIBRARY: OwnEntries<LibraryEntry> = {
  prefix: 'u:',
  get: getLibraryEntries,
  onChange: onLibraryChange,
  doc: (entry) => ({
    d: `${entry.name}; ${spokenName(entry.name)}; ${entry.keywords ?? ''}`,
    a: entry.category ?? '',
  }),
  hit: (entry) => ownHit(fromLibrary(entry)),
};

// A shortcut is found by its name, its keywords or the trigger letters
// themselves ("dx" finds \dx), and shows as `\trigger` in the command slot.
const SHORTCUTS: OwnEntries<Shortcut> = {
  prefix: 'k:',
  get: getShortcuts,
  onChange: onShortcutsChange,
  doc: (entry) => ({ d: `${entry.name ?? ''}; ${entry.keywords ?? ''}`, a: entry.trigger }),
  hit: (entry) => ownHit(fromShortcut(entry)),
};

/**
 * How much a built-in entry's rank is raised: double for a symbol one of the
 * Symbols keys inserts (the panel's measure of a common one), and a little
 * less for each word its name runs past one. "integral" then finds ∫ before
 * the clockwise contour integrals, whose longer names repeat the word.
 */
function commonness(entry: SymbolEntry, keyed: ReadonlySet<string>): number {
  const words = displayName(entry).split(/[\s,]+/).length;
  return ((keyed.has(entry.c) ? 2 : 1) * (WRITTEN_MOST[entry.c] ?? 1)) / (1 + 0.15 * (words - 1));
}

/**
 * Keyed symbols that are written far more often than their neighbours on
 * the same key row, raised further still: "arrow" leads with →, then ←, ↔
 * and ⇒, ahead of ↑ and ↓, whose shorter names would otherwise win.
 */
const WRITTEN_MOST: Readonly<Record<string, number>> = {
  '\\to': 2.2,
  '\\leftarrow': 1.8,
  '\\leftrightarrow': 2,
  '\\Rightarrow': 1.5,
};

/** Built-in entries indexed per task while the search index builds. */
const INDEX_SLICE = 64;

let enginePromise: Promise<SearchEngine | null> | null = null;

/**
 * Load MiniSearch and the bundled index on first call; every later call
 * returns the same promise. Resolves to null (search quietly disabled) if
 * either fails to load or the index shape is from a different version.
 *
 * Library entries live in the SAME index as the built-ins – a fourth
 * insertion route on the existing machinery, not a parallel system.
 * Document ids are namespaced (`s:<index>` built-in, `u:<uuid>` library);
 * library mutations stream in live through onLibraryChange (guarded –
 * search degrades quietly, never breaks), and user entries get a modest
 * ranking boost so "my standard deviation" beats a fuzzy built-in match
 * without ever outranking an exact one ("sigma" still finds Σ first).
 */
export function loadSearchEngine(): Promise<SearchEngine | null> {
  enginePromise ??= (async () => {
    try {
      const [{ default: MiniSearch }, indexEntries] = await Promise.all([
        import('minisearch'),
        loadSymbolIndex(),
      ]);
      if (indexEntries === null) return null;
      const mini = new MiniSearch({ fields: ['d', 'a'] });
      // In slices, each its own task, so a key pressed while the index builds
      // paints between two slices rather than after the whole index.
      await mini.addAllAsync(
        indexEntries.map((entry, index) => ({ id: `s:${index}`, d: entry.d, a: entry.a ?? '' })),
        { chunkSize: INDEX_SLICE },
      );

      // The user's own side of the index, kept in step with each store. The
      // hit is built from these maps, so an entry whose searchable prose is
      // unchanged (new body, trigger or usage) is refreshed without
      // re-indexing.
      const hits = new Map<string, () => SymbolEntry>();
      const track = <E extends { id: string }>(own: OwnEntries<E>): void => {
        const indexed = new Map<string, E>();
        const key = (entry: E): string => JSON.stringify(own.doc(entry));
        const sync = (entries: readonly E[]): void => {
          try {
            const seen = new Set<string>();
            for (const entry of entries) {
              seen.add(entry.id);
              const previous = indexed.get(entry.id);
              const docId = own.prefix + entry.id;
              if (previous === undefined) {
                mini.add({ id: docId, ...own.doc(entry) });
              } else if (key(previous) !== key(entry)) {
                mini.replace({ id: docId, ...own.doc(entry) });
              }
              indexed.set(entry.id, entry);
              hits.set(docId, () => own.hit(entry));
            }
            for (const id of [...indexed.keys()]) {
              if (seen.has(id)) continue;
              mini.discard(own.prefix + id);
              indexed.delete(id);
              hits.delete(own.prefix + id);
            }
          } catch (error) {
            console.error('Search sync failed:', error);
          }
        };
        sync(own.get());
        own.onChange(sync);
      };
      track(LIBRARY);
      track(SHORTCUTS);

      const keyed = new Set(CATEGORIES.flatMap((category) => category.items.map((item) => item.latex)));
      const boosts = indexEntries.map((entry) => commonness(entry, keyed));

      return {
        search: (query: string, all = false) => {
          const found = mini.search(query, {
            prefix: true,
            fuzzy: 0.15,
            boost: { d: 3 }, // colloquial names outrank formal aliases
            // Keep typo tolerance, but never let a fuzzy match on a boosted
            // field outrank an exact match ("reals" must find ℝ, not \Re).
            weights: { fuzzy: 0.2, prefix: 0.75 },
            combineWith: 'AND',
            // Common built-ins first; the user's own entries rank as a key's
            // symbol does.
            boostDocument: (docId) => {
              const id = String(docId);
              return id.startsWith('s:') ? (boosts[Number(id.slice(2))] ?? 1) : 2;
            },
          });
          // Two built-in entries a row would show alike – one glyph, one
          // command (the integral template and the bare integral sign are
          // both ∫ \int) – are one choice to the reader: the better-ranked
          // stands for both, and the count is of rows, not of entries.
          const commands = new Set<string>();
          const entries: SymbolEntry[] = [];
          let total = 0;
          for (const result of found) {
            const id = String(result.id);
            if (id.startsWith('s:')) {
              const entry = indexEntries[Number(id.slice(2))];
              if (entry === undefined) continue;
              const looks = `${entry.u} ${shownCommand(entry.c)}`;
              if (commands.has(looks)) continue;
              commands.add(looks);
              total++;
              if (all || entries.length < SHOW_ALL_UP_TO) entries.push(entry);
            } else {
              total++;
              if (!all && entries.length >= SHOW_ALL_UP_TO) continue;
              const entry = hits.get(id)?.();
              if (entry !== undefined) entries.push(entry);
            }
          }
          if (!all && total > SHOW_ALL_UP_TO) entries.length = Math.min(entries.length, MAX_RESULTS);
          return { entries, total: Math.max(total, entries.length) };
        },
      };
    } catch (error) {
      console.error('Symbol search is unavailable:', error);
      return null;
    }
  })();
  return enginePromise;
}

/** One search box and its results, before either owner adds its own keys. */
export interface SearchCombobox {
  label: HTMLLabelElement;
  input: HTMLInputElement;
  count: HTMLParagraphElement;
  listbox: HTMLUListElement;
  empty: HTMLParagraphElement;
  /** "Draw instead", shown with the no-matches note when drawing is on offer. */
  drawInstead: HTMLButtonElement;
  /** Whether "Draw instead" is showing. */
  isOfferingDraw: () => boolean;
  /** Close the list and orphan any search still pending or in flight. */
  close: () => void;
  /** Whether the list or the no-matches note is showing. */
  isShowingResults: () => boolean;
  /**
   * For the owner's focusout handler: true when focus went to the equation
   * field within the grace window after the box gained it, in which case the
   * box has been refocused and must not close.
   */
  keepFocusFromField: (event: FocusEvent) => boolean;
  /** Send focus to the equation field on purpose, which the grace above must not undo. */
  focusField: () => void;
}

/**
 * Each search's class names, written out whole so the stylesheet check can
 * see that every rule in styles.css has an element to style.
 */
const COMBOBOX_CLASSES = {
  'symbol-search': {
    input: 'symbol-search__input',
    count: 'symbol-search__count',
    list: 'symbol-search__list',
    empty: 'symbol-search__empty',
    draw: 'symbol-search__draw',
  },
  'quick-search': {
    input: 'quick-search__input',
    count: 'quick-search__count',
    list: 'quick-search__list',
    empty: 'quick-search__empty',
    draw: 'quick-search__draw',
  },
} as const;

/**
 * "3 results", or "8 of 24 results" when the list shows only the best: the
 * line says where the list ends and that a longer query narrows it.
 */
function resultCount(shown: number, total: number): string {
  if (total > shown) return `${shown} of ${total} results`;
  return `${shown} result${shown === 1 ? '' : 's'}`;
}

/** Longer than MathLive's deferred field focus, shorter than a keypress. */
const FIELD_REFOCUS_GRACE_MS = 150;

export interface SearchComboboxOptions {
  /** Id prefix (`<prefix>-input`, `<prefix>-listbox`) and class set. */
  prefix: keyof typeof COMBOBOX_CLASSES;
  /**
   * Where focus goes after Enter inserts: 'stay' keeps it in the box so the
   * next search costs nothing; 'field' hands it to the equation field.
   * Asked at each Enter, since the Symbols box answers differently when
   * Ctrl+/ brought the user there from the field.
   */
  afterEnter: () => 'stay' | 'field';
  /** Called when the results list or the no-matches note opens or closes. */
  onListToggle?: (open: boolean) => void;
  /** Called after every insertion, whichever way it was made. */
  onInserted?: () => void;
  /** Offered with the no-matches note: go and draw the symbol instead. */
  onDraw?: () => void;
}

/**
 * The combobox both searches share: a labelled input controlling an inline
 * listbox, a result count, a no-matches note, the debounced search, arrow
 * keys and Enter. Escape, Tab and leaving the box are the owner's to handle,
 * since the Symbols box and the quick search close differently.
 */
function createSearchCombobox(
  editor: EditorController,
  { prefix, afterEnter, onListToggle, onInserted, onDraw }: SearchComboboxOptions,
): SearchCombobox {
  const classes = COMBOBOX_CLASSES[prefix];
  const label = document.createElement('label');
  label.className = 'field__label';
  label.htmlFor = `${prefix}-input`;
  label.textContent = 'Find a symbol';

  const input = document.createElement('input');
  input.type = 'text';
  input.id = `${prefix}-input`;
  input.className = `field__control ${classes.input}`;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', `${prefix}-listbox`);
  input.setAttribute('aria-autocomplete', 'list');
  input.autocomplete = 'off';
  input.spellcheck = false;

  // A visible "N results" caption above the list (the live announcement
  // below says the same words for screen readers, so this one stays quiet).
  const count = document.createElement('p');
  count.className = classes.count;
  count.hidden = true;

  const listbox = document.createElement('ul');
  listbox.id = `${prefix}-listbox`;
  listbox.className = `symbol-list ${classes.list}`;
  listbox.setAttribute('role', 'listbox');
  listbox.setAttribute('aria-label', 'Matching symbols');
  listbox.hidden = true;

  const empty = document.createElement('p');
  empty.className = classes.empty;
  empty.textContent = NO_MATCH;
  empty.hidden = true;

  // A search that finds nothing is often a symbol whose name is not known,
  // which is what Draw is for.
  const drawInstead = document.createElement('button');
  drawInstead.type = 'button';
  drawInstead.className = `btn btn--secondary btn--slim ${classes.draw}`;
  drawInstead.textContent = 'Draw instead';
  drawInstead.hidden = true;
  if (onDraw) drawInstead.addEventListener('click', onDraw);

  let results: SymbolEntry[] = [];
  /** How many matched in all; the list shows every match up to ten, else the best eight. */
  let total = 0;
  /** The query whose results are listed, for "Show all" to search again. */
  let listedQuery = '';
  let activeIndex = 0;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let announceTimer: ReturnType<typeof setTimeout> | undefined;
  // Bumped by close(): a search that was already awaiting the engine when
  // the list was dismissed must throw its results away, not re-open it.
  let searchGeneration = 0;

  const optionId = (index: number): string => `${prefix}-option-${index}`;

  // Whether the list or the no-matches note is showing: the owner makes
  // room for either.
  let showing = false;
  const syncShowing = (): void => {
    const now = !listbox.hidden || !empty.hidden;
    if (now === showing) return;
    showing = now;
    onListToggle?.(now);
  };
  const setEmpty = (shown: boolean): void => {
    empty.hidden = !shown;
    drawInstead.hidden = !shown || onDraw === undefined;
    syncShowing();
  };
  const setListOpen = (open: boolean): void => {
    listbox.hidden = !open;
    count.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    syncShowing();
  };

  // A list cut short ends in one more option, "Show all N", so the rest
  // are a keypress away; it is an option like the rows above it, so the
  // list stays a listbox that arrow keys and Enter move through.
  const showAllId = `${prefix}-option-all`;
  const hasShowAll = (): boolean => total > results.length;
  const rowCount = (): number => results.length + (hasShowAll() ? 1 : 0);

  const setActive = (index: number): void => {
    const rows = rowCount();
    if (rows === 0) return;
    activeIndex = ((index % rows) + rows) % rows;
    setActiveOption(listbox, activeIndex);
    input.setAttribute('aria-activedescendant', activeIndex < results.length ? optionId(activeIndex) : showAllId);
  };

  const close = (): void => {
    // Dismissal must stick: cancel the pending debounce and orphan any
    // search already in flight, or either would re-open the list unbidden.
    searchGeneration++;
    clearTimeout(searchTimer);
    clearTimeout(announceTimer);
    setListOpen(false);
    setEmpty(false);
    input.removeAttribute('aria-activedescendant');
  };

  const insertEntry = (entry: SymbolEntry, focusField: boolean): void => {
    // Focus sent to the field on purpose; the refocus grace must not undo it.
    if (focusField) focusedAt = -Infinity;
    // A queued result-count announcement must not overwrite this one.
    clearTimeout(announceTimer);
    // The user's own entries never join Recent (a 12-slot glyph
    // convenience); their own most-recently-used order is the equivalent.
    if (entry.own !== undefined) {
      insertUserEntry(editor, entry.own, focusField);
    } else {
      const name = displayName(entry);
      editor.insert(entry.c, { focus: focusField });
      addRecent({ glyph: entry.u, label: name, latex: entry.c });
      announce(`Inserted ${name}`);
    }
    if (focusField) close(); // done searching, caret back in view
    onInserted?.();
  };

  const render = (): void => {
    listbox.replaceChildren();
    if (results.length === 0) {
      setListOpen(false);
      setEmpty(input.value.trim() !== '');
      input.removeAttribute('aria-activedescendant');
      return;
    }
    setEmpty(false);
    results.forEach((entry, index) => {
      // The user's own hit has no single glyph: render the saved LaTeX
      // itself. Rows render eagerly: a short list is ten at most, and the
      // user's own entries are few even in a full list.
      const { own } = entry;
      const option = createOption({
        id: optionId(index),
        label: displayName(entry),
        ...(own ? { glyphLatex: entry.c } : { glyph: entry.u }),
        command: own ? (own.trigger !== undefined ? `\\${own.trigger}` : '') : entry.c,
      });
      // Keep the caret in the maths field: a click must not move focus first.
      option.addEventListener('mousedown', (event) => event.preventDefault());
      option.addEventListener('click', () => insertEntry(entry, true));
      option.addEventListener('mouseenter', () => setActive(index));
      listbox.appendChild(option);
    });
    if (hasShowAll()) {
      const more = document.createElement('li');
      more.id = showAllId;
      more.className = 'symbol-list__option symbol-list__show-all';
      more.setAttribute('role', 'option');
      more.setAttribute('aria-selected', 'false');
      more.textContent = `Show all ${total}`;
      more.setAttribute('aria-label', `Show all ${total} results`);
      more.addEventListener('mousedown', (event) => event.preventDefault());
      more.addEventListener('click', () => void showAll());
      more.addEventListener('mouseenter', () => setActive(results.length));
      listbox.appendChild(more);
    }
    count.textContent = resultCount(results.length, total);
    setListOpen(true);
    setActive(0);
  };

  // Every match, with the highlight on the first row that was not shown
  // before, so the reader carries on from where the short list ended.
  const showAll = async (): Promise<void> => {
    const engine = await loadSearchEngine();
    if (engine === null || input.value.trim() !== listedQuery) return;
    const firstNew = results.length;
    ({ entries: results, total } = engine.search(listedQuery, true));
    render();
    setActive(firstNew);
    clearTimeout(announceTimer);
    announce(resultCount(results.length, total));
  };

  const runSearch = async (): Promise<void> => {
    const query = input.value.trim();
    const generation = searchGeneration;
    if (query === '') {
      results = [];
      total = 0;
      render();
      return;
    }
    const engine = await loadSearchEngine();
    // Superseded while awaiting: the query changed, or close() dismissed the
    // list (blur, Escape) – a stale search must not re-open it.
    if (engine === null || generation !== searchGeneration || input.value.trim() !== query) {
      return;
    }
    ({ entries: results, total } = engine.search(query));
    listedQuery = query;
    render();
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      if (input.value.trim() !== query) return;
      announce(
        results.length === 0 ? NO_MATCH : resultCount(results.length, total),
      );
    }, 400);
  };

  input.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void runSearch(), SEARCH_DEBOUNCE_MS);
  });
  // Warm the engine up as soon as the user shows intent, so the first
  // results appear without a load hiccup.
  input.addEventListener('focus', () => void loadSearchEngine(), { once: true });
  // MathLive finishes focusing its field on a 60 ms timer, so a field focused
  // just before the box took focus (Escape back to it, a click on it) takes
  // focus back a moment later. That is not the user leaving the box.
  let focusedAt = -Infinity;
  input.addEventListener('focus', () => {
    focusedAt = performance.now();
  });

  input.addEventListener('keydown', (event: KeyboardEvent) => {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (listbox.hidden && input.value.trim() !== '') {
          event.preventDefault();
          void runSearch();
          return;
        }
        if (!listbox.hidden && results.length > 0) {
          event.preventDefault();
          setActive(activeIndex + (event.key === 'ArrowDown' ? 1 : -1));
        }
        return;
      }
      case 'Enter': {
        if (listbox.hidden) return;
        const entry = results[activeIndex];
        if (entry) {
          event.preventDefault();
          insertEntry(entry, afterEnter() === 'field');
        } else if (activeIndex === results.length && hasShowAll()) {
          event.preventDefault();
          void showAll();
        }
        return;
      }
      default:
        return;
    }
  });

  return {
    label,
    input,
    count,
    listbox,
    empty,
    drawInstead,
    isOfferingDraw: () => !drawInstead.hidden,
    close,
    isShowingResults: () => !listbox.hidden || !empty.hidden,
    keepFocusFromField: (event: FocusEvent): boolean => {
      const to = event.relatedTarget;
      const toField = to instanceof Element && to.closest('math-field') !== null;
      if (!toField || performance.now() - focusedAt >= FIELD_REFOCUS_GRACE_MS) return false;
      setTimeout(() => input.focus(), 0);
      return true;
    },
    focusField: () => {
      focusedAt = -Infinity;
      editor.focus();
    },
  };
}

/**
 * The Symbols box, as the quick search sees it: while the box is on screen,
 * Ctrl+/ goes to it rather than opening a second "Find a symbol" over it.
 */
interface SymbolsBox {
  isShowing: () => boolean;
  /** Focus the box with its query selected, in the quick search's manner. */
  enter: () => void;
  /** Whether focus is in the box by way of `enter`. */
  isEntered: () => boolean;
  /** Clear the box; with `toField`, hand focus back to the equation field. */
  leave: (toField: boolean) => void;
}

let symbolsBox: SymbolsBox | null = null;

export interface SymbolSearchOptions {
  /** Called when the results or the no-matches note show or go, so the caller can make room. */
  onListToggle?: (open: boolean) => void;
  /** Offered when nothing matches: open Draw. */
  onDraw?: () => void;
}

/**
 * The Symbols search box, above the category chips: for browsing, so Enter
 * inserts and keeps focus here for the next search.
 */
export function createSymbolSearch(
  editor: EditorController,
  { onListToggle, onDraw }: SymbolSearchOptions = {},
): HTMLElement {
  const root = document.createElement('div');
  root.className = 'symbol-search';

  // Set while the user is here by Ctrl+/ from elsewhere: the box then
  // behaves as the quick search does – Enter inserts and goes back to the
  // field, Escape goes straight back – until focus leaves it.
  let fromShortcut = false;
  const search = createSearchCombobox(editor, {
    prefix: 'symbol-search',
    afterEnter: () => (fromShortcut ? 'field' : 'stay'),
    onInserted: () => {
      if (fromShortcut) leave(false);
    },
    ...(onListToggle ? { onListToggle } : {}),
    ...(onDraw ? { onDraw } : {}),
  });
  const { input, close } = search;
  input.setAttribute('aria-keyshortcuts', SEARCH_SHORTCUT_KEYS);

  const leave = (toField: boolean): void => {
    fromShortcut = false;
    close();
    input.value = '';
    if (toField) search.focusField();
  };
  symbolsBox = {
    // checkVisibility is missing outside a browser (the unit tests' DOM).
    isShowing: () => !root.hidden && typeof input.checkVisibility === 'function' && input.checkVisibility(),
    enter: () => {
      fromShortcut = true;
      input.scrollIntoView({ block: 'nearest' });
      input.focus();
      input.select();
    },
    isEntered: () => fromShortcut && document.activeElement === input,
    leave,
  };

  input.addEventListener('keydown', (event: KeyboardEvent) => {
    switch (event.key) {
      case 'Escape': {
        // Progressive: close the list, then clear the query, then return to
        // the equation field (the palette's Escape convention). Reached by
        // Ctrl+/, it goes straight back, as the quick search does.
        event.preventDefault();
        event.stopPropagation();
        if (fromShortcut) {
          leave(true);
        } else if (search.isShowingResults()) {
          close();
        } else if (input.value !== '') {
          input.value = '';
        } else {
          search.focusField();
        }
        return;
      }
      case 'Tab':
        // Forward Tab reaches "Draw instead" when it is on offer.
        if (!event.shiftKey && search.isOfferingDraw()) return;
        close();
        return;
      default:
        return;
    }
  });
  search.drawInstead.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
    input.focus();
  });

  // Close the list when focus genuinely leaves the search (not when it moves
  // into the listbox scrollbar or bounces within the component). close()
  // also cancels the pending debounce and orphans any in-flight search, so
  // the list cannot pop open again under an unfocused input.
  root.addEventListener('focusout', (event: FocusEvent) => {
    if (root.contains(event.relatedTarget as Node | null)) return;
    if (search.keepFocusFromField(event)) return;
    // A visit by Ctrl+/ leaves nothing behind, as the quick search does not.
    if (fromShortcut) input.value = '';
    fromShortcut = false;
    close();
  });

  // The search box is one of the pieces of interface a user can switch off
  // (Settings › Interface), so a box that has just left the screen must not
  // leave its results list showing under it. The row goes with the box,
  // rather than holding a blank band above the categories.
  bindPart('symbolSearch', input);
  bindToSettings((settings) => {
    if (!settings.parts.symbolSearch) close();
    root.hidden = !settings.parts.symbolSearch;
  });

  root.append(search.label, input);
  root.append(search.count, search.listbox, search.empty, search.drawInstead);
  return root;
}

/** The quick search, as main.ts wires it to the shortcut and the menus. */
export interface QuickSearch {
  root: HTMLElement;
  /** Open it with an empty query and focus in its box. */
  open: () => void;
  /** Close it; with `toField`, hand focus back to the equation field. */
  close: (toField: boolean) => void;
  isOpen: () => boolean;
}

/**
 * The quick search: a search box that opens over the workspace, under the
 * copy buttons and the tab bar, so a symbol can be found by description
 * without leaving the equation. While the Symbols tab's own box is on
 * screen it opens nothing and sends the user to that box instead, so the
 * panel never shows two "Find a symbol" boxes. It is transient – a pick
 * inserts at the caret, closes the box and puts focus back in the field;
 * Escape or Tab closes it without inserting, and so does focus leaving it.
 * Always reachable, whichever pieces of the workspace are switched off.
 */
export function createQuickSearch(
  editor: EditorController,
  { onDraw }: { onDraw?: () => void } = {},
): QuickSearch {
  const root = document.createElement('div');
  root.className = 'quick-search';
  root.hidden = true;

  const search = createSearchCombobox(editor, {
    prefix: 'quick-search',
    afterEnter: () => 'field',
    onInserted: () => close(false),
    ...(onDraw
      ? {
          onDraw: () => {
            close(false);
            onDraw();
          },
        }
      : {}),
  });
  const { input } = search;
  input.setAttribute('aria-keyshortcuts', SEARCH_SHORTCUT_KEYS);

  function close(toField: boolean): void {
    if (root.hidden) return;
    search.close();
    root.hidden = true;
    input.value = '';
    if (toField) search.focusField();
  }

  input.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key !== 'Escape' && event.key !== 'Tab') return;
    // Forward Tab reaches "Draw instead" when it is on offer.
    if (event.key === 'Tab' && !event.shiftKey && search.isOfferingDraw()) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  search.drawInstead.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });

  root.addEventListener('focusout', (event: FocusEvent) => {
    if (root.contains(event.relatedTarget as Node | null)) return;
    if (search.keepFocusFromField(event)) return;
    close(false);
  });

  root.append(search.label, input, search.count, search.listbox, search.empty, search.drawInstead);

  return {
    root,
    open: () => {
      if (symbolsBox?.isShowing()) {
        symbolsBox.enter();
        return;
      }
      root.hidden = false;
      input.value = '';
      input.focus();
      root.scrollIntoView({ block: 'nearest' });
    },
    close: (toField: boolean) => {
      if (!root.hidden) close(toField);
      else if (symbolsBox?.isEntered()) symbolsBox.leave(toField);
    },
    isOpen: () => !root.hidden || symbolsBox?.isEntered() === true,
  };
}

/**
 * Install the panel-wide `Ctrl+/` (`Cmd+/` on a Mac) shortcut: open the
 * quick search (or go to the Symbols box, while that is on screen) from
 * anywhere in the panel, or, pressed again while it is open, close it and
 * go back to the field.
 *
 * Matched on `key`, not `code`: `/` sits on different physical keys across
 * layouts, and neither Ctrl nor Cmd changes the character it produces (the
 * reason Alt+C and Alt+S match on `code` instead). Handled in the capture
 * phase so it reaches the shortcut even while focus is inside MathLive's
 * shadow root. Returns an unsubscribe function.
 */
export function installSymbolSearchShortcut(quick: Pick<QuickSearch, 'open' | 'close' | 'isOpen'>): () => void {
  const onKeydown = (event: KeyboardEvent): void => {
    if (event.key !== '/' || event.altKey || event.shiftKey) return;
    // Exactly one of the two: Ctrl+Cmd+/ is somebody else's shortcut.
    if (event.ctrlKey === event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (quick.isOpen()) quick.close(true);
    else quick.open();
  };
  document.addEventListener('keydown', onKeydown, { capture: true });
  return () => document.removeEventListener('keydown', onKeydown, { capture: true });
}
