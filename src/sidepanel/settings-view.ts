/**
 * Settings view.
 *
 * Renders the settings controls and applies changes live. The settings *data*
 * lives in settings.ts; this module is the view that reads/writes it.
 * Painting the appearance onto the document is appearance.ts's job, and the
 * keyboard shortcut reference is shortcuts-view.ts's – Settings holds
 * preferences only.
 *
 * The form is chunked into collapsible groups (Copy, Appearance, Speech,
 * Typing, Window, Interface), each a native `<details>` whose open state
 * persists, with labels above full-width controls, the one position that
 * never truncates at 320px. Every control is a native form element with an
 * associated `<label>`, so it is keyboard-operable and correctly named for
 * assistive tech (WCAG 4.1.2). A native control already speaks its new
 * state, so a change is announced only where its effect lands outside the
 * control. The form is the body of the workspace's Settings mode; adding
 * and removing the starter formulae lives with the other Library tools.
 */
import type { InterfacePartSpec } from './interface-parts';
import { INTERFACE_PARTS } from './interface-parts';
import { hiddenParts, setPart, showEveryPart } from './part-visibility';
import type { LatexWrap, Settings, Surface, Theme, SpeechRuleSet, SpeechVerbosity } from '../types';
import {
  getSettings,
  updateSettings,
  onSettingsChange,
  SPEECH_RATE_MAX,
  SPEECH_RATE_MIN,
} from './settings';
import { automaticVoice, browserLanguage, currentVoices, offeredVoices, onVoicesChange, voicesReady } from './voices';
import { announce } from './a11y';
import { openInTab, openInWindow } from './presentation';

/**
 * The Text size steps. Each multiplies the 18px root: Small 16, Medium 18,
 * Large 20, Larger 22 and Largest 24 px.
 */
const FONT_SCALES: { label: string; value: number }[] = [
  { label: 'Small', value: 16 / 18 },
  { label: 'Medium', value: 1 },
  { label: 'Large', value: 20 / 18 },
  { label: 'Larger', value: 22 / 18 },
  { label: 'Largest', value: 24 / 18 },
];

interface SelectOption<T> {
  label: string;
  value: T;
}

/** Build a labelled `<select>` and wire its change handler. */
function labelledSelect<T extends string>(
  id: string,
  labelText: string,
  options: SelectOption<T>[],
  selected: T,
  onChange: (value: T) => void,
  hintText?: string,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'field';

  const label = document.createElement('label');
  label.htmlFor = id;
  label.className = 'field__label';
  label.textContent = labelText;

  const select = document.createElement('select');
  select.id = id;
  select.className = 'field__control';
  for (const option of options) {
    const el = document.createElement('option');
    el.value = option.value;
    el.textContent = option.label;
    if (option.value === selected) el.selected = true;
    select.appendChild(el);
  }
  select.addEventListener('change', () => onChange(select.value as T));

  wrap.append(label, select);
  if (hintText) {
    const hint = document.createElement('span');
    hint.id = `${id}-hint`;
    hint.className = 'field__hint';
    hint.textContent = hintText;
    select.setAttribute('aria-describedby', hint.id);
    wrap.append(hint);
  }
  return wrap;
}

/**
 * A short choice shown whole as one row of segments: native radios in a
 * labelled radiogroup (arrow keys move and choose, as for any radio
 * group), each drawn as a cell around its words. The id names the group;
 * each radio is `${id}-${value}`.
 */
