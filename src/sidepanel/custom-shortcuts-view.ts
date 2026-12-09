/**
 * The Shortcuts tab: the user's own `\`-triggers in the shared list view
 * (entry-list-view.ts), each row one line: the trigger, the name and the
 * rendered result. A shortcut with no name shows its LaTeX in the name's
 * place, whole; a named one keeps its LaTeX for the edit form. The user's
 * own shortcuts come first, then the common set under its group headings.
 *
 * With no shortcuts yet the list is replaced by how to use one, the three
 * ways to get some (the common set first, then add one or import a file)
 * and the common set itself, grouped and rendered, so what that button
 * adds is visible before it is pressed.
 *
 * Every trigger the form or an import accepts is checked against the whole
 * `\`-trigger namespace (triggerProblem): a shortcut can never shadow a LaTeX
 * command or a formula's trigger, and an import names the ones it skips.
 */
import type { EditorController } from './editor';
import { report } from './a11y';
import { button, createEntryListView, renderPreview } from './entry-list-view';
import type { EntryListView, FormHooks } from './entry-list-view';
import {
  cleanTrigger,
  createFieldError,
  createFormShell,
  createLatexEditor,
  formField,
  radioGroup,
  textInput,
} from './library-form';
import type { FormProblem, RadioGroup } from './library-form';
import {
  addSeededShortcuts,
  countMissingShortcuts,
  addShortcut,
  areShortcutsReadOnly,
  shortcutsLoadProblem,
  deleteShortcut,
  exportShortcuts,
  freeTrigger,
  getShortcuts,
  hasSeededShortcuts,
  importShortcuts,
  onShortcutsChange,
  parseShortcutsFile,
  removeSeededShortcuts,
  restoreShortcut,
  updateShortcut,
} from './shortcuts';
import type { NewShortcut, Shortcut } from './shortcuts';
import { COMMON_SHORTCUTS } from './shortcuts-common';
import { fromShortcut, insertUserEntry, triggerProblem } from './triggers';
import { foldForMatch } from './entry-store';
import type { ImportStrategy } from './entry-store';

/** A trigger as code: a backslash and its name. */
function triggerCode(trigger: string): HTMLElement {
  const code = document.createElement('code');
  code.className = 'trigger-code';
  code.textContent = `\\${trigger}`;
  return code;
}

/** Nodes joined as `listed` joins words: "a", "a and b", "a, b and c". */
function listedNodes(items: readonly Node[]): (string | Node)[] {
  return items.flatMap((item, index) =>
    index === 0 ? [item] : [index === items.length - 1 ? ' and ' : ', ', item],
  );
}

/**
 * The choice offered when a file uses the same trigger more than once:
 * keep every copy under a new trigger, or only the first.
 */
function repeatsField(fileName: string, repeated: readonly string[]): RadioGroup<'rename' | 'first'> {
  const one = repeated.length === 1;
  return radioGroup({
    name: 'shortcuts-import-repeats',
    legend: 'Repeated triggers in the file',
    hint: {
      id: 'shortcuts-import-repeats-hint',
      // Each trigger in the code face it has everywhere else in the panel.
      text: [
        ...listedNodes(repeated.map((trigger) => triggerCode(trigger))),
        ` ${one ? 'appears' : 'each appear'} more than once in ${fileName}.`,
      ],
    },
    choices: [
      { value: 'rename', label: 'Keep every copy, giving the extra copies new triggers' },
      { value: 'first', label: 'Keep only the first copy of each' },
    ],
  });
}

/**
 * Makes a file's triggers unique among themselves. The first copy of a
 * trigger keeps it; a later copy is dropped, or renamed clear of the
 * file's other triggers and of whatever `taken` claims.
 */
