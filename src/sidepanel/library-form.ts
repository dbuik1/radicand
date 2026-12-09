/**
 * The authoring forms' shared parts – the form shell, a labelled field and
 * the LaTeX box – and the formula form built from them, used by the
 * capture flow ("Save to library" / Alt+S) and by Edit in the Library tab.
 * The shortcut form is built from the same parts. A form is shown in
 * place, not as a modal: it traps no focus and dims nothing.
 *
 * Fields: Name (focused on mount), the LaTeX body (with a "Make empty
 * slot" control that turns the selected part of the body text into a
 * `\placeholder{}` slot – template authoring without new syntax), Trigger,
 * Keywords, Category, a read-only live preview, and Save/Cancel. `#?` typed in the
 * body is normalised to `\placeholder{}` on save; `validateLatex` errors
 * show under their field once it is left or on Save, described to the
 * field, and block saving, so a body that would render as an error atom is
 * never stored. Enter in a single-line field saves – or, while a field
 * has a problem, moves focus to that field and announces the problem;
 * Escape anywhere cancels.
 */
import { convertLatexToMarkup, validateLatex } from 'mathlive';
import type { LatexSyntaxError, ParserErrorCode } from 'mathlive';
import { announceFieldError } from './a11y';
import { getLibraryEntries } from './library';
import { categoriesOf } from './library-filter';
import { hasNameMaths, renderName, spokenName } from './name-maths';
import type { NewLibraryEntry } from './library';
import { triggerProblem } from './triggers';

export interface LibraryFormOptions {
  /** Heading above the fields; omitted when the host shows its own title. */
  title?: string;
  /**
   * Fold LaTeX, Trigger, Keywords and Category behind a "More options" disclosure so
   * the quick path is Name then Enter (the capture form). The disclosure
   * opens itself when one of those fields has a problem to show.
   */
  moreOptions?: boolean;
  initial: Partial<NewLibraryEntry>;
  /**
   * The name an empty Name field saves as, shown in the field while it is
   * empty. Without one an empty name saves as "Untitled formula".
   */
  fallbackName?: string;
  /** Entry id being edited, so its own trigger does not self-collide. */
  excludeId?: string;
  submitLabel: string;
  /** Called with validated, normalised fields. */
  onSubmit: (fields: NewLibraryEntry) => void;
  /** Called on Cancel/Escape, and after a successful submit. */
  onClose: () => void;
  /** Controls on a row of their own under Save and Cancel (Edit's Delete). */
  extraControls?: HTMLElement[];
}

/**
 * LaTeX as a static preview draws it. An empty slot renders as nothing
 * outside the field, which leaves a template reading as a stray minus or
 * an empty box, so each one is drawn as the square the field shows. A slot
 * that is the whole argument of a type style would show only that square,
 * the same for every style, so it shows sample letters in the style instead:
 * "Aa", or "A" where the alphabet has capitals only. The square carries a
 * class so it can sit in a quieter colour than the maths around it.
 */
export function previewLatex(latex: string): string {
  return latex
    .replace(
      /\\(text|textbf|textit|textrm|textsf|texttt|mathbf|mathrm|mathit|mathsf|mathtt|boldsymbol|operatorname)\{\s*\\placeholder(?:\[[^\]]*\])?\{\}\s*\}/g,
      '\\$1{Aa}',
    )
    .replace(
      /\\(mathbb|mathcal|mathfrak|mathscr)\{\s*\\placeholder(?:\[[^\]]*\])?\{\}\s*\}/g,
      '\\$1{A}',
    )
    .replace(/\\placeholder(\[[^\]]*\])?\{\}/g, '\\class{preview-slot}{□}');
}

/** Normalise a body for storage: `#?` becomes a real placeholder. */
function normaliseBody(body: string): string {
  return body.replaceAll('#?', '\\placeholder{}').trim();
}

/**
 * What each MathLive parser code means for the person typing the LaTeX:
 * one plain sentence naming their fix, quoting the offending command where
 * MathLive supplies it. `arg` already carries the backslash for commands.
 */