function segmentedChoice<T extends string>(
  id: string,
  labelText: string,
  options: SelectOption<T>[],
  selected: T,
  onChange: (value: T) => void,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'field';

  const label = document.createElement('span');
  label.id = `${id}-label`;
  label.className = 'field__label';
  label.textContent = labelText;

  const group = document.createElement('div');
  group.id = id;
  group.className = 'segmented';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-labelledby', label.id);
  for (const option of options) {
    const cell = document.createElement('label');
    cell.className = 'segmented__option';
    const input = document.createElement('input');
    input.type = 'radio';
    input.className = 'segmented__input';
    input.name = id;
    input.id = `${id}-${option.value}`;
    input.value = option.value;
    input.checked = option.value === selected;
    input.addEventListener('change', () => {
      if (input.checked) onChange(option.value);
    });
    const text = document.createElement('span');
    text.className = 'segmented__text';
    text.dataset.label = option.label;
    text.textContent = option.label;
    cell.append(input, text);
    group.appendChild(cell);
  }

  wrap.append(label, group);
  return wrap;
}

/** The Settings groups, in form order. */
type SettingsGroup = 'copy' | 'appearance' | 'speech' | 'typing' | 'window' | 'interface';

/**
 * Open until the user closes them: the two a visit most often comes for.
 * The rest start closed, so Settings first opens about one panel tall.
 */
const OPEN_BY_DEFAULT: ReadonlySet<SettingsGroup> = new Set(['copy', 'appearance']);

/**
 * A collapsible group of related settings. Its controls form a group named
 * by the summary, as a fieldset's are by its legend, and its open state
 * persists per user.
 */
function group(id: SettingsGroup, title: string, ...children: HTMLElement[]): HTMLDetailsElement {
  const details = document.createElement('details');
  details.className = 'settings__group';
  details.dataset.group = id;
  details.open = getSettings().settingsGroupsOpen[id] ?? OPEN_BY_DEFAULT.has(id);

  const summary = document.createElement('summary');
  summary.id = `set-group-${id}`;
  summary.className = 'disclosure__summary settings__summary';
  summary.textContent = title;

  const fields = document.createElement('div');
  fields.className = 'settings__fields';
  fields.setAttribute('role', 'group');
  fields.setAttribute('aria-labelledby', summary.id);
  fields.append(...children);

  details.append(summary, fields);
  details.addEventListener('toggle', () => {
    const open = getSettings().settingsGroupsOpen;
    if ((open[id] ?? OPEN_BY_DEFAULT.has(id)) === details.open) return;
    void updateSettings({ settingsGroupsOpen: { ...open, [id]: details.open } });
  });
  return details;
}

/**
 * Each unit's drawn width in ems of the unit's own text: "%" is nearly
 * twice as wide as "×", so one width for both would misplace the value.
 */
const UNIT_WIDTHS = { '%': 1.0, '×': 0.7, ms: 1.45 } as const;
/** Gap before the unit: "%" sits tight, as in "100%" everywhere else. */
const UNIT_GAPS: Partial<Record<keyof typeof UNIT_WIDTHS, string>> = { '%': '0px' };
type UnitText = keyof typeof UNIT_WIDTHS;

/**
 * A number box with its unit inside its right edge, so the unit reads as
 * part of the value and every box in the form keeps one right edge. The
 * unit is drawn for the eye; screen readers hear it from the box's
 * description, spelled out where the symbol would be read as letters.
 */
function withUnit(input: HTMLInputElement, unitText: UnitText, spoken: string = unitText): HTMLElement {
  const box = document.createElement('span');
  box.className = 'unit-box';
  box.style.setProperty('--unit-width', String(UNIT_WIDTHS[unitText]));
  const gap = UNIT_GAPS[unitText];
  if (gap !== undefined) box.style.setProperty('--unit-gap', gap);
  const unit = document.createElement('span');
  unit.className = 'unit-box__unit';
  unit.setAttribute('aria-hidden', 'true');
  unit.textContent = unitText;
  const said = document.createElement('span');
  said.className = 'visually-hidden';
  said.id = `${input.id}-unit`;
  said.textContent = spoken;
  const describedBy = input.getAttribute('aria-describedby');
  input.setAttribute('aria-describedby', describedBy ? `${said.id} ${describedBy}` : said.id);
  box.append(input, unit, said);
  return box;
}