function resolveRepeats(
  entries: readonly Shortcut[],
  options: { keepAll: boolean; taken: (trigger: string) => boolean },
): { entries: Shortcut[]; dropped: number } {
  const inFile = new Set(entries.map((entry) => entry.trigger));
  const seen = new Set<string>();
  const kept: Shortcut[] = [];
  let dropped = 0;
  for (const entry of entries) {
    if (!seen.has(entry.trigger)) {
      seen.add(entry.trigger);
      kept.push(entry);
    } else if (!options.keepAll) {
      dropped++;
    } else {
      const trigger = freeTrigger(
        entry.trigger,
        (candidate) => inFile.has(candidate) || options.taken(candidate),
      );
      inFile.add(trigger);
      kept.push({ ...entry, trigger });
    }
  }
  return { entries: kept, dropped };
}

interface ShortcutFormOptions {
  heading: string;
  submitLabel: string;
  initial?: Shortcut;
  onSubmit: (fields: NewShortcut) => void;
  onClose: () => void;
  extraControls?: HTMLElement[];
}

/**
 * The add/edit form: Trigger (focused on mount), LaTeX with its preview,
 * Name and Keywords. A field's problem shows once that field is left
 * changed, or on an attempt to save – an empty new form opens clean.
 */
function createShortcutForm(options: ShortcutFormOptions): HTMLFormElement {
  const initial = options.initial;
  const triggerInput = textInput(initial?.trigger ?? '', false);
  const triggerError = createFieldError(triggerInput);
  const nameInput = textInput(initial?.name ?? '');
  const keywordsInput = textInput(initial?.keywords ?? '');

  const latex = createLatexEditor({
    initial: initial?.latex ?? '',
    emptyMessage: 'Enter the LaTeX this shortcut inserts.',
    onInput: () => refresh(),
  });

  const triggerIssue = (): string | null => {
    const trigger = cleanTrigger(triggerInput.value);
    return trigger === ''
      ? 'Enter a trigger of two or more letters.'
      : (triggerProblem(trigger, initial?.id)?.message ?? null);
  };

  /** Re-validate; `reveal` shows every field's problem (see FieldError). */
  const refresh = (reveal = false): FormProblem | null => {
    const trigger = triggerIssue();
    triggerError.update(trigger, reveal);
    const latexValid = latex.validate(reveal);
    return trigger !== null
      ? { control: triggerInput, message: trigger }
      : !latexValid
        ? { control: latex.input, message: latex.problem() }
        : null;
  };

  triggerInput.addEventListener('input', () => refresh());
  triggerInput.addEventListener('change', () => triggerError.update(triggerIssue(), true));

  const { form, buttons } = createFormShell({
    title: options.heading,
    submitLabel: options.submitLabel,
    check: () => refresh(true),
    submit: () =>
      options.onSubmit({
        trigger: cleanTrigger(triggerInput.value),
        latex: latex.value(),
        name: nameInput.value.trim(),
        keywords: keywordsInput.value.trim(),
      }),
    onClose: options.onClose,
    ...(options.extraControls ? { extraControls: options.extraControls } : {}),
  });

  latex.field.appendChild(latex.preview);
  form.append(
    formField('Trigger', triggerInput, triggerError.line),
    latex.field,
    formField('Name (optional)', nameInput),
    formField('Keywords (optional)', keywordsInput),
    buttons,
  );
  // An edited shortcut's problems show at once; a new one opens clean.
  refresh(initial !== undefined);
  queueMicrotask(() => triggerInput.focus());
  return form;
}

/**
 * The common set, grouped and rendered, as it will look once added. It
 * starts closed and builds its rows on first open: 45 maths previews would
 * otherwise cost every first visit to the tab, opened or not.
 */
function buildCommonSet(): HTMLDetailsElement {
  const details = document.createElement('details');
  details.className = 'shortcuts-common';
  const summary = document.createElement('summary');
  summary.className = 'disclosure__summary';
  summary.textContent = 'What the common set adds';
  details.appendChild(summary);
  let built = false;
  details.addEventListener('toggle', () => {
    if (!details.open || built) return;
    built = true;
    details.append(...commonSetGroups());
  });
  return details;
}

