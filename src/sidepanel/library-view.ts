/**
 * The Library tab: the user's saved formulae in the shared list view
 * (entry-list-view.ts), each row the name over a one-line preview with any
 * trigger at the right. What only the library has: Save to library above
 * the list, a sort order, and a category filter once a formula has a
 * category. With every category shown, rows sit under category headings,
 * formulae with none last; within a category the sort order holds.
 *
 * A use count moving (an insert) does not reorder the list: the "Recently
 * used" order catches up when the tab is next opened, so a run of inserts
 * never moves a row under the user's hands.
 */
import type { EditorController } from './editor';
import { report } from './a11y';
import { button, createEntryListView } from './entry-list-view';
import type { EntryListView } from './entry-list-view';
import { createLibraryForm, savedFormulaReport } from './library-form';
import * as library from './library';
import type { LibraryEntry } from './library';
import { STARTER_PACK } from './library-starter';
import { hasNameMaths, renderName, spokenName } from './name-maths';
import { fromLibrary, insertUserEntry, triggerProblem } from './triggers';
import { categoriesOf, categoryKey } from './library-filter';
import { foldForMatch } from './entry-store';
import { libraryMarkdown } from './library-markdown';
import { getSettings } from './settings';

type SortOrder = 'used' | 'name' | 'added';

function sorted(entries: readonly LibraryEntry[], order: SortOrder): LibraryEntry[] {
  const copy = [...entries];
  switch (order) {
    case 'name':
      return copy.sort((a, b) => a.name.localeCompare(b.name, 'en'));
    case 'added':
      return copy.sort((a, b) => b.created - a.created);
    case 'used':
    default:
      return copy.sort((a, b) => (b.lastUsed ?? b.created) - (a.lastUsed ?? a.created));
  }
}

export interface LibraryPanelOptions {
  /** Escape from the list; defaults to focusing the equation field. */
  onEscape?: () => void;
  /** Above the list: the Save to library button. */
  leading?: HTMLElement;
}

export type LibraryPanel = EntryListView<LibraryEntry>;