/**
 * "Equation size" control: a slider AND a typeable number input (as a
 * percentage), kept in sync – the number input is the required non-drag path
 * (SC 2.5.7). It resizes ONLY the equation text (via --equation-scale), not
 * the rest of the interface, and applies live.
 *
 * Accessibility: a labelled group; the number input has a visible `<label>`
 * and the slider an `aria-label`; both are keyboard-operable and report
 * their value. An out-of-range typed value shows a visible message alongside
 * the danger border – never colour alone.
 */
function createEquationSizeControl(): HTMLElement {
  const MIN = 50;
  const MAX = 300;
  const toPct = (scale: number): number =>
    Math.min(MAX, Math.max(MIN, Math.round(scale * 100)));

  const wrap = document.createElement('div');
  wrap.className = 'eq-size';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-labelledby', 'eq-size-label');

  const label = document.createElement('label');
  label.id = 'eq-size-label';
  label.htmlFor = 'eq-size-number';
  label.className = 'eq-size__label';
  label.textContent = 'Equation size';

  const range = document.createElement('input');
  range.type = 'range';
  range.className = 'eq-size__range';
  range.min = String(MIN);
  range.max = String(MAX);
  range.step = '5';
  range.setAttribute('aria-label', 'Equation size (per cent)');

  const number = document.createElement('input');
  number.type = 'number';
  number.id = 'eq-size-number';
  number.className = 'eq-size__number';
  number.min = String(MIN);
  number.max = String(MAX);
  number.step = '5';
  number.setAttribute('aria-describedby', 'eq-size-error');
  // Named by the visible "Equation size" label via htmlFor – no aria-label,
  // which would override that association with a near-duplicate.


  const error = document.createElement('span');
  error.className = 'field__error';
  error.id = 'eq-size-error';
  error.hidden = true;
  error.textContent = `Enter a size between ${MIN} and ${MAX}%.`;

  const setInvalid = (invalid: boolean): void => {
    error.hidden = !invalid;
    number.classList.toggle('field__control--invalid', invalid);
    number.setAttribute('aria-invalid', String(invalid));
  };

  const render = (pct: number): void => {
    const v = String(pct);
    if (range.value !== v) range.value = v;
    if (number.value !== v) number.value = v;
    // Accent fill of the track up to the thumb (see .eq-size__range in CSS).
    range.style.setProperty('--slider-fill', `${((pct - MIN) / (MAX - MIN)) * 100}%`);
  };

  const apply = (pct: number): void => {
    const clamped = Math.min(MAX, Math.max(MIN, pct));
    const equationScale = clamped / 100;
    render(clamped);
    void updateSettings({ equationScale });
  };

  range.addEventListener('input', () => apply(Number(range.value)));
  // Update on each keystroke for the slider feel, but clamp/normalise on commit.
  number.addEventListener('input', () => {
    const n = Number(number.value);
    if (Number.isFinite(n) && n >= MIN && n <= MAX) {
      setInvalid(false);
      apply(n);
    } else {
      setInvalid(number.value.trim() !== '');
    }
  });
  number.addEventListener('change', () => {
    setInvalid(false);
    apply(Number(number.value) || 100);
  });

  onSettingsChange((settings) => render(toPct(settings.equationScale)));
  render(toPct(getSettings().equationScale));

  wrap.append(label, range, withUnit(number, '%'), error);
  return wrap;
}

/**
 * The Voice select: Automatic, then each voice that runs on this computer.
 * Remote voices are never listed. The browser fills its voice list after
 * the panel opens, so the options are rebuilt when it changes; with no
 * local voice at all there is nothing to choose, so a line saying what to
 * install stands in the select's place.
 */