function commonSetGroups(): HTMLElement[] {
  const groups = new Map<string, (typeof COMMON_SHORTCUTS)[number][]>();
  for (const entry of COMMON_SHORTCUTS) {
    groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry]);
  }
  const sections: HTMLElement[] = [];
  for (const [group, entries] of groups) {
    const section = document.createElement('div');
    section.className = 'shortcuts-common__group';
    const title = document.createElement('p');
    title.className = 'shortcuts-common__name';
    title.id = `shortcuts-common-${group.toLowerCase().replaceAll(' ', '-')}`;
    title.textContent = group;
    const list = document.createElement('ul');
    list.className = 'shortcuts-common__list';
    list.setAttribute('aria-labelledby', title.id);
    for (const entry of entries) {
      const item = document.createElement('li');
      item.className = 'shortcuts-common__item';
      const trigger = document.createElement('span');
      trigger.className = 'shortcuts-common__trigger';
      trigger.textContent = entry.trigger;
      const glyph = document.createElement('span');
      glyph.className = 'shortcuts-common__glyph';
      glyph.setAttribute('aria-hidden', 'true');
      renderPreview(glyph, entry.latex);
      const name = document.createElement('span');
      name.className = 'visually-hidden';
      name.textContent = `, ${entry.name ?? entry.latex}`;
      item.append(trigger, glyph, name);
      list.appendChild(item);
    }
    section.append(title, list);
    sections.push(section);
  }
  return sections;
}

export type CustomShortcutsPanel = EntryListView<Shortcut>;

/** Where a common-set shortcut sits: its group's rank and its own place. */
const COMMON_PLACE = (() => {
  const groups: string[] = [];
  const place = new Map<string, { group: string; rank: number; index: number }>();
  COMMON_SHORTCUTS.forEach((entry, index) => {
    if (!groups.includes(entry.group)) groups.push(entry.group);
    const rank = groups.indexOf(entry.group) + 1;
    place.set(`${entry.trigger}\0${entry.latex}`, { group: entry.group, rank, index });
  });
  return place;
})();

/** A shortcut still as the common set wrote it; an edited one is the user's. */
const commonPlace = (shortcut: Shortcut) => COMMON_PLACE.get(`${shortcut.trigger}\0${shortcut.latex}`);

/** A trigger a shortcut may not take: a LaTeX command or a formula's. */
function unavailable(trigger: string): boolean {
  const problem = triggerProblem(trigger);
  return problem !== null && problem.kind !== 'shortcut';
}

