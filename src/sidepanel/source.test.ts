// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// The speech engine is covered with the real SRE in braille.test.ts; here it
// answers at once so the view's own behaviour is what is under test.
vi.mock('./speech', () => ({
  spokenText: (mathml: string) => Promise.resolve(`spoken ${mathml}`),
  brailleText: (mathml: string) =>
    mathml.includes('fail') ? Promise.reject(new Error('no braille')) : Promise.resolve('⠭⠘⠆'),
  onSpeechStyleChange: () => () => undefined,
}));

import { createSourceView } from './source';
import { createCopyStatus } from './output';
import { updateSettings, DEFAULT_SETTINGS } from './settings';
import type { EditorController } from './editor';

function fakeEditor(initial = '') {
  let latex = initial;
  const listeners = new Set<() => void>();
  const controller: EditorController = {
    element: {} as never,
    getValue: (format) =>
      format === 'mathml' ? `<math>${latex}</math>` : format === 'latex' ? latex : `${format}(${latex})`,
    getLatex: () => latex,
    getSpokenText: () => '',
    setLatex: (value: string) => {
      latex = value;
      for (const l of listeners) l();
    },
    insert: () => {},
    insertEntry: () => false,
    isEmpty: () => latex.trim() === '',
    focus: () => {},
    onChange: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    setAutoBoxEnabled: () => {},
  };
  return {
    controller,
    setFromField: (value: string) => {
      latex = value;
      for (const l of listeners) l();
    },
  };
}

const setDisplay = (format: string) =>
  updateSettings({ displayFormat: format as never });

describe('format-aware source view', () => {
  let textarea: HTMLTextAreaElement;
  let api: ReturnType<typeof fakeEditor>;

  beforeEach(async () => {
    document.body.innerHTML = '';
    await updateSettings({ displayFormat: DEFAULT_SETTINGS.displayFormat, sourceOpen: DEFAULT_SETTINGS.sourceOpen });
    api = fakeEditor('x^2');
    const view = createSourceView(api.controller);
    document.body.appendChild(view);
    textarea = view.querySelector('textarea')!;
  });

  it('is a collapsible disclosure with a "Show as" select', () => {
    expect(document.querySelector('details.source')).toBeTruthy();
    expect(document.querySelector('#display-format')).toBeTruthy();
  });

  it('defaults to editable LaTeX and shows the current LaTeX', () => {
    expect(textarea.readOnly).toBe(false);
    expect(textarea.value).toBe('x^2');
  });

  it('becomes read-only MathML when display switches to MathML', async () => {
    await setDisplay('mathml');
    expect(textarea.readOnly).toBe(true);
    expect(textarea.value).toBe('<math>x^2</math>');
    expect(textarea.getAttribute('aria-label')).toBe('MathML source');
    const hint = document.getElementById(textarea.getAttribute('aria-describedby')!)!;
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toBe('Read only. To edit, show as LaTeX.');
    await setDisplay('latex');
    expect(textarea.hasAttribute('aria-describedby')).toBe(false);
    expect(hint.hidden).toBe(true);
  });

  it('applies LaTeX edits back to the field', () => {
    textarea.value = '\\frac{1}{2}';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    expect(api.controller.getLatex()).toBe('\\frac{1}{2}');
  });

  it('reflects field changes back into the source when not focused', () => {
    const details = document.querySelector<HTMLDetailsElement>('details.source')!;
    details.open = true;
    api.setFromField('a+b');
    expect(textarea.value).toBe('a+b');
  });

  it('brings a closed source up to date as it opens', () => {
    const details = document.querySelector<HTMLDetailsElement>('details.source')!;
    details.open = false;
    api.setFromField('a+b');
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    expect(textarea.value).toBe('a+b');
  });

  it('opens and closes with the stored setting when it arrives after the box is built', async () => {
    const details = document.querySelector<HTMLDetailsElement>('details.source')!;
    expect(details.open).toBe(false);
    await updateSettings({ sourceOpen: true });
    expect(details.open).toBe(true);
    await updateSettings({ sourceOpen: false });
    expect(details.open).toBe(false);
  });

  it('does not clobber the source while the user is typing in it', () => {
    textarea.focus();
    textarea.value = '\\sqrt{';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    api.setFromField('something else');
    expect(textarea.value).toBe('\\sqrt{');
  });

  it('disables auto-boxing while the textarea has focus', () => {
    const autoBoxCalls: boolean[] = [];
    const mockEditor: EditorController = {
      element: {} as never,
      getValue: () => 'x^2',
      getLatex: () => 'x^2',
      getSpokenText: () => '',
      setLatex: () => {},
      insert: () => {},
      insertEntry: () => false,
      isEmpty: () => false,
      focus: () => {},
      onChange: () => () => {},
      setAutoBoxEnabled: (enabled: boolean) => autoBoxCalls.push(enabled),
    };

    document.body.innerHTML = '';
    const view = createSourceView(mockEditor);
    document.body.appendChild(view);
    const ta = view.querySelector('textarea')!;

    ta.dispatchEvent(new Event('focus', { bubbles: true }));
    ta.dispatchEvent(new Event('blur', { bubbles: true }));

    expect(autoBoxCalls).toEqual([false, true]);
  });
});