const PROBLEM_TEXT: Record<ParserErrorCode, (arg?: string) => string> = {
  'unknown-command': (arg) => `${arg ?? 'This command'} is not a LaTeX command`,
  'invalid-command': (arg) => `${arg ?? 'This command'} cannot be used here`,
  'unbalanced-braces': () => 'Every { needs a matching }',
  'unknown-environment': (arg) =>
    arg ? `${arg} is not a LaTeX environment` : 'This is not a LaTeX environment',
  'unbalanced-environment': (arg) =>
    arg ? `\\begin{${arg}} needs a matching \\end{${arg}}` : 'Every \\begin needs a matching \\end',
  'unbalanced-mode-shift': () => 'Every $ or \\( needs its closing $ or \\)',
  'missing-argument': (arg) => `${arg ?? 'This command'} needs an argument in { }`,
  'too-many-infix-commands': () => 'Use only one \\over, \\atop or \\choose in a group',
  'unexpected-command-in-string': (arg) => `${arg ?? 'A command'} cannot be used inside text`,
  'missing-unit': () => 'A size needs a unit, such as 2pt or 1em',
  'unexpected-delimiter': (arg) => `${arg ?? 'This'} cannot be used as a delimiter here`,
  'unexpected-token': (arg) => `${arg ?? 'This'} cannot be used here`,
  'unexpected-end-of-string': () => 'The LaTeX ends before a { or \\left is closed',
  'improper-alphabetic-constant': () => 'A letter cannot be used as a constant here',
};

/** The inline error for a body that does not render, in the user's terms. */
export function latexProblemText(problems: readonly LatexSyntaxError[]): string {
  const sentences = problems.map((problem) => {
    const describe = PROBLEM_TEXT[problem.code];
    return describe ? describe(problem.arg) : 'This LaTeX cannot be rendered';
  });
  return [...new Set(sentences)].map((sentence) => `${sentence}.`).join(' ');
}

// Unique ids across forms (capture and edit can exist in the same panel).
let fieldIdCounter = 0;

export function formField(
  labelText: string,
  input: HTMLInputElement | HTMLTextAreaElement,
  ...descriptions: HTMLElement[]
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'library-form__field';
  const label = document.createElement('label');
  label.className = 'library-form__label';
  label.textContent = labelText;
  const id = `library-field-${fieldIdCounter++}`;
  input.id = id;
  label.htmlFor = id;
  wrap.append(label, input);
  if (descriptions.length > 0) {
    // Hints and errors describe the field, so a screen reader reads them on
    // arrival at the field, not only when they change.
    descriptions.forEach((description, index) => {
      description.id = `${id}-hint${index === 0 ? '' : `-${index}`}`;
    });
    input.setAttribute('aria-describedby', descriptions.map((d) => d.id).join(' '));
    wrap.append(...descriptions);
  }
  return wrap;
}

/** A plain one-line text input for a form. */
/** A labelled set of radio buttons, the first one chosen. */
export interface RadioGroup<V extends string> {
  element: HTMLFieldSetElement;
  /** The chosen value. */
  value: () => V;
}

export function radioGroup<V extends string>(options: {
  name: string;
  legend: string;
  /** A line under the legend, read with the group: text, or text and elements. */
  hint?: { id: string; text: string | readonly (string | Node)[] };
  /** `warning`: a line under the choice saying what it destroys. */
  choices: readonly { value: V; label: string; warning?: string }[];
}): RadioGroup<V> {
  const field = document.createElement('fieldset');
  field.className = 'library-form__field';
  const legend = document.createElement('legend');
  legend.className = 'library-form__label';
  legend.textContent = options.legend;
  field.appendChild(legend);
  if (options.hint) {
    const hint = document.createElement('p');
    hint.className = 'field__hint';
    hint.id = options.hint.id;
    if (typeof options.hint.text === 'string') hint.textContent = options.hint.text;
    else hint.append(...options.hint.text);
    field.setAttribute('aria-describedby', hint.id);
    field.appendChild(hint);
  }
  const radios = options.choices.map(({ value, label, warning }, index) => {
    const row = document.createElement('label');
    row.className = 'library-form__radio';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.className = 'field__checkbox';
    radio.name = options.name;
    radio.value = value;
    radio.checked = index === 0;
    const text = document.createElement('span');
    text.append(label);
    if (warning) {
      const line = document.createElement('span');
      line.className = 'library-form__radio-warning';
      line.id = `${options.name}-${value}-warning`;
      line.textContent = warning;
      radio.setAttribute('aria-describedby', line.id);
      text.append(line);
    }
    row.append(radio, text);
    field.appendChild(row);
    return radio;
  });
  const first = options.choices[0]!.value;
  return {
    element: field,
    value: () => (radios.find((radio) => radio.checked)?.value as V | undefined) ?? first,
  };
}

export function textInput(value: string, spellcheck = true): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'field__control library-form__input';
  input.value = value;
  input.autocomplete = 'off';
  input.spellcheck = spellcheck;
  return input;
}