export function buildCustomShortcutsPanel(
  editor: EditorController,
  options: { onEscape: () => void },
): CustomShortcutsPanel {
  const addBtn = button('Add shortcut');

  // Empty state: how a shortcut is used, the three ways in, then the
  // common set.
  const emptyView = document.createElement('div');
  emptyView.className = 'library-panel__empty-view';
  const howTo = document.createElement('p');
  howTo.className = 'library-panel__intro';
  howTo.textContent = 'A shortcut inserts maths when you type \\ and its trigger, then Space.';
  const emptyButtons = document.createElement('div');
  emptyButtons.className = 'library-form__buttons';
  const emptyCommon = button('Add common shortcuts', 'btn btn--primary');
  const emptyAdd = button('Add shortcut');
  const emptyImport = button('Import shortcuts…');
  emptyButtons.append(emptyAdd, emptyImport);
  // The filled button alone on its line, the other two ways in under it,
  // as the empty Library lays out Save and its two.
  emptyCommon.classList.add('library-panel__lead');
  emptyView.append(howTo, emptyCommon, emptyButtons, buildCommonSet());

  // Formulae's triggers and anything MathLive treats as a command are left
  // out, so the set can never shadow either.
  const commonSet = (): typeof COMMON_SHORTCUTS =>
    COMMON_SHORTCUTS.filter((entry) => !unavailable(entry.trigger));
  const addCommon = (): number => addSeededShortcuts(commonSet());

  const editForm = (shortcut: Shortcut, hooks: FormHooks): HTMLElement =>
    createShortcutForm({
      heading: `Edit \\${shortcut.trigger}`,
      submitLabel: 'Save changes',
      initial: shortcut,
      onSubmit: (fields) => {
        updateShortcut(shortcut.id, fields);
        hooks.close();
        report(`Saved \\${fields.trigger}. Type it in the equation, then Space.`);
      },
      onClose: () => hooks.close(),
      extraControls: [hooks.deleteButton],
    });

  const view: CustomShortcutsPanel = createEntryListView<Shortcut>({
    id: 'shortcuts',
    noun: { one: 'shortcut', many: 'shortcuts' },
    store: {
      get: getShortcuts,
      onChange: onShortcutsChange,
      isReadOnly: areShortcutsReadOnly,
      loadProblem: shortcutsLoadProblem,
      delete: deleteShortcut,
      restore: restoreShortcut,
      exportJson: exportShortcuts,
      parseFile: parseShortcutsFile,
      hasSeeded: hasSeededShortcuts,
      removeSeeded: removeSeededShortcuts,
    },
    exportFileName: 'radicand-shortcuts.json',
    displayName: (shortcut) => `\\${shortcut.trigger}`,
    spokenName: (shortcut) => `\\${shortcut.trigger}`,
    row: (shortcut) => {
      const trigger = document.createElement('span');
      trigger.className = 'shortcut-row__trigger';
      trigger.setAttribute('aria-hidden', 'true');
      trigger.textContent = shortcut.trigger;
      let text: HTMLElement;
      if (shortcut.name) {
        text = document.createElement('span');
        text.className = 'shortcut-row__name';
        text.textContent = shortcut.name;
      } else {
        text = document.createElement('code');
        text.className = 'shortcut-row__code';
        text.textContent = shortcut.latex;
      }
      text.setAttribute('aria-hidden', 'true');
      const glyph = document.createElement('span');
      glyph.className = 'shortcut-row__glyph';
      // A matrix or cases block is two rows of maths: drawn smaller, so its
      // row keeps the list's height.
      if (shortcut.latex.includes('\\begin{')) glyph.classList.add('shortcut-row__glyph--stacked');
      glyph.setAttribute('aria-hidden', 'true');
      return {
        content: [trigger, text, glyph],
        label: `${shortcut.trigger}, inserts ${shortcut.latex}${shortcut.name ? `, ${shortcut.name}` : ''}`,
        search: foldForMatch(`${shortcut.trigger} ${shortcut.name ?? ''} ${shortcut.keywords ?? ''} ${shortcut.latex}`),
        previews: [{ target: glyph, latex: shortcut.latex }],
      };
    },
    insert: (shortcut, focusField) => insertUserEntry(editor, fromShortcut(shortcut), focusField),
    // The user's own alphabetically, the common set in its own order.
    order: (entries) =>
      [...entries].sort((a, b) => {
        const pa = commonPlace(a);
        const pb = commonPlace(b);
        if (pa && pb) return pa.index - pb.index;
        if (pa || pb) return pa ? 1 : -1;
        return (
          a.trigger.localeCompare(b.trigger, 'en', { sensitivity: 'base' }) ||
          a.trigger.localeCompare(b.trigger, 'en')
        );
      }),
    group: (shortcut) => {
      const place = commonPlace(shortcut);
      return place ? { label: place.group, rank: place.rank } : { label: 'Your shortcuts', rank: 0 };
    },
    extraControls: [addBtn],
    emptyView,
    editForm,
    starter: {
      addLabel: 'Add common shortcuts',
      removeLabel: 'Remove common shortcuts',
      add: addCommon,
      missing: () => countMissingShortcuts(commonSet()),
      alreadyAdded: 'The common shortcuts are already in your list',
    },
    nextStep: 'Try one in the equation.',
    planImport: (imported, fileName) => planImport(imported, fileName),
    onEscape: options.onEscape,
  });
  // The long list: its filter and group headings stay in view (styles.css).
  view.element.classList.add('shortcuts-panel');

  const openAdd = (opener: HTMLElement): void => {
    view.showForm(
      createShortcutForm({
        heading: 'Add shortcut',
        submitLabel: 'Save shortcut',
        onSubmit: (fields) => {
          const added = addShortcut(fields);
          view.closeForm(view.rowButton(added.id, 'insert'));
          report(`Added \\${added.trigger}. Type it in the equation, then Space.`);
        },
        onClose: () => view.closeForm(),
      }),
      opener,
    );
  };
  addBtn.addEventListener('click', () => openAdd(addBtn));
  emptyAdd.addEventListener('click', () => openAdd(emptyAdd));
  emptyCommon.addEventListener('click', () => {
    view.addStarter();
    view.focus();
  });
  emptyImport.addEventListener('click', () => view.chooseFile(emptyImport));
  return view;
}

