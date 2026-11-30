/**
 * The Shortcuts tab: the user's own `\`-triggers in the shared list view
 * (entry-list-view.ts), each row the trigger at the left and the name over
 * the rendered result and its LaTeX.
 *
 * With no shortcuts yet the list is replaced by how to use one, the three
 * ways to get some (add one, add the common set, import a file) and the
 * common set itself, grouped and rendered, so what that button adds is
 * visible before it is pressed.
 *
 * Every trigger the form or an import accepts is checked against the whole
 * `\`-trigger namespace (triggerProblem): a shortcut can never shadow a LaTeX
 * command or a formula's trigger, and an import names the ones it skips.
 */
import type { EditorController } from './editor';
import { announce, report } from './a11y';
import { button, createEntryListView, listed, renderPreview } from './entry-list-view';
import type { EntryListView, FormHooks } from './entry-list-view';
import { createFormShell, createLatexEditor, formField, textInput, triggerHint } from './library-form';
import type { FormProblem } from './library-form';
import {
  addSeededShortcuts,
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
  recordShortcutUse,
  removeSeededShortcuts,
  restoreShortcut,
  shortcutLabel,
  updateShortcut,
} from './shortcuts';
import type { NewShortcut, Shortcut } from './shortcuts';
import { COMMON_SHORTCUTS } from './shortcuts-common';
import { triggerProblem } from './triggers';
import type { ImportStrategy } from './entry-store';

/** "1 shortcut", "3 shortcuts". */
function shortcuts(count: number): string {
  return `${count} shortcut${count === 1 ? '' : 's'}`;
}

/**
 * The choice offered when a file uses the same trigger more than once:
 * keep every copy under a new trigger, or only the first.
 */
function repeatsField(fileName: string, repeated: readonly string[]): HTMLFieldSetElement {
  const field = document.createElement('fieldset');
  field.className = 'library-form__field';
  const legend = document.createElement('legend');
  legend.className = 'library-form__label';
  legend.textContent = 'Repeated triggers in the file';
  const hint = document.createElement('p');
  hint.className = 'field__hint';
  hint.id = 'shortcuts-import-repeats-hint';
  const one = repeated.length === 1;
  hint.textContent =
    `${listed(repeated.map((trigger) => `\\${trigger}`))} ` +
    `${one ? 'appears' : 'each appear'} more than once in ${fileName}.`;
  field.setAttribute('aria-describedby', hint.id);
  field.append(legend, hint);
  const choices = [
    { value: 'rename', label: 'Keep every copy, giving the extra copies new triggers' },
    { value: 'first', label: 'Keep only the first copy of each' },
  ];
  choices.forEach(({ value, label }, index) => {
    const row = document.createElement('label');
    row.className = 'library-form__radio';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'shortcuts-import-repeats';
    radio.value = value;
    radio.checked = index === 0;
    row.append(radio, document.createTextNode(` ${label}`));
    field.appendChild(row);
  });
  return field;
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

/** The trigger as typed in the form: a leading backslash is allowed. */
function cleanTrigger(value: string): string {
  return value.trim().replace(/^\\/, '');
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
 * Name and Keywords. A field's problem shows once that field has been
 * edited, or on an attempt to save – an empty new form opens clean.
 */
function createShortcutForm(options: ShortcutFormOptions): HTMLFormElement {
  const initial = options.initial;
  const triggerInput = textInput(initial?.trigger ?? '', false);
  const triggerError = document.createElement('p');
  triggerError.className = 'field__error';
  triggerError.setAttribute('role', 'status');
  const nameInput = textInput(initial?.name ?? '');
  const keywordsInput = textInput(initial?.keywords ?? '');

  let attempted = false;
  let triggerTouched = false;
  let latexTouched = initial !== undefined;

  const latex = createLatexEditor({
    initial: initial?.latex ?? '',
    emptyMessage: 'Enter the LaTeX this shortcut inserts.',
    onInput: () => {
      latexTouched = true;
      refresh();
    },
  });

  const refresh = (): FormProblem | null => {
    const trigger = cleanTrigger(triggerInput.value);
    const triggerIssue =
      trigger === ''
        ? 'Enter a trigger of two or more letters.'
        : (triggerProblem(trigger, initial?.id)?.message ?? null);
    const showTrigger = triggerIssue !== null && (attempted || triggerTouched);
    triggerError.textContent = showTrigger ? (triggerIssue ?? '') : '';
    triggerInput.setAttribute('aria-invalid', String(showTrigger));

    // The LaTeX box validates (and paints its own problem) only once it is
    // in play, so a fresh form does not open on an error.
    const latexValid = attempted || latexTouched ? latex.validate() : latex.value() !== '';
    return triggerIssue !== null
      ? { control: triggerInput, message: triggerIssue }
      : !latexValid
        ? { control: latex.input, message: latex.problem() || 'Enter the LaTeX this shortcut inserts.' }
        : null;
  };

  triggerInput.addEventListener('input', () => {
    triggerTouched = true;
    refresh();
  });

  const { form, buttons } = createFormShell({
    title: options.heading,
    submitLabel: options.submitLabel,
    check: () => {
      attempted = true;
      return refresh();
    },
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
    formField('Trigger', triggerInput, triggerHint(), triggerError),
    latex.field,
    formField('Name (optional)', nameInput),
    formField('Keywords (optional)', keywordsInput),
    buttons,
  );
  if (initial !== undefined) latex.validate();
  refresh();
  queueMicrotask(() => triggerInput.focus());
  return form;
}

/** The common set, grouped and rendered, as it will look once added. */
function buildCommonSet(): HTMLDetailsElement {
  const details = document.createElement('details');
  details.className = 'shortcuts-common';
  details.open = true;
  const summary = document.createElement('summary');
  summary.className = 'disclosure__summary';
  summary.textContent = 'What the common set adds';
  details.appendChild(summary);

  const groups = new Map<string, (typeof COMMON_SHORTCUTS)[number][]>();
  for (const entry of COMMON_SHORTCUTS) {
    groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry]);
  }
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
    details.appendChild(section);
  }
  return details;
}