/** The trigger as typed in a form: a leading backslash is allowed. */
export function cleanTrigger(value: string): string {
  return value.trim().replace(/^\\/, '');
}

export interface FieldError {
  /** The line under the field; pass it to formField after the field's hint. */
  line: HTMLElement;
  /**
   * Set the field's problem, or null when it has none. A problem shows once
   * `reveal` is true – the field was left changed, or Save was pressed – and
   * then follows the value until it is fixed; a problem typed after that
   * waits for the next reveal.
   */
  update: (problem: string | null, reveal?: boolean) => void;
}

/**
 * A field's error line. It is plain text described to the field, not a live
 * region: a failed Save speaks the form's one problem, and focus landing on
 * the field reads the line, so nothing is spoken while the user types.
 */
export function createFieldError(input: HTMLInputElement | HTMLTextAreaElement): FieldError {
  const line = document.createElement('p');
  line.className = 'field__error';
  let shown = false;
  return {
    line,
    update: (problem, reveal = false) => {
      if (problem === null) shown = false;
      else if (reveal) shown = true;
      line.textContent = shown ? (problem ?? '') : '';
      input.setAttribute('aria-invalid', String(shown));
    },
  };
}

/**
 * The status after a formula is saved: its name, then how to use it – by
 * its trigger where it has one, otherwise from the list.
 */
export function savedFormulaReport(name: string, trigger: string | undefined, list: string): string {
  const next = trigger ? `Type \\${trigger}, then Space.` : `Insert it from ${list}.`;
  return `Saved “${spokenName(name)}”. ${next}`;
}

/** The first field with a problem, for Enter to land on. */
export interface FormProblem {
  control: HTMLElement;
  message: string;
}

export interface FormShellOptions {
  /** Heading above the fields, which may hold maths between $ signs. */
  title?: string;
  submitLabel: string;
  /** Re-validate; the first problem, or null when the form can be saved. */
  check: () => FormProblem | null;
  /** Called with the form valid. */
  submit: () => void;
  /** Called on Cancel and Escape. */
  onClose: () => void;
  /** Controls on a row of their own under Save and Cancel, such as an edit form's Delete. */
  extraControls?: HTMLElement[];
}

/**
 * The shell every authoring form shares: an optional heading, Save and
 * Cancel, and the keys. Enter saves – or, while a field has a problem,
 * reads the problem out and moves focus to that field, so Save never sits
 * disabled without saying why. Escape anywhere in the form cancels.
 */
export function createFormShell(options: FormShellOptions): {
  form: HTMLFormElement;
  buttons: HTMLElement;
} {
  const form = document.createElement('form');
  form.className = 'library-form';
  if (options.title !== undefined) {
    const heading = document.createElement('h3');
    heading.className = 'library-form__title';
    heading.id = `library-form-title-${fieldIdCounter++}`;
    renderName(heading, options.title);
    form.setAttribute('aria-labelledby', heading.id);
    form.appendChild(heading);
  }
  const save = document.createElement('button');
  save.type = 'submit';
  save.className = 'btn btn--primary';
  save.textContent = options.submitLabel;
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn btn--secondary';
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', () => options.onClose());
  const row = document.createElement('div');
  row.className = 'library-form__buttons';
  row.append(save, cancel);
  // Delete gets a row of its own under a hairline, never beside Cancel,
  // so a slip off one cannot land on the other.
  const extras = options.extraControls ?? [];
  let buttons: HTMLElement = row;
  if (extras.length > 0) {
    buttons = document.createElement('div');
    buttons.className = 'library-form__actions';
    const danger = document.createElement('div');
    danger.className = 'library-form__danger';
    danger.append(...extras);
    buttons.append(row, danger);
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const problem = options.check();
    if (problem) {
      announceFieldError(problem.message);
      problem.control.focus();
      return;
    }
    options.submit();
  });
  form.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      options.onClose();
    }
  });
  return { form, buttons };
}

export interface LatexEditor {
  /** The labelled field: textarea, its error line and "Insert empty slot". */
  field: HTMLElement;
  input: HTMLTextAreaElement;
  /** The rendered preview; the host places it. */
  preview: HTMLElement;
  /**
   * Re-validate and re-render when the LaTeX changed; true when it renders.
   * `reveal` shows a problem on the error line (see FieldError).
   */
  validate: (reveal?: boolean) => boolean;
  /** The current problem, or '' when there is none. */
  problem: () => string;
  /** The LaTeX as it would be stored. */
  value: () => string;
}