function buildVoiceField(): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'field';

  const label = document.createElement('label');
  label.htmlFor = 'set-voice';
  label.className = 'field__label';
  label.textContent = 'Voice';

  const select = document.createElement('select');
  select.id = 'set-voice';
  select.className = 'field__control';
  select.addEventListener('change', () => void updateSettings({ speechVoice: select.value }));

  const none = document.createElement('p');
  none.id = 'set-voice-none';
  none.className = 'settings__voice-none';
  none.textContent = 'No voice installed. Add one in your system’s speech settings.';
  none.hidden = true;

  let listLoaded = false;
  let optionsKey = '';
  const render = (): void => {
    const all = currentVoices();
    const offered = offeredVoices(all);
    const auto = automaticVoice(all, browserLanguage());
    const missing = listLoaded && offered.length === 0;
    const options: [string, string][] = [
      ['', auto ? `Automatic (${auto.name})` : 'Automatic'],
      ...offered.map((voice): [string, string] => [voice.voiceURI, voice.name]),
    ];
    // Rebuilding the options while the list is open would close it.
    const key = JSON.stringify(options);
    if (key !== optionsKey) {
      optionsKey = key;
      select.replaceChildren(
        ...options.map(([value, text]) => {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = text;
          return option;
        }),
      );
    }
    // A voice chosen on another computer stays saved; here Automatic reads.
    const chosen = getSettings().speechVoice;
    select.value = offered.some((voice) => voice.voiceURI === chosen) ? chosen : '';

    select.hidden = missing;
    none.hidden = !missing;
  };

  onVoicesChange(render);
  onSettingsChange(render);
  void voicesReady().then(() => {
    listLoaded = true;
    render();
  });
  render();

  wrap.append(label, select, none);
  return wrap;
}

/**
 * "Speaking rate": a slider and a typed number, kept in sync, laid out like
 * Equation size. The number is the non-drag path (SC 2.5.7) and shows the
 * value; an out-of-range number shows a message beside the danger border.
 */
function createSpeakingRateControl(): HTMLElement {
  const MIN = SPEECH_RATE_MIN;
  const MAX = SPEECH_RATE_MAX;
  const round = (value: number): number => Math.round(Math.min(MAX, Math.max(MIN, value)) * 10) / 10;

  const wrap = document.createElement('div');
  wrap.className = 'eq-size';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-labelledby', 'speech-rate-label');

  const label = document.createElement('label');
  label.id = 'speech-rate-label';
  label.htmlFor = 'speech-rate-number';
  label.className = 'eq-size__label';
  label.textContent = 'Speaking rate';

  const range = document.createElement('input');
  range.type = 'range';
  range.id = 'speech-rate-range';
  range.className = 'eq-size__range';
  range.min = String(MIN);
  range.max = String(MAX);
  range.step = '0.1';
  range.setAttribute('aria-label', 'Speaking rate (times normal speed)');

  const number = document.createElement('input');
  number.type = 'number';
  number.id = 'speech-rate-number';
  number.className = 'eq-size__number';
  number.min = String(MIN);
  number.max = String(MAX);
  number.step = '0.1';
  number.setAttribute('aria-describedby', 'speech-rate-error');


  const error = document.createElement('span');
  error.className = 'field__error';
  error.id = 'speech-rate-error';
  error.hidden = true;
  error.textContent = `Enter a rate between ${MIN} and ${MAX}.`;

  const setInvalid = (invalid: boolean): void => {
    error.hidden = !invalid;
    number.classList.toggle('field__control--invalid', invalid);
    number.setAttribute('aria-invalid', String(invalid));
  };

  const render = (rate: number): void => {
    const v = String(rate);
    if (Number(range.value) !== rate) range.value = v;
    // One decimal always, so normal speed reads 1.0 and the box does not
    // change width as the rate moves.
    if (Number(number.value) !== rate || number.value === '') number.value = rate.toFixed(1);
    range.style.setProperty('--slider-fill', `${((rate - MIN) / (MAX - MIN)) * 100}%`);
  };

  const apply = (value: number): void => {
    const speechRate = round(value);
    render(speechRate);
    void updateSettings({ speechRate });
  };

  range.addEventListener('input', () => apply(Number(range.value)));
  number.addEventListener('input', () => {
    const n = Number(number.value);
    if (number.value.trim() !== '' && Number.isFinite(n) && n >= MIN && n <= MAX) {
      setInvalid(false);
      apply(n);
    } else {
      setInvalid(number.value.trim() !== '');
    }
  });
  number.addEventListener('change', () => {
    setInvalid(false);
    apply(Number(number.value) || 1);
  });

  onSettingsChange((settings) => render(settings.speechRate));
  render(getSettings().speechRate);

  wrap.append(label, range, withUnit(number, '×'), error);
  return wrap;
}