export type CustomShortcutsPanel = EntryListView<Shortcut>;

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
  howTo.className = 'field__hint';
  howTo.textContent = 'A shortcut inserts maths when you type \\ and its trigger, then Space.';
  const emptyButtons = document.createElement('div');
  emptyButtons.className = 'library-form__buttons';
  const emptyAdd = button('Add shortcut');
  const emptyCommon = button('Add common shortcuts');
  const emptyImport = button('Import shortcuts…');
  emptyButtons.append(emptyAdd, emptyCommon, emptyImport);
  emptyView.append(howTo, emptyButtons, buildCommonSet());

  // Formulae's triggers and anything MathLive treats as a command are left
  // out, so the set can never shadow either.
  const addCommon = (): void => {
    const added = addSeededShortcuts(COMMON_SHORTCUTS.filter((entry) => !unavailable(entry.trigger)));
    report(
      added === 0 ? 'The common shortcuts are already in your list' : `Added ${shortcuts(added)}`,
    );
  };

  const editForm = (shortcut: Shortcut, hooks: FormHooks): HTMLElement =>
    createShortcutForm({
      heading: `Edit \\${shortcut.trigger}`,
      submitLabel: 'Save changes',
      initial: shortcut,
      onSubmit: (fields) => {
        updateShortcut(shortcut.id, fields);
        hooks.close();
        report(`Saved \\${fields.trigger}`);
      },
      onClose: () => hooks.close(),
      ...(hooks.deleteButton ? { extraControls: [hooks.deleteButton] } : {}),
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
      const text = document.createElement('span');
      text.className = 'library-row__text';
      text.setAttribute('aria-hidden', 'true');
      if (shortcut.name) {
        const name = document.createElement('span');
        name.className = 'library-row__name';
        name.textContent = shortcut.name;
        text.appendChild(name);
      }
      const preview = document.createElement('span');
      preview.className = 'library-row__preview shortcut-row__preview';
      const glyph = document.createElement('span');
      glyph.className = 'shortcut-row__glyph';
      const code = document.createElement('code');
      code.className = 'shortcut-row__code';
      code.textContent = shortcut.latex;
      preview.append(glyph, code);
      text.appendChild(preview);
      return {
        content: [trigger, text],
        label: `${shortcut.trigger}, inserts ${shortcut.latex}${shortcut.name ? `, ${shortcut.name}` : ''}`,
        search: `${shortcut.trigger} ${shortcut.name ?? ''} ${shortcut.keywords ?? ''} ${shortcut.latex}`.toLowerCase(),
        previews: [{ target: glyph, latex: shortcut.latex }],
      };
    },
    insert: (shortcut, focusField) => {
      editor.insert(shortcut.latex, { focus: focusField });
      recordShortcutUse(shortcut.id);
      announce(`Inserted ${shortcutLabel(shortcut)}`);
    },
    order: (entries) =>
      [...entries].sort(
        (a, b) =>
          a.trigger.localeCompare(b.trigger, 'en', { sensitivity: 'base' }) ||
          a.trigger.localeCompare(b.trigger, 'en'),
      ),
    extraControls: [addBtn],
    emptyView,
    editForm,
    starter: {
      addLabel: 'Add common shortcuts',
      removeLabel: 'Remove common shortcuts',
      add: addCommon,
    },
    planImport: (imported, fileName) => planImport(imported, fileName),
    onEscape: options.onEscape,
  });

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
    addCommon();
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
  if (repeated.length > 0) parts.push(repeatsField(fileName, repeated));
  if (blocked.length > 0) {
    const inLibrary = blocked
      .filter((entry) => triggerProblem(entry.trigger)?.kind === 'formula')
      .map((entry) => entry.trigger);
    const commands = blocked
      .filter((entry) => !inLibrary.includes(entry.trigger))
      .map((entry) => entry.trigger);
    const note = document.createElement('p');
    note.className = 'field__hint';
    const sentences: string[] = [];
    if (inLibrary.length > 0) {
      const one = inLibrary.length === 1;
      sentences.push(
        `${listed(inLibrary)} ${one ? 'is a formula’s trigger' : 'are formulae’s triggers'} ` +
          `and will be skipped. Change ${one ? 'it' : 'them'} in the Library to import ${one ? 'it' : 'them'}.`,
      );
    }
    if (commands.length > 0) {
      const one = commands.length === 1;
      sentences.push(
        `${listed(commands.map((t) => `\\${t}`))} ${one ? 'is a LaTeX command' : 'are LaTeX commands'} ` +
          'and will be skipped.',
      );
    }
    note.textContent = sentences.join(' ');
    parts.push(note);
  }

  return {
    ...(clashing > 0
      ? { summary: `${clashing} ${clashing === 1 ? 'uses a trigger' : 'use triggers'} you already have.` }
      : {}),
    parts,
    run: (strategy: ImportStrategy, form: HTMLFormElement) => {
      const keepAll =
        form.querySelector<HTMLInputElement>('input[name="shortcuts-import-repeats"]:checked')
          ?.value !== 'first';
      const { entries, dropped } = resolveRepeats(accepted, {
        keepAll,
        taken: (trigger) => (strategy !== 'replace' && own.has(trigger)) || unavailable(trigger),
      });
      const result = importShortcuts(entries, strategy, (candidate) => unavailable(candidate.trigger));
      return { result, skipped: result.skipped + blocked.length + dropped, note: '' };
    },
  };
}