/**
 * The LaTeX box both forms share: a monospace textarea, a "Make empty
 * slot" control that turns the selected text into a Tab-navigable
 * `\placeholder{}` slot, an error line described to the field, and a
 * rendered preview. Validating and rendering is the costly part of a
 * form refresh, so it re-runs only when the LaTeX itself changed.
 */
export function createLatexEditor(options: {
  initial: string;
  /** What the problem line says while the box is empty. */
  emptyMessage: string;
  /** Called on every edit, including a blank-out. */
  onInput: () => void;
}): LatexEditor {
  const input = document.createElement('textarea');
  input.className = 'field__control library-form__body';
  input.rows = 3;
  input.value = options.initial;
  input.spellcheck = false;

  const error = createFieldError(input);

  const preview = document.createElement('div');
  preview.className = 'library-form__preview';
  preview.setAttribute('aria-hidden', 'true');

  let lastBody: string | null = null;
  let valid = true;
  let problemText = '';

  const blankOut = document.createElement('button');
  blankOut.type = 'button';
  blankOut.className = 'btn btn--ghost btn--slim library-form__slot';
  blankOut.textContent = 'Insert empty slot';
  blankOut.addEventListener('click', () => {
    const { selectionStart, selectionEnd } = input;
    if (selectionStart === null || selectionEnd === null || selectionStart === selectionEnd) {
      // Focus lands on the box, which reads this line as its description.
      error.line.textContent = 'Select part of the LaTeX first.';
      input.focus();
      return;
    }
    const before = input.value.slice(0, selectionStart);
    const after = input.value.slice(selectionEnd);
    input.value = `${before}\\placeholder{}${after}`;
    const caret = before.length + '\\placeholder{}'.length;
    input.setSelectionRange(caret, caret);
    input.focus();
    options.onInput();
  });

  const validate = (reveal = false): boolean => {
    const body = normaliseBody(input.value);
    if (body !== lastBody) {
      lastBody = body;
      problemText = '';
      if (body === '') {
        problemText = options.emptyMessage;
        preview.replaceChildren();
      } else {
        const problems = validateLatex(body);
        if (problems.length > 0) problemText = latexProblemText(problems);
        try {
          preview.innerHTML = convertLatexToMarkup(previewLatex(body));
        } catch {
          preview.replaceChildren();
        }
      }
      valid = problemText === '';
    }
    error.update(valid ? null : problemText, reveal);
    return valid;
  };

  input.addEventListener('input', options.onInput);
  input.addEventListener('change', () => validate(true));
  const field = formField('LaTeX', input, error.line);
  field.appendChild(blankOut);
  return {
    field,
    input,
    preview,
    validate,
    problem: () => problemText,
    value: () => normaliseBody(input.value),
  };
}

/**
 * Scroll the form's heading (or its top, if it has none) to the top of the
 * view when it, or the field about to take focus, is out of view. A form
 * already wholly placed is left still, so opening it never jumps.
 */
function revealFormTop(form: HTMLElement, field: HTMLElement): void {
  if (!form.isConnected) return;
  const top = form.querySelector<HTMLElement>('.library-form__title') ?? form;
  const scroller = form.closest<HTMLElement>('.panel-body');
  const view = scroller?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
  const tabs = scroller?.querySelector<HTMLElement>('.tabs');
  const tabsBottom = tabs && !tabs.hidden ? tabs.getBoundingClientRect().bottom : view.top;
  const fieldBottom = field.getBoundingClientRect().bottom;
  if (top.getBoundingClientRect().top >= tabsBottom && fieldBottom <= view.bottom) return;
  top.scrollIntoView({ block: 'start' });
}