/**
 * One checkbox per piece of interface, built from the part table – there is
 * no list of pieces here to fall out of step with the panel.
 *
 * The checkbox is the plain control-then-label-then-hint row the rest of the
 * form uses, and it says nothing when it changes: the announcement belongs to
 * the panel the piece left (see installPartAnnouncements), which speaks once
 * however the change arrived.
 */
function buildPartField(spec: InterfacePartSpec, shown: boolean): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'field field--checkbox';

  const id = `set-part-${spec.part}`;
  const hintId = `${id}-hint`;

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = id;
  input.className = 'field__checkbox';
  input.checked = shown;
  input.addEventListener('change', () => {
    void setPart(spec.part, input.checked);
  });

  const labelWrap = document.createElement('div');
  const label = document.createElement('label');
  label.htmlFor = id;
  label.className = 'field__label field__label--checkbox';
  label.textContent = spec.label;

  labelWrap.append(label);
  if (spec.hint) {
    const hint = document.createElement('span');
    hint.id = hintId;
    hint.className = 'field__hint';
    hint.textContent = spec.hint;
    input.setAttribute('aria-describedby', hintId);
    labelWrap.append(hint);
  }

  const row = document.createElement('div');
  row.className = 'field__row';
  row.append(input, labelWrap);
  wrap.append(row);
  return wrap;
}

/**
 * The Interface group: what the panel shows around the equation field. The
 * field is not in it – it is the one thing that is always there – so the
 * group can be emptied completely and the editor still works, by keyboard as
 * much as by pointer.
 *
 * "Show everything" is the way back from that state in one action, and is
 * inert while nothing is hidden rather than absent, so the group reads the
 * same whichever state it is in. It is marked `aria-disabled` rather than
 * `disabled`: a disabled button drops the focus it holds to `<body>`, where
 * Escape no longer closes Settings.
 */
function buildInterfaceGroup(settings: Settings): HTMLElement {
  const restore = document.createElement('button');
  restore.type = 'button';
  restore.id = 'set-parts-restore';
  restore.className = 'btn btn--secondary';
  restore.textContent = 'Show everything';
  setInert(restore, hiddenParts(settings).length === 0);
  restore.addEventListener('click', () => {
    if (restore.getAttribute('aria-disabled') === 'true') return;
    void showEveryPart();
  });

  const actions = document.createElement('div');
  actions.className = 'field';
  actions.appendChild(restore);

  return group(
    'interface',
    'Interface',
    ...INTERFACE_PARTS.map((spec) => buildPartField(spec, settings.parts[spec.part])),
    actions,
  );
}

/**
 * The Window group: move the editor to a surface that can be resized (the
 * docked panel cannot be widened), and choose which surface the toolbar icon
 * opens.
 */
