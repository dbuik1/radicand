/**
 * The list view the Library and Shortcuts tabs share: a status line, a
 * filter, one roving-tabindex list of [Insert][Edit] rows, the Export,
 * Import and starter-set tools, and a form that takes the list's place
 * while it is open. Each tab supplies what differs – its store, how a row
 * reads, its add and edit forms and what its import checks – and gets the
 * same behaviour and the same words for everything else.
 *
 * One list element lives for the view's lifetime: its keyboard wiring is
 * created once and reads `buttons`, which every rebuild refills in place.
 * Rows are cached per entry object (a store replaces an entry's object
 * when it changes), so typing in the filter re-renders nothing, and focus
 * inside the list lands on the same entry after a rebuild.
 *
 * Previews render lazily, when a row scrolls into view, with a session
 * cache: eagerly rendering thousands of previews is the one measured jank
 * hazard at scale.
 *
 * Delete asks for a second press and leaves an Undo until the next change.
 * Every committing step reports its result and moves focus somewhere that
 * names what comes next.
 */
import { convertLatexToMarkup } from 'mathlive';
import { announce, clearResult, report } from './a11y';
import { wireRovingTabindex } from './roving';
import { previewLatex, radioGroup } from './library-form';
import { renderName } from './name-maths';
import { foldForMatch } from './entry-store';
import type { ImportResult, ImportStrategy, StoredEntry } from './entry-store';

/** Session cache of rendered previews, keyed by LaTeX. */
const previewCache = new Map<string, string>();

export function renderPreview(target: HTMLElement, latex: string): void {
  let markup = previewCache.get(latex);
  if (markup === undefined) {
    try {
      markup = convertLatexToMarkup(previewLatex(latex));
    } catch {
      markup = '';
    }
    previewCache.set(latex, markup);
  }
  target.innerHTML = markup;
}

export function button(text: string, className = 'btn btn--secondary'): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = text;
  return btn;
}