/**
 * What an import of a shortcuts file will do: the triggers it must skip,
 * the ones that clash with the list, and those the file repeats.
 */
function planImport(imported: Shortcut[], fileName: string) {
  // A trigger that is a LaTeX command or a formula's is never imported:
  // the form would refuse it, so the file cannot sneak it in. A copy
  // renamed on import must avoid them too.
  const blocked: Shortcut[] = [];
  const accepted: Shortcut[] = [];
  for (const entry of imported) {
    if (unavailable(entry.trigger)) blocked.push(entry);
    else accepted.push(entry);
  }
  const own = new Set(getShortcuts().map((s) => s.trigger));
  const clashing = accepted.filter((entry) => own.has(entry.trigger)).length;
  const counts = new Map<string, number>();
  for (const entry of accepted) counts.set(entry.trigger, (counts.get(entry.trigger) ?? 0) + 1);
  const repeated = [...counts].filter(([, count]) => count > 1).map(([trigger]) => trigger);

  const parts: HTMLElement[] = [];
  const repeats = repeated.length > 0 ? repeatsField(fileName, repeated) : null;
  if (repeats) parts.push(repeats.element);
  if (blocked.length > 0) {
    const inLibrary = blocked
      .filter((entry) => triggerProblem(entry.trigger)?.kind === 'formula')
      .map((entry) => entry.trigger);
    const commands = blocked
      .filter((entry) => !inLibrary.includes(entry.trigger))
      .map((entry) => entry.trigger);
    const named = (triggers: string[]) => listedNodes(triggers.map((t) => triggerCode(t)));
    const note = document.createElement('p');
    note.className = 'field__hint';
    if (inLibrary.length > 0) {
      const one = inLibrary.length === 1;
      note.append(
        ...named(inLibrary),
        ` ${one ? 'is a formula’s trigger' : 'are formulae’s triggers'} ` +
          `and will be skipped. Change ${one ? 'it' : 'them'} in the Library to import ${one ? 'it' : 'them'}.`,
      );
    }
    if (commands.length > 0) {
      const one = commands.length === 1;
      if (inLibrary.length > 0) note.append(' ');
      note.append(
        ...named(commands),
        ` ${one ? 'is a LaTeX command' : 'are LaTeX commands'} and will be skipped.`,
      );
    }
    parts.push(note);
  }

  return {
    ...(clashing > 0
      ? {
          summary:
            clashing === 1
              ? 'One of them uses a trigger you already have.'
              : `${clashing} of them use triggers you already have.`,
        }
      : {}),
    parts,
    run: (strategy: ImportStrategy) => {
      const keepAll = repeats?.value() !== 'first';
      const { entries, dropped } = resolveRepeats(accepted, {
        keepAll,
        taken: (trigger) => (strategy !== 'replace' && own.has(trigger)) || unavailable(trigger),
      });
      const result = importShortcuts(entries, strategy, (candidate) => unavailable(candidate.trigger));
      return { result, skipped: result.skipped + blocked.length + dropped, note: '' };
    },
  };
}