function buildWindowGroup(settings: Settings): HTMLElement {
  const openButton = (id: string, text: string, said: string, run: () => void): HTMLElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = id;
    button.className = 'btn btn--secondary';
    button.textContent = text;
    button.addEventListener('click', () => {
      announce(said);
      run();
    });
    return button;
  };
  const actions = document.createElement('div');
  actions.className = 'field field--buttons';
  actions.append(
    openButton('set-open-window', 'Open in window', 'Opening the editor in a new window', openInWindow),
    openButton('set-open-tab', 'Open in tab', 'Opening the editor in a new tab', openInTab),
  );

  const surfaceNames: Record<Surface, string> = {
    panel: 'the side panel',
    window: 'a new window',
    tab: 'a new tab',
  };
  const surface = labelledSelect<Surface>(
    'set-surface',
    'Toolbar icon opens',
    [
      { label: 'Side panel', value: 'panel' },
      { label: 'New window', value: 'window' },
      { label: 'New tab', value: 'tab' },
    ],
    settings.defaultSurface,
    (defaultSurface) => {
      void updateSettings({ defaultSurface });
      announce(`The toolbar icon will open ${surfaceNames[defaultSurface]}`);
    },
  );

  return group('window', 'Window', actions, surface);
}

/**
 * The Copy group: which format the main Copy button and its shortcut use,
 * as segments because there are two options and both should be on screen,
 * then how copied LaTeX is tidied and wrapped.
 */
function buildCopyGroup(settings: Settings): HTMLElement {
  const wrap = segmentedChoice<Settings['copyFormat']>(
    'set-copy-format',
    'Main copy format',
    [
      { label: 'LaTeX', value: 'latex' },
      { label: 'MathML', value: 'mathml' },
    ],
    settings.copyFormat,
    (copyFormat) => void updateSettings({ copyFormat }),
  );
  const latexWrap = labelledSelect<LatexWrap>(
    'set-latex-wrap',
    'Wrap copied LaTeX in',
    [
      { label: 'None', value: 'none' },
      { label: '$ … $', value: 'dollar' },
      { label: '\\( … \\)', value: 'paren' },
      { label: '$$ … $$', value: 'double-dollar' },
      { label: '\\[ … \\]', value: 'bracket' },
    ],
    settings.latexWrap,
    (value) => void updateSettings({ latexWrap: value }),
  );
  return group('copy', 'Copy', wrap, buildTidyBracketsField(settings.tidyBrackets), latexWrap);
}

/** Render the settings form (the body of the Settings mode). */
export function createSettingsView(): HTMLElement {
  const settings = getSettings();

  const form = document.createElement('div');
  form.className = 'settings__form';

  form.appendChild(buildCopyGroup(settings));

  // --- Appearance ---
  const currentScale =
    FONT_SCALES.find((s) => s.value === settings.fontScale)?.value ?? 1;
  form.appendChild(
    group(
      'appearance',
      'Appearance',
      segmentedChoice<Theme>(
        'set-theme',
        'Theme',
        [
          { label: 'System', value: 'system' },
          { label: 'Light', value: 'light' },
          { label: 'Dark', value: 'dark' },
          { label: 'High contrast', value: 'high-contrast' },
        ],
        settings.theme,
        (theme) => void updateSettings({ theme }),
      ),
      segmentedChoice<string>(
        'set-fontsize',
        'Text size',
        FONT_SCALES.map((s) => ({ label: s.label, value: String(s.value) })),
        String(currentScale),
        (value) => void updateSettings({ fontScale: Number(value) }),
      ),
      createEquationSizeControl(),
    ),
  );

  // --- Speech ---
  form.appendChild(
    group(
      'speech',
      'Speech',
      labelledSelect<SpeechRuleSet>(
        'set-ruleset',
        'Speech style',
        [
          { label: 'ClearSpeak', value: 'clearspeak' },
          { label: 'MathSpeak', value: 'mathspeak' },
        ],
        settings.speechRuleSet,
        (speechRuleSet) => void updateSettings({ speechRuleSet }),
      ),
      labelledSelect<SpeechVerbosity>(
        'set-verbosity',
        'Speech verbosity',
        [
          { label: 'Terse', value: 'terse' },
          { label: 'Medium', value: 'medium' },
          { label: 'Verbose', value: 'verbose' },
        ],
        settings.speechVerbosity,
        (speechVerbosity) => void updateSettings({ speechVerbosity }),
      ),
      buildVoiceField(),
      createSpeakingRateControl(),
    ),
  );

  // --- Typing ---
  form.appendChild(
    group(
      'typing',
      'Typing',
      buildSlashFractionField(settings.slashFraction),
      buildAutoFitField(settings.autoFit),
      buildCommandDelayField(settings.commandDelay),
    ),
  );

  form.appendChild(buildWindowGroup(settings));
  // Last, because most users never need it: which pieces the panel shows.
  form.appendChild(buildInterfaceGroup(settings));

  // Keep the form's controls in sync if settings change elsewhere (e.g. a
  // second editor window, arriving via chrome.storage.onChanged).
  onSettingsChange((next) => syncControls(form, next));

  return form;
}