describe('more Show as formats and the source Copy button', () => {
  let textarea: HTMLTextAreaElement;
  let view: HTMLElement;
  let api: ReturnType<typeof fakeEditor>;
  let copied: string[];

  beforeEach(async () => {
    document.body.innerHTML = '';
    await updateSettings({ displayFormat: DEFAULT_SETTINGS.displayFormat, sourceOpen: true });
    api = fakeEditor('x^2');
    view = createSourceView(api.controller);
    document.body.append(view, createCopyStatus(api.controller));
    textarea = view.querySelector('textarea')!;
    copied = [];
    vi.stubGlobal('ClipboardItem', undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn((text: string) => {
          copied.push(text);
          return Promise.resolve();
        }),
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Pick a format the way a user does, in the Show as select. */
  const choose = (format: string): void => {
    const select = view.querySelector<HTMLSelectElement>('#display-format')!;
    select.value = format;
    select.dispatchEvent(new Event('change'));
  };
  const status = (): string => document.querySelector('.actions-bar__status')!.textContent ?? '';

  it('offers six formats, LaTeX first', () => {
    const names = Array.from(view.querySelectorAll('#display-format option')).map((o) => o.textContent);
    expect(names).toEqual(['LaTeX', 'MathML', 'AsciiMath', 'Typst', 'Spoken text', 'Nemeth braille']);
  });

  it.each([
    ['asciimath', 'asciimath(x^2)', 'AsciiMath source'],
    ['typst', 'typst(x^2)', 'Typst source'],
  ])('shows %s read-only with the edit hint', async (format, text, name) => {
    choose(format);
    await vi.waitFor(() => expect(textarea.value).toBe(text));
    expect(textarea.readOnly).toBe(true);
    expect(textarea.getAttribute('aria-label')).toBe(name);
    expect(document.getElementById(textarea.getAttribute('aria-describedby')!)!.hidden).toBe(false);
  });

  it('shows the spoken text, and follows the field', async () => {
    choose('speech');
    await vi.waitFor(() => expect(textarea.value).toBe('spoken <math>x^2</math>'));
    expect(textarea.readOnly).toBe(true);
    expect(textarea.getAttribute('aria-label')).toBe('Spoken text');
    api.setFromField('y');
    await vi.waitFor(() => expect(textarea.value).toBe('spoken <math>y</math>'));
  });

  it('shows Nemeth braille in the braille face, and nothing when it fails', async () => {
    choose('braille');
    await vi.waitFor(() => expect(textarea.value).toBe('⠭⠘⠆'));
    expect(textarea.classList.contains('source__input--braille')).toBe(true);
    api.setFromField('fail');
    await vi.waitFor(() => expect(textarea.value).toBe(''));
    choose('latex');
    expect(textarea.classList.contains('source__input--braille')).toBe(false);
  });

  it('never shows one format under another name while the next is on its way', () => {
    choose('braille');
    expect(textarea.value).toBe('');
  });

  it('copies what is shown and says so, shown and spoken', async () => {
    const copy = view.querySelector<HTMLButtonElement>('#source-copy')!;
    expect(copy.textContent).toBe('Copy');
    choose('asciimath');
    expect(copy.getAttribute('aria-label')).toBe('Copy as AsciiMath');
    copy.click();
    await vi.waitFor(() => expect(status()).toBe('Copied as AsciiMath. Paste into your document.'));
    expect(copied).toEqual(['asciimath(x^2)']);
    expect(document.activeElement).toBe(copy);
  });

  it('copies the spoken text and the braille', async () => {
    const copy = view.querySelector<HTMLButtonElement>('#source-copy')!;
    choose('speech');
    copy.click();
    await vi.waitFor(() => expect(status()).toBe('Copied as spoken text. Paste into your document.'));
    choose('braille');
    copy.click();
    await vi.waitFor(() => expect(status()).toBe('Copied as Nemeth braille. Paste into your document.'));
    expect(copied).toEqual(['spoken <math>x^2</math>', '⠭⠘⠆']);
  });

  it('copies from a closed box too, up to date', async () => {
    const details = view as HTMLDetailsElement;
    choose('typst');
    details.open = false;
    api.setFromField('z');
    view.querySelector<HTMLButtonElement>('#source-copy')!.click();
    await vi.waitFor(() => expect(copied).toEqual(['typst(z)']));
  });

  it('waits for a pause in typing before loading the speech engine on open', async () => {
    document.body.innerHTML = '';
    await updateSettings({ displayFormat: 'speech' });
    vi.useFakeTimers();
    try {
      const late = createSourceView(api.controller);
      document.body.appendChild(late);
      const box = late.querySelector('textarea')!;
      api.setFromField('a');
      expect(box.value).toBe('');
      await vi.advanceTimersByTimeAsync(4000);
      expect(box.value).toBe('spoken <math>a</math>');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says why nothing was copied', async () => {
    const copy = view.querySelector<HTMLButtonElement>('#source-copy')!;
    api.setFromField('fail');
    choose('braille');
    copy.click();
    await vi.waitFor(() => expect(status()).toBe('Nemeth braille is not available.'));
    api.setFromField('');
    copy.click();
    await vi.waitFor(() => expect(status()).toBe('Nothing to copy. The equation is empty.'));
    expect(copied).toEqual([]);
  });
});