/** "a", "a and b", "a, b and c". */
export function listed(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** The store calls the view makes; both entry stores provide them. */
export interface EntryListStore<E extends StoredEntry> {
  get(): readonly E[];
  onChange(listener: (entries: readonly E[], kind: 'content' | 'usage') => void): () => void;
  isReadOnly(): boolean;
  /** Why the stored entries could not be read, or null once they were. */
  loadProblem(): string | null;
  delete(id: string): boolean;
  restore(entry: E): boolean;
  exportJson(): string;
  parseFile(text: string): E[] | null;
  hasSeeded(): boolean;
  removeSeeded(): number;
}

/** What one row shows: built once per entry object. */
export interface RowContent {
  /** The Insert button's children. */
  content: Node[];
  /** The Insert button's accessible name. */
  label: string;
  /** A tooltip, where the visible text can be cut short. */
  title?: string;
  /** The text the filter matches against, folded by foldForMatch. */
  search: string;
  /** Elements to fill with rendered LaTeX once the row is on screen. */
  previews: { target: HTMLElement; latex: string }[];
}

/** A heading the list groups rows under. */
export interface RowGroup {
  /** The heading's text. */
  label: string;
  /** Groups show in ascending rank. */
  rank: number;
}

/** What a form needs from the view that hosts it. */
export interface FormHooks {
  /** The edit form's Delete control. */
  deleteButton: HTMLButtonElement;
  /** Back to the list, focusing `target` when it is on screen. */
  close: (target?: HTMLElement | null) => void;
}

export interface ImportPlan {
  /** A sentence after "file.json holds 4 shortcuts." */
  summary?: string;
  /** Extra lines and choices for the import form, under the strategy. */
  parts: HTMLElement[];
  /** Import with the chosen strategy; returns what the result line adds. */
  run: (strategy: ImportStrategy) => { result: ImportResult; skipped: number; note: string };
}

export interface EntryListConfig<E extends StoredEntry> {
  /** Prefix for element ids: `${id}-filter`. */
  id: string;
  /** What one entry is called, in the singular and plural. */
  noun: { one: string; many: string };
  store: EntryListStore<E>;
  exportFileName: string;
  /** A document to read beside the JSON backup, offered under Import and export. */
  documentExport?: {
    label: string;
    fileName: string;
    type: string;
    build: (entries: readonly E[]) => string;
  };
  /** How an entry is named on screen (may hold maths between $ signs). */
  displayName: (entry: E) => string;
  /** The same name as words, for announcements. */
  spokenName: (entry: E) => string;
  row: (entry: E) => RowContent;
  insert: (entry: E, focusField: boolean) => void;
  /** The entries in display order; called again after `reorder()`. */
  order: (entries: readonly E[]) => E[];
  /** A filter beyond the text filter, such as a category. */
  matches?: (entry: E) => boolean;
  /**
   * The heading a row sits under, or null for no headings. Headings show
   * once the rows on screen span two groups or more; within a group the
   * rows keep `order`.
   */
  group?: (entry: E) => RowGroup | null;
  /** Controls beside the filter: a sort order, an Add button. */
  extraControls?: HTMLElement[];
  /**
   * Above everything in the list view: the Library's Save button, the
   * view's one filled button whether or not the list has entries.
   */
  leading?: HTMLElement;
  /** Shown in place of the list while there are no entries. */
  emptyView?: HTMLElement;
  /** While there are no entries, a line above `leading` saying what fills the list. */
  emptyIntro?: HTMLElement;
  editForm: (entry: E, hooks: FormHooks) => HTMLElement;
  starter: {
    addLabel: string;
    removeLabel: string;
    /** Add the set; returns how many entries it added. */
    add: () => number;
    /** How many of the set are not in the list yet; none hides the Add button. */
    missing: () => number;
    /** Reported when the whole set is already there. */
    alreadyAdded: string;
    /**
     * Offer Add only while the list is empty: beside entries of the user's
     * own it reads as adding copies. Remove still shows once the set is in.
     */
    addOnlyWhenEmpty?: boolean;
  };
  /** After entries are added or imported: how to use them, as one sentence. */
  nextStep?: string;
  /** Inspect a parsed file before the import form opens. */
  planImport: (imported: E[], fileName: string) => ImportPlan;
  /** Called at the start of every rebuild, with every entry. */
  beforeRebuild?: (all: readonly E[]) => void;
  onEscape: () => void;
}

export interface EntryListView<E extends StoredEntry> {
  element: HTMLElement;
  /** The tab's status line: "No … yet" while the list is empty, otherwise empty (the filter's label counts). */
  status: HTMLElement;
  filter: HTMLInputElement;
  /** Land focus on the first control of whatever is showing. */
  focus: () => void;
  /** Leave any open form, so the tab reopens on the list. */
  reset: () => void;
  /** Apply a "Recently used" reorder put off while the list was in use. */
  reorder: () => void;
  /** Re-sort now, after the order itself changed. */
  resort: () => void;
  /** Re-run the filter, announcing the count once typing pauses. */
  refilter: () => void;
  /** Show a form in place of the list. */
  showForm: (form: HTMLElement, opener: HTMLElement | null) => void;
  closeForm: (target?: HTMLElement | null) => void;
  /** An on-screen row's button, by entry id. */
  rowButton: (id: string, kind: 'insert' | 'edit') => HTMLButtonElement | null;
  /** Open the edit form for an entry. */
  openEdit: (entry: E, opener: HTMLElement) => void;
  /** Open the file chooser for an import, returning focus to `opener`. */
  chooseFile: (opener: HTMLElement) => void;
  /** Add the starter set and report what it added. */
  addStarter: () => void;
}

type RowButton = 'insert' | 'edit';

interface Row<E> {
  entry: E;
  element: HTMLElement;
  insert: HTMLButtonElement;
  edit: HTMLButtonElement;
  search: string;
}

export function createEntryListView<E extends StoredEntry>(config: EntryListConfig<E>): EntryListView<E> {
  const { id, noun, store } = config;
  const count = (n: number): string => `${n} ${n === 1 ? noun.one : noun.many}`;
  const noMatch = `No ${noun.many} match`;

  const panel = document.createElement('div');
  panel.className = 'library-panel';
  const status = document.createElement('p');

  // ------------------------------------------------------------ list view
  const listView = document.createElement('div');
  listView.className = 'library-panel__view';

  const controls = document.createElement('div');
  controls.className = 'library-panel__controls';
  const filterLabel = document.createElement('label');
  filterLabel.className = 'field__label library-panel__label';
  filterLabel.textContent = `Filter ${noun.many}`;
  filterLabel.htmlFor = `${id}-filter`;
  const filter = document.createElement('input');
  filter.type = 'search';
  filter.id = `${id}-filter`;
  filter.className = 'library-panel__filter';
  filter.autocomplete = 'off';
  controls.append(filterLabel, filter, ...(config.extraControls ?? []));
  // Group headings stick under the filter where it sticks too, so they
  // need its height, which changes with the text size and the window.
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() =>
      listView.style.setProperty('--list-controls-height', `${controls.offsetHeight}px`),
    ).observe(controls);
  }

  const undoBtn = button('Undo delete', 'btn btn--secondary btn--slim');
  undoBtn.hidden = true;

  // A problem with the whole list – it could not be read, or a newer
  // version owns it – or a filter with no hits.
  const message = document.createElement('p');
  message.className = 'palette__empty';
  message.hidden = true;

  const list = document.createElement('div');
  list.className = 'library-panel__list';
  list.setAttribute('role', 'toolbar');
  list.setAttribute('aria-label', `Your ${noun.many}`);
  const buttons: HTMLButtonElement[] = [];
  const roving = wireRovingTabindex(list, buttons, { columns: () => 2, onEscape: config.onEscape });
  const listHost = document.createElement('div');
  listHost.className = 'library-panel__list-host';
  listHost.appendChild(list);

  // Rarely used next to inserting, so it sits closed under the list; it
  // opens by itself while the list is empty, when the starter set and an
  // import are the ways to fill it.
  const tools = document.createElement('details');
  tools.className = 'library-panel__tools';
  const toolsSummary = document.createElement('summary');
  toolsSummary.className = 'disclosure__summary';
  toolsSummary.textContent = 'Import and export';
  const toolsActions = document.createElement('div');
  toolsActions.className = 'library-panel__tools-actions';
  // Beside a second format the backup names its own, so the two read apart.
  const exportBtn = button(
    config.documentExport ? 'Export as JSON' : `Export ${noun.many}`,
    'btn btn--secondary btn--slim',
  );
  const documentBtn = config.documentExport
    ? button(config.documentExport.label, 'btn btn--secondary btn--slim')
    : null;
  const importBtn = button(`Import ${noun.many}…`, 'btn btn--secondary btn--slim');
  const starterBtn = button(config.starter.addLabel, 'btn btn--secondary btn--slim');
  const starterHint = document.createElement('span');
  starterHint.id = `${id}-starter-hint`;
  starterHint.className = 'field__hint library-panel__tools-hint';
  starterHint.textContent = `Keeps ${noun.many} you edited`;
  starterBtn.setAttribute('aria-describedby', starterHint.id);
  // Fully hidden: only the Import buttons open it.
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.json,application/json';
  fileInput.hidden = true;
  fileInput.setAttribute('aria-label', `Import ${noun.many} file`);
  toolsActions.append(
    exportBtn,
    ...(documentBtn ? [documentBtn] : []),
    importBtn,
    starterBtn,
    fileInput,
    starterHint,
  );
  tools.append(toolsSummary, toolsActions);

  const empty = config.emptyView ?? null;
  const emptyIntro = config.emptyIntro ?? null;
  listView.append(
    ...(emptyIntro ? [emptyIntro] : []),
    ...(config.leading ? [config.leading] : []),
    controls,
    undoBtn,
    message,
    listHost,
    ...(empty ? [empty] : []),
    tools,
  );

  // ------------------------------------------------------------ form view
  const formHost = document.createElement('div');
  formHost.className = 'library-panel__form';
  formHost.hidden = true;
  panel.append(listView, formHost);

  let formOpener: HTMLElement | null = null;

  const syncStatus = (): void => {
    const total = store.get().length;
    // The count is the list's status, so the filter's label carries it;
    // the status line speaks only while there is nothing to filter.
    status.textContent = !formHost.hidden || total > 0 ? '' : `No ${noun.many} yet`;
    filterLabel.textContent = total > 0 ? `Filter ${count(total)}` : `Filter ${noun.many}`;
  };

  const focusFirst = (): void => {
    if (!formHost.hidden) {
      formHost.querySelector<HTMLElement>('input, textarea')?.focus();
      return;
    }
    const first = [config.leading, ...listView.querySelectorAll<HTMLElement>('input, select, button')].find(
      (control) =>
        control &&
        !control.closest('[hidden]') &&
        !(control as HTMLButtonElement).disabled &&
        (control.closest('details')?.open ?? true),
    );
    first?.focus();
  };

  const showForm = (form: HTMLElement, opener: HTMLElement | null): void => {
    clearResult();
    formOpener = opener;
    formHost.replaceChildren(form);
    formHost.hidden = false;
    listView.hidden = true;
    syncStatus();
  };

  const closeForm = (target?: HTMLElement | null): void => {
    if (formHost.hidden) return;
    formHost.replaceChildren();
    formHost.hidden = true;
    listView.hidden = false;
    syncStatus();
    const next = target ?? formOpener;
    formOpener = null;
    if (next?.isConnected && !next.closest('[hidden]')) next.focus();
    else focusFirst();
  };

  // ------------------------------------------------------------- rows
  const lazyObserver =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((observations) => {
          for (const observation of observations) {
            if (!observation.isIntersecting) continue;
            const target = observation.target as HTMLElement;
            lazyObserver?.unobserve(target);
            renderPreview(target, target.dataset['latex'] ?? '');
          }
        })
      : null;

  let rowButtons = new Map<string, Record<RowButton, HTMLButtonElement>>();
  const rowButton = (entryId: string, kind: RowButton): HTMLButtonElement | null =>
    rowButtons.get(entryId)?.[kind] ?? null;
  const focusRow = (entryId: string, kind: RowButton): boolean => {
    const target = rowButton(entryId, kind);
    if (target === null) return false;
    target.focus();
    return document.activeElement === target;
  };

  // ----------------------------------------------------- delete and undo
  let deleted: E | null = null;
  let restoring = false;

  const deleteButton = (entry: E): HTMLButtonElement => {
    const del = button('', 'btn btn--danger');
    // The label names what is deleted in both states: the armed state is
    // what a screen reader hears after the first press.
    renderName(del, `Delete ${config.displayName(entry)}`);
    let armed = false;
    del.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        renderName(del, `Delete ${config.displayName(entry)} – press again`);
        announce(`Press again to delete ${config.spokenName(entry)}. You can undo it.`);
        return;
      }
      store.delete(entry.id);
      deleted = entry;
      renderName(undoBtn, `Undo delete of ${config.displayName(entry)}`);
      undoBtn.hidden = false;
      closeForm(undoBtn);
      report(`Deleted ${config.spokenName(entry)}. Undo is above the list.`);
    });
    return del;
  };

  undoBtn.addEventListener('click', () => {
    if (deleted === null) return;
    const restored = deleted;
    restoring = true;
    try {
      store.restore(restored);
    } finally {
      restoring = false;
    }
    deleted = null;
    report(`Restored ${config.spokenName(restored)}`);
    // Hiding the focused button would drop focus to the page: move it to
    // the restored row first, or to the filter when that row is filtered out.
    if (!focusRow(restored.id, 'insert')) focusFirst();
    undoBtn.hidden = true;
  });

  const openEdit = (entry: E, opener: HTMLElement): void => {
    const form = config.editForm(entry, {
      deleteButton: deleteButton(entry),
      close: (target) => closeForm(target ?? rowButton(entry.id, 'edit')),
    });
    showForm(form, opener);
  };

  const rowCache = new WeakMap<E, Row<E>>();
  const rowFor = (entry: E): Row<E> => {
    const cached = rowCache.get(entry);
    if (cached) return cached;
    const made = config.row(entry);
    const element = document.createElement('div');
    element.className = 'library-row';
    element.dataset['id'] = entry.id;

    const insert = document.createElement('button');
    insert.type = 'button';
    insert.className = 'library-row__insert';
    insert.setAttribute('aria-label', made.label);
    if (made.title !== undefined) insert.title = made.title;
    insert.append(...made.content);
    insert.tabIndex = -1;
    insert.addEventListener('mousedown', (event) => event.preventDefault());
    insert.addEventListener('click', (event) => config.insert(entry, event.detail !== 0));
    // Observed once: a row filtered out leaves the document and reports
    // again when it returns, so nothing renders while it is away.
    for (const { target, latex } of made.previews) {
      target.dataset['latex'] = latex;
      if (lazyObserver) lazyObserver.observe(target);
      else renderPreview(target, latex);
    }

    const edit = button('Edit', 'btn btn--ghost btn--slim library-row__edit');
    edit.setAttribute('aria-label', `Edit ${config.spokenName(entry)}`);
    edit.tabIndex = -1;
    edit.addEventListener('click', () => openEdit(entry, edit));

    element.append(insert, edit);
    const row: Row<E> = { entry, element, insert, edit, search: made.search };
    rowCache.set(entry, row);
    return row;
  };

  // ------------------------------------------------------------ rebuild
  let currentFilter = '';
  let ordered: { all: readonly E[]; entries: E[] } | null = null;
  /** A use count moved: the order may be out of date until `reorder()`. */
  let orderStale = false;
  let wasEmpty = false;

  const rebuild = (): { shown: number; total: number } => {
    const active = document.activeElement;
    const focused =
      active instanceof HTMLButtonElement && listHost.contains(active)
        ? {
            id: active.closest<HTMLElement>('.library-row')?.dataset['id'],
            kind: (active.classList.contains('library-row__edit') ? 'edit' : 'insert') as RowButton,
          }
        : null;

    const problem = store.loadProblem();
    const readOnly = store.isReadOnly() || problem !== null;
    const all = store.get();
    config.beforeRebuild?.(all);
    if (ordered === null || ordered.all !== all || orderStale) {
      ordered = { all, entries: config.order(all) };
    }
    const needle = foldForMatch(currentFilter.trim());
    const shown: Row<E>[] = [];
    for (const entry of ordered.entries) {
      const row = rowFor(entry);
      row.edit.disabled = readOnly;
      if (needle !== '' && !row.search.includes(needle)) continue;
      if (config.matches && !config.matches(entry)) continue;
      shown.push(row);
    }

    // Headings only once the rows span two groups: one heading over every
    // row would only repeat the tab's name.
    const groupOf = new Map<Row<E>, RowGroup | null>(
      shown.map((row) => [row, config.group?.(row.entry) ?? null]),
    );
    const labels = new Set([...groupOf.values()].map((group) => group?.label ?? null));
    const grouped = labels.size > 1 && !labels.has(null);
    if (grouped) {
      shown.sort((a, b) => groupOf.get(a)!.rank - groupOf.get(b)!.rank);
    }

    buttons.length = 0;
    const next = new Map<string, Record<RowButton, HTMLButtonElement>>();
    const children: HTMLElement[] = [];
    let heading: string | null = null;
    for (const row of shown) {
      buttons.push(row.insert, row.edit);
      next.set(row.entry.id, { insert: row.insert, edit: row.edit });
      const label = grouped ? groupOf.get(row)!.label : null;
      if (label !== null && label !== heading) {
        heading = label;
        const title = document.createElement('h3');
        title.className = 'library-panel__group';
        title.textContent = label;
        children.push(title);
      }
      children.push(row.element);
    }
    list.replaceChildren(...children);
    roving.reset();
    rowButtons = next;
    orderStale = false;

    const isEmpty = all.length === 0;
    // A filter over nothing is noise: with no entries the empty view (or
    // just the tools) takes the list's place.
    controls.hidden = isEmpty;
    listHost.hidden = shown.length === 0;
    if (empty) empty.hidden = !isEmpty || readOnly;
    if (emptyIntro) emptyIntro.hidden = !isEmpty || readOnly;
    // One rule in every state: the leading action is the view's filled
    // button whenever it can act, so it does not change rank as the list
    // fills. A list it cannot write to takes it down to the outline.
    if (config.leading) {
      config.leading.classList.toggle('btn--primary', !readOnly);
      config.leading.classList.toggle('btn--secondary', readOnly);
    }
    exportBtn.hidden = isEmpty;
    if (documentBtn) documentBtn.hidden = isEmpty;
    tools.hidden = isEmpty && empty !== null && !empty.hidden;
    if (isEmpty) tools.open = true;
    else if (wasEmpty && !tools.contains(document.activeElement)) tools.open = false;
    wasEmpty = isEmpty;

    message.hidden = true;
    if (problem !== null) {
      message.hidden = false;
      message.textContent = problem;
    } else if (readOnly) {
      message.hidden = false;
      message.textContent =
        `These ${noun.many} were saved by a newer version of Radicand, ` +
        'so they can’t be changed here. You can still insert them.';
    } else if (!isEmpty && shown.length === 0) {
      message.hidden = false;
      message.textContent = noMatch;
    }

    for (const control of [importBtn, starterBtn]) control.disabled = readOnly;
    for (const control of config.extraControls ?? []) {
      if (control instanceof HTMLButtonElement) control.disabled = readOnly;
    }
    const seeded = store.hasSeeded();
    starterBtn.textContent = seeded ? config.starter.removeLabel : config.starter.addLabel;
    starterBtn.hidden =
      !seeded && ((config.starter.addOnlyWhenEmpty === true && !isEmpty) || config.starter.missing() === 0);
    starterHint.hidden = !seeded;
    syncStatus();

    if (focused && !(focused.id !== undefined && focusRow(focused.id, focused.kind))) {
      // The focused entry left the list (deleted, or filtered out).
      if (buttons[0]) buttons[0].focus();
      else focusFirst();
    }
    return { shown: shown.length, total: all.length };
  };

  let countTimer: ReturnType<typeof setTimeout> | undefined;
  /** Re-filter, then speak the count once the user pauses. */
  const refilter = (): void => {
    const { shown, total } = rebuild();
    clearTimeout(countTimer);
    countTimer = setTimeout(() => {
      if (filter.value !== currentFilter) return;
      announce(shown === 0 ? noMatch : `${shown} of ${count(total)}`);
    }, 400);
  };
  filter.addEventListener('input', () => {
    currentFilter = filter.value;
    refilter();
  });

  // ------------------------------------------------------- starter set
  const withNextStep = (done: string): string => (config.nextStep ? `${done}. ${config.nextStep}` : done);
  const addStarter = (): void => {
    const added = config.starter.add();
    report(added === 0 ? config.starter.alreadyAdded : withNextStep(`Added ${count(added)}`));
  };
  starterBtn.addEventListener('click', () => {
    if (store.hasSeeded()) {
      const removed = store.removeSeeded();
      report(`Removed ${count(removed)}. Kept the ${noun.many} you edited.`);
      // With nothing left the button may be gone: land on what shows.
      if (starterBtn.closest('[hidden]')) focusFirst();
    } else {
      addStarter();
    }
  });

  // ------------------------------------------------------ export / import
  const download = (text: string, type: string, fileName: string): void => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
    report(`Exported ${count(store.get().length)} to ${fileName}`);
  };
  const doExport = (): void => download(store.exportJson(), 'application/json', config.exportFileName);
  exportBtn.addEventListener('click', doExport);
  const { documentExport } = config;
  if (documentBtn && documentExport) {
    documentBtn.addEventListener('click', () =>
      download(documentExport.build(store.get()), documentExport.type, documentExport.fileName),
    );
  }

  let importOpener: HTMLElement = importBtn;
  const chooseFile = (opener: HTMLElement): void => {
    importOpener = opener;
    fileInput.click();
  };
  importBtn.addEventListener('click', () => chooseFile(importBtn));
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = ''; // choosing the same file again must re-fire
    if (!file) return;
    void file.text().then((text) => {
      const imported = store.parseFile(text);
      if (imported === null || imported.length === 0) {
        report(
          `${file.name} has no ${noun.many} to import. Choose a file exported from this tab.`,
          'error',
        );
        return;
      }
      openImport(file.name, imported);
    });
  });

  const openImport = (fileName: string, imported: E[]): void => {
    const plan = config.planImport(imported, fileName);
    const form = document.createElement('form');
    form.className = 'library-form';
    const heading = document.createElement('h3');
    heading.className = 'library-form__title';
    heading.id = `${id}-import-title`;
    heading.textContent = `Import ${noun.many}`;
    form.setAttribute('aria-labelledby', heading.id);

    const held = store.get().length;
    const radios = radioGroup<ImportStrategy>({
      name: `${id}-import-strategy`,
      // A clash is the same content in the Library and the same trigger in
      // Shortcuts; the summary above the choices says which.
      legend: `${noun.many[0]!.toUpperCase()}${noun.many.slice(1)} you already have`,
      choices: [
        { value: 'skip', label: 'Skip them' },
        { value: 'keep-both', label: 'Keep both copies' },
        {
          value: 'replace',
          label: `Replace all my ${noun.many}`,
          ...(held > 0 ? { warning: `Deletes your ${count(held)} first` } : {}),
        },
      ],
    });

    const confirm = document.createElement('button');
    confirm.type = 'submit';
    confirm.className = 'btn btn--primary';
    const importLabel = `Import ${noun.many}`;
    confirm.textContent = importLabel;
    const cancel = button('Cancel');
    const exportFirst = button(`Export my ${noun.many} first`);
    exportFirst.hidden = true;
    exportFirst.addEventListener('click', doExport);

    const chosen = radios.value;
    let replaceArmed = false;
    radios.element.addEventListener('change', () => {
      exportFirst.hidden = chosen() !== 'replace' || store.get().length === 0;
      replaceArmed = false;
      confirm.textContent = importLabel;
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const strategy = chosen();
      const current = store.get().length;
      // Replacing is destructive: a second, explicit press is required, and
      // the button and announcement both count what it removes.
      if (strategy === 'replace' && current > 0 && !replaceArmed) {
        replaceArmed = true;
        confirm.textContent = `Replace ${count(current)} – press again`;
        announce(`Replacing removes all ${count(current)}. Press the button again to confirm.`);
        return;
      }
      const { result, skipped, note } = plan.run(strategy);
      closeForm();
      const first =
        strategy === 'replace'
          ? `Replaced your ${noun.many}: ${count(result.added)} imported, ${result.removed} removed`
          : `Imported ${count(result.added)}`;
      const done = `${first}${skipped > 0 ? `, skipped ${skipped}` : ''}`;
      // A note already makes this two sentences; a third would not fit the line.
      report(note ? `${done}.${note}` : withNextStep(done));
    });
    cancel.addEventListener('click', () => closeForm());
    form.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeForm();
      }
    });

    const row = document.createElement('div');
    row.className = 'library-form__buttons';
    row.append(confirm, cancel, exportFirst);
    const summary = document.createElement('p');
    summary.className = 'library-panel__summary';
    summary.textContent = `${fileName} holds ${count(imported.length)}.${plan.summary ? ` ${plan.summary}` : ''}`;
    form.append(heading, summary, radios.element, ...plan.parts, row);
    showForm(form, importOpener);
    queueMicrotask(() => form.querySelector('input')?.focus());
  };

  // ------------------------------------------------------------- wiring
  store.onChange((_entries, kind) => {
    if (kind === 'usage') {
      // Moving a row now would pull the list out from under a run of
      // inserts; the order catches up when the tab is next opened.
      orderStale = true;
      return;
    }
    // Any change ends the undo window – except the restore itself.
    if (!restoring && deleted !== null) {
      deleted = null;
      undoBtn.hidden = true;
    }
    rebuild();
  });
  rebuild();

  return {
    element: panel,
    status,
    filter,
    focus: focusFirst,
    reset: () => {
      formHost.replaceChildren();
      formHost.hidden = true;
      listView.hidden = false;
      formOpener = null;
      syncStatus();
    },
    reorder: () => {
      if (orderStale) rebuild();
    },
    resort: () => {
      ordered = null;
      rebuild();
    },
    refilter,
    showForm,
    closeForm,
    rowButton,
    openEdit,
    chooseFile,
    addStarter,
  };
}