/** A labelled number input for the `\`-command auto-accept / auto-box delay. */
function buildCommandDelayField(value: number): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'field';

  const label = document.createElement('label');
  label.htmlFor = 'set-command-delay';
  label.className = 'field__label';
  label.textContent = 'Autocomplete delay';

  const input = document.createElement('input');
  input.type = 'number';
  input.id = 'set-command-delay';
  input.className = 'field__control field__control--number';
  input.min = '0';
  input.max = '1000';
  input.step = '50';
  input.value = String(value);
  input.addEventListener('change', () => {
    const next = Math.max(0, Math.min(1000, Number(input.value) || 0));
    input.value = String(next);
    void updateSettings({ commandDelay: next });
  });

  wrap.append(label, withUnit(input, 'ms', 'milliseconds'));
  return wrap;
}

/**
 * A labelled checkbox for whether typing `/` builds a fraction. Styled as a
 * control-then-label row (the conventional native checkbox layout), so it
 * sits consistently with the rest of the form. It is a real
 * `<input type="checkbox">` – no div standing in for a control – so it keeps
 * native keyboard operation, `:checked` state, and forced-colors support for
 * free.
 */
function buildSlashFractionField(value: boolean): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'field field--checkbox';

  const row = document.createElement('div');
  row.className = 'field__row';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = 'set-slash-fraction';
  input.className = 'field__checkbox';
  input.checked = value;
  input.addEventListener('change', () => {
    void updateSettings({ slashFraction: input.checked });
  });

  // Label follows the checkbox (the common native-control convention); it is
  // still the whole clickable target via `htmlFor`.
  const labelWrap = document.createElement('div');
  const label = document.createElement('label');
  label.htmlFor = 'set-slash-fraction';
  label.className = 'field__label field__label--checkbox';
  label.textContent = 'Slash makes a fraction';

  labelWrap.append(label);
  row.append(input, labelWrap);
  wrap.append(row);
  return wrap;
}

/**
 * A labelled checkbox for the "autoFit" setting: shrink (never enlarge) a
 * large equation so it fits the field's width, e.g. a big matrix that would
 * otherwise overflow. Same accessible control-then-label-then-hint pattern as
 * {@link buildSlashFractionField} – a real checkbox, sized to the 24px target.
 */
function buildAutoFitField(value: boolean): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'field field--checkbox';

  const row = document.createElement('div');
  row.className = 'field__row';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = 'set-auto-fit';
  input.className = 'field__checkbox';
  input.checked = value;
  input.addEventListener('change', () => {
    void updateSettings({ autoFit: input.checked });
  });

  const labelWrap = document.createElement('div');
  const label = document.createElement('label');
  label.htmlFor = 'set-auto-fit';
  label.className = 'field__label field__label--checkbox';
  label.textContent = 'Shrink large equations to fit';

  labelWrap.append(label);
  row.append(input, labelWrap);
  wrap.append(row);
  return wrap;
}