export function buildLibraryPanel(
  editor: EditorController,
  options: LibraryPanelOptions = {},
): LibraryPanel {
  let currentSort: SortOrder = 'used';
  /** Key of the chosen category; null shows every category. */
  let currentCategory: string | null = null;

  const sortLabel = document.createElement('label');
  sortLabel.className = 'visually-hidden';
  sortLabel.textContent = 'Sort formulae';
  sortLabel.htmlFor = 'library-sort';
  const sort = document.createElement('select');
  sort.id = 'library-sort';
  sort.className = 'library-panel__sort';
  for (const [value, text] of [
    ['used', 'Recently used'],
    ['name', 'Name A–Z'],
    ['added', 'Recently added'],
  ] as const) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    sort.appendChild(option);
  }

  // Only offered once a formula has a category: a control that can only
  // ever say "All categories" is noise.
  const categoryLabel = document.createElement('label');
  categoryLabel.className = 'visually-hidden';
  categoryLabel.textContent = 'Category';
  categoryLabel.htmlFor = 'library-category';
  const categorySelect = document.createElement('select');
  categorySelect.id = 'library-category';
  categorySelect.className = 'library-panel__category';
  categorySelect.hidden = true;
  categoryLabel.hidden = true;

  /** Heading rank per category key, alphabetical as the filter lists them. */
  let categoryRank = new Map<string, { label: string; rank: number }>();
  let categorySignature = '';
  let categoriesFor: readonly LibraryEntry[] | null = null;
  const syncCategories = (all: readonly LibraryEntry[]): void => {
    if (all === categoriesFor) return;
    categoriesFor = all;
    const categories = categoriesOf(all);
    categoryRank = new Map(categories.map((c, rank) => [c.key, { label: c.label, rank }]));
    const signature = categories.map((c) => `${c.key}\0${c.label}`).join('\n');
    if (currentCategory !== null && !categories.some((c) => c.key === currentCategory)) {
      currentCategory = null;
    }
    if (signature !== categorySignature) {
      categorySignature = signature;
      const every = document.createElement('option');
      every.value = '';
      every.textContent = 'All categories';
      categorySelect.replaceChildren(
        every,
        ...categories.map((c) => {
          const option = document.createElement('option');
          option.value = c.key;
          option.textContent = c.label;
          return option;
        }),
      );
    }
    categorySelect.value = currentCategory ?? '';
    const offered = categories.length > 0;
    if (!offered && categorySelect.contains(document.activeElement)) view.filter.focus();
    categorySelect.hidden = !offered;
    categoryLabel.hidden = !offered;
  };

  // While the library is empty: what fills it, the Save button (filled
  // then) and the two other ways in.
  const emptyIntro = document.createElement('p');
  emptyIntro.className = 'library-panel__intro';
  emptyIntro.textContent = 'Formulae you save appear here.';
  const emptyView = document.createElement('div');
  emptyView.className = 'library-panel__empty-view';
  const emptyButtons = document.createElement('div');
  emptyButtons.className = 'library-form__buttons';
  const emptyStarter = button('Add starter formulae');
  const emptyImport = button('Import formulae…');
  emptyButtons.append(emptyStarter, emptyImport);
  emptyView.append(emptyButtons);

  const view: LibraryPanel = createEntryListView<LibraryEntry>({
    id: 'library',
    noun: { one: 'formula', many: 'formulae' },
    store: {
      get: library.getLibraryEntries,
      onChange: library.onLibraryChange,
      isReadOnly: library.isLibraryReadOnly,
      loadProblem: library.libraryLoadProblem,
      delete: library.deleteLibraryEntry,
      restore: library.restoreLibraryEntry,
      exportJson: library.exportLibrary,
      parseFile: library.parseLibraryFile,
      hasSeeded: library.hasSeededEntries,
      removeSeeded: library.removeSeededEntries,
    },
    exportFileName: 'radicand-formulae.json',
    documentExport: {
      label: 'Export as Markdown',
      fileName: 'radicand-formulae.md',
      type: 'text/markdown',
      build: (entries) => libraryMarkdown(entries, getSettings().tidyBrackets),
    },
    displayName: (entry) => `“${entry.name}”`,
    spokenName: (entry) => `“${spokenName(entry.name)}”`,
    row: (entry) => {
      // Name over a one-line preview, the trigger at the right; the
      // button's accessible name is the name, with any maths in it as words.
      const text = document.createElement('span');
      text.className = 'library-row__text';
      const name = document.createElement('span');
      name.className = 'library-row__name';
      renderName(name, entry.name);
      const preview = document.createElement('span');
      preview.className = 'library-row__preview';
      preview.setAttribute('aria-hidden', 'true');
      text.append(name, preview);
      const content: Node[] = [text];
      if (entry.trigger) {
        const trigger = document.createElement('span');
        trigger.className = 'library-row__trigger';
        trigger.setAttribute('aria-hidden', 'true');
        trigger.textContent = `\\${entry.trigger}`;
        content.push(trigger);
      }
      // The whole row inserts; the verb says so, as a button-shaped label
      // inside the one button rather than a second control per row.
      const verb = document.createElement('span');
      verb.className = 'library-row__verb';
      verb.setAttribute('aria-hidden', 'true');
      verb.textContent = 'Insert formula';
      content.push(verb);
      return {
        content,
        // Starts with the visible verb, so speech input can name it.
        label: `Insert formula, ${spokenName(entry.name)}`,
        // The rendered name speaks for itself; a tooltip would show words.
        ...(hasNameMaths(entry.name) ? {} : { title: entry.name }),
        search: foldForMatch(`${entry.name} ${spokenName(entry.name)} ${entry.keywords ?? ''} ${entry.trigger ?? ''}`),
        previews: [{ target: preview, latex: entry.body }],
      };
    },
    insert: (entry, focusField) => insertUserEntry(editor, fromLibrary(entry), focusField),
    order: (entries) => sorted(entries, currentSort),
    matches: (entry) => currentCategory === null || categoryKey(entry) === currentCategory,
    group: (entry) => {
      if (currentCategory !== null) return null;
      const key = categoryKey(entry);
      return key === null
        ? { label: 'No category', rank: categoryRank.size }
        : (categoryRank.get(key) ?? null);
    },
    emptyView,
    emptyIntro,
    extraControls: [sortLabel, sort, categoryLabel, categorySelect],
    ...(options.leading ? { leading: options.leading } : {}),
    editForm: (entry, hooks) =>
      createLibraryForm({
        title: `Edit “${entry.name}”`,
        initial: {
          name: entry.name,
          body: entry.body,
          ...(entry.trigger !== undefined ? { trigger: entry.trigger } : {}),
          ...(entry.keywords !== undefined ? { keywords: entry.keywords } : {}),
          ...(entry.category !== undefined ? { category: entry.category } : {}),
        },
        excludeId: entry.id,
        submitLabel: 'Save changes',
        onSubmit: (fields) => {
          // Pass '' for cleared optionals so the store drops them.
          library.updateLibraryEntry(entry.id, {
            name: fields.name,
            body: fields.body,
            trigger: fields.trigger ?? '',
            keywords: fields.keywords ?? '',
            category: fields.category ?? '',
          });
          report(savedFormulaReport(fields.name, fields.trigger, 'the list'));
        },
        // A save rebuilds the row, so its button is found again by id.
        onClose: () => hooks.close(),
        extraControls: [hooks.deleteButton],
      }),
    starter: {
      addLabel: 'Add starter formulae',
      removeLabel: 'Remove starter formulae',
      add: () => library.addSeededEntries(STARTER_PACK),
      missing: () => library.countMissingEntries(STARTER_PACK),
      alreadyAdded: 'The starter formulae are already in your library',
      addOnlyWhenEmpty: true,
    },
    nextStep: 'Insert one from the list.',
    planImport: (imported) => ({
      parts: [],
      run: (strategy) => {
        // A trigger the form would refuse – a LaTeX command or a shortcut's
        // – is left off; the store handles its own formulae's triggers.
        const result = library.importLibraryEntries(imported, strategy, (entry) => {
          const problem = entry.trigger === undefined ? null : triggerProblem(entry.trigger);
          return problem !== null && problem.kind !== 'formula';
        });
        const note =
          result.untriggered === 0
            ? ''
            : result.untriggered === 1
              ? ' 1 came in without its trigger, which was already in use.'
              : ` ${result.untriggered} came in without their triggers, which were already in use.`;
        return { result, skipped: result.skipped, note };
      },
    }),
    beforeRebuild: syncCategories,
    onEscape: options.onEscape ?? ((): void => editor.focus()),
  });

  emptyStarter.addEventListener('click', () => {
    view.addStarter();
    view.focus();
  });
  emptyImport.addEventListener('click', () => view.chooseFile(emptyImport));

  categorySelect.addEventListener('change', () => {
    currentCategory = categorySelect.value === '' ? null : categorySelect.value;
    view.refilter();
  });
  sort.addEventListener('change', () => {
    currentSort = sort.value as SortOrder;
    view.resort();
  });
  return view;
}