export function createLibraryForm(options: LibraryFormOptions): HTMLElement {
  const nameInput = textInput(options.initial.name ?? '');
  if (options.fallbackName !== undefined) nameInput.placeholder = options.fallbackName;
  const namePreview = document.createElement('p');
  namePreview.className = 'library-form__name-preview';
  namePreview.setAttribute('aria-hidden', 'true');
  namePreview.hidden = true;
  const nameHint = document.createElement('p');
  nameHint.className = 'field__hint';
  nameHint.setAttribute('role', 'status');

  const latex = createLatexEditor({
    initial: options.initial.body ?? '',
    emptyMessage: 'Enter the LaTeX for this formula.',
    onInput: () => refresh(),
  });

  const triggerInput = textInput(options.initial.trigger ?? '', false);
  const triggerError = createFieldError(triggerInput);
  const triggerIssue = (): string | null =>
    triggerProblem(cleanTrigger(triggerInput.value), options.excludeId)?.message ?? null;
  const keywordsInput = textInput(options.initial.keywords ?? '');

  // Existing categories are offered, so a name is reused rather than
  // respelled into a second category.
  const categoryInput = textInput(options.initial.category ?? '');
  const categoryList = document.createElement('datalist');
  categoryList.id = `library-categories-${fieldIdCounter++}`;
  for (const { label } of categoriesOf(getLibraryEntries())) {
    const option = document.createElement('option');
    option.value = label;
    categoryList.appendChild(option);
  }
  // With no category yet there is nothing to offer, and no chevron.
  if (categoryList.childElementCount > 0) categoryInput.setAttribute('list', categoryList.id);

  const more = options.moreOptions ? document.createElement('details') : null;
  if (more) more.className = 'library-form__more';

  /**
   * Re-validate and re-render the preview; the first problem, if any.
   * `reveal` shows every field's problem (see FieldError).
   */
  const refresh = (reveal = false): FormProblem | null => {
    const bodyValid = latex.validate(reveal);
    const trigger = triggerIssue();
    triggerError.update(trigger, reveal);
    const problem = !bodyValid
      ? { control: latex.input, message: latex.problem() }
      : trigger !== null
        ? { control: triggerInput, message: trigger }
        : null;
    // A problem behind the closed disclosure would be invisible: open it.
    if (problem && more && !more.open) more.open = true;
    // Duplicate names are warned about, never blocked.
    const name = nameInput.value.trim();
    const duplicate = getLibraryEntries().some(
      (entry) => entry.name === name && entry.id !== options.excludeId,
    );
    nameHint.textContent =
      name !== '' && duplicate ? 'Another formula already has this name.' : '';
    return problem;
  };

  for (const input of [nameInput, triggerInput]) {
    input.addEventListener('input', () => refresh());
  }
  triggerInput.addEventListener('change', () => triggerError.update(triggerIssue(), true));
  // Maths between $ signs in the name is shown rendered under the field.
  const renderNamePreview = (): void => {
    const name = nameInput.value.trim();
    namePreview.hidden = !hasNameMaths(name);
    if (namePreview.hidden) namePreview.replaceChildren();
    else renderName(namePreview, name);
  };
  nameInput.addEventListener('input', renderNamePreview);

  const { form, buttons } = createFormShell({
    ...(options.title !== undefined ? { title: options.title } : {}),
    submitLabel: options.submitLabel,
    check: () => refresh(true),
    submit: () => {
      const trigger = cleanTrigger(triggerInput.value);
      const keywords = keywordsInput.value.trim();
      const category = categoryInput.value.trim();
      options.onSubmit({
        name: nameInput.value.trim() || options.fallbackName || 'Untitled formula',
        body: latex.value(),
        ...(trigger !== '' ? { trigger } : {}),
        ...(keywords !== '' ? { keywords } : {}),
        ...(category !== '' ? { category } : {}),
      });
      options.onClose();
    },
    onClose: options.onClose,
    ...(options.extraControls ? { extraControls: options.extraControls } : {}),
  });

  // The quick form leads with what it saves – the selection may be only
  // part of the equation – and the preview follows any edit made behind
  // More options.
  const bodyWrap = latex.field;
  const preview = latex.preview;
  const nameWrap = formField('Name', nameInput, nameHint);
  nameWrap.appendChild(namePreview);
  const triggerWrap = formField('Trigger (optional)', triggerInput, triggerError.line);
  const keywordsWrap = formField('Keywords (optional)', keywordsInput);
  const categoryWrap = formField('Category (optional)', categoryInput);
  categoryWrap.appendChild(categoryList);

  if (more) {
    const summary = document.createElement('summary');
    summary.className = 'disclosure__summary';
    summary.textContent = 'More options';
    const moreBody = document.createElement('div');
    moreBody.className = 'library-form__more-body';
    moreBody.append(bodyWrap, triggerWrap, keywordsWrap, categoryWrap);
    more.append(summary, moreBody);
    form.append(preview, nameWrap, more, buttons);
  } else {
    form.append(nameWrap, bodyWrap, preview, triggerWrap, keywordsWrap, categoryWrap, buttons);
  }
  // The starting values are the user's own (an equation or a saved
  // formula), so a problem in them shows at once.
  refresh(true);
  renderNamePreview();
  // Focus the name once mounted (the caller appends the form first). The
  // browser's own scroll on focus would bring just the field into view and
  // can leave the heading under the sticky tab bar, so the form's top is
  // shown first and the focus then moves without scrolling.
  queueMicrotask(() => {
    revealFormTop(form, nameInput);
    nameInput.focus({ preventScroll: true });
  });
  return form;
}