/**
 * A labelled checkbox for the "tidyBrackets" setting: strip `\left`/`\right`
 * from copied LaTeX where a plain bracket serves equally well (latex-clean.ts).
 * Same pattern as {@link buildAutoFitField}.
 */
function buildTidyBracketsField(value: boolean): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'field field--checkbox';

  const row = document.createElement('div');
  row.className = 'field__row';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = 'set-tidy-brackets';
  input.className = 'field__checkbox';
  input.checked = value;
  input.setAttribute('aria-describedby', 'set-tidy-brackets-hint');
  input.addEventListener('change', () => {
    void updateSettings({ tidyBrackets: input.checked });
  });

  const labelWrap = document.createElement('div');
  const label = document.createElement('label');
  label.htmlFor = 'set-tidy-brackets';
  label.className = 'field__label field__label--checkbox';
  label.textContent = 'Tidy brackets in copied LaTeX';

  const hint = document.createElement('span');
  hint.id = 'set-tidy-brackets-hint';
  hint.className = 'field__hint';
  hint.textContent = 'Writes ( ) instead of \\left( \\right) where it can';

  labelWrap.append(label, hint);
  row.append(input, labelWrap);
  wrap.append(row);
  return wrap;
}

/** Reflect the latest settings onto the view's controls. */
function syncControls(root: HTMLElement, settings: Settings): void {
  const set = (id: string, value: string): void => {
    const el = root.querySelector<HTMLSelectElement | HTMLInputElement>(`#${id}`);
    if (!el) return;
    // A <select> can't show a value outside its options (e.g. a font scale
    // restored from storage that this build no longer offers) – leave it
    // rather than blanking it.
    if (el instanceof HTMLSelectElement) {
      const known = Array.from(el.options).some((o) => o.value === value);
      if (!known) return;
    }
    if (el.value !== value) el.value = value;
  };
  // Radio groups: a value with no radio (a font scale this build no longer
  // offers) leaves the group as it is.
  const choose = (name: string, value: string): void => {
    const radios = Array.from(root.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`));
    const match = radios.find((radio) => radio.value === value);
    if (match && !match.checked) match.checked = true;
  };
  choose('set-theme', settings.theme);
  choose('set-fontsize', String(settings.fontScale));
  set('set-surface', settings.defaultSurface);
  set('set-command-delay', String(settings.commandDelay));
  set('set-ruleset', settings.speechRuleSet);
  set('set-verbosity', settings.speechVerbosity);
  set('set-latex-wrap', settings.latexWrap);

  for (const radio of root.querySelectorAll<HTMLInputElement>('input[name="set-copy-format"]')) {
    radio.checked = radio.value === settings.copyFormat;
  }

  // Sync checkbox controls (which use `.checked`, not `.value`)
  const slash = root.querySelector<HTMLInputElement>('#set-slash-fraction');
  if (slash && slash.checked !== settings.slashFraction) slash.checked = settings.slashFraction;
  const autoFit = root.querySelector<HTMLInputElement>('#set-auto-fit');
  if (autoFit && autoFit.checked !== settings.autoFit) autoFit.checked = settings.autoFit;
  const tidy = root.querySelector<HTMLInputElement>('#set-tidy-brackets');
  if (tidy && tidy.checked !== settings.tidyBrackets) tidy.checked = settings.tidyBrackets;

  // The interface checkboxes, and the button that undoes all of them at once.
  for (const spec of INTERFACE_PARTS) {
    const box = root.querySelector<HTMLInputElement>(`#set-part-${spec.part}`);
    const shown = settings.parts[spec.part];
    if (box && box.checked !== shown) box.checked = shown;
  }
  const restore = root.querySelector<HTMLButtonElement>('#set-parts-restore');
  if (restore) setInert(restore, hiddenParts(settings).length === 0);
}

/** Mark a button inert or live without taking it out of the focus order. */
function setInert(button: HTMLButtonElement, inert: boolean): void {
  button.setAttribute('aria-disabled', String(inert));
}
