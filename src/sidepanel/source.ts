/**
 * Source / preview view.
 *
 * A secondary, collapsible surface: the main editing happens in the WYSIWYG
 * field. This box shows the equation in the chosen **display** format (separate
 * from the copy format) and, where the format round-trips reliably, lets the
 * user edit it:
 *
 * - **LaTeX** – editable (MathLive's native format).
 * - **MathML, AsciiMath, Typst** – read-only previews from MathLive.
 * - **Spoken text** – the words Read aloud says, in the chosen speech style,
 *   ready to paste as alt text.
 * - **Nemeth braille** – Unicode braille cells from Speech Rule Engine.
 *
 * Only LaTeX is editable: MathML has no reliable import path, and the
 * others are generated from the field. A Copy button beside "Show as"
 * copies whatever the box shows; Copy as image beside it copies the
 * equation as a picture.
 *
 * Accessibility: a native `<details>` disclosure, a native `<select>` for the
 * display format, and a `<textarea>` with a descriptive accessible name.
 */
import type { EditorController } from './editor';
import type { DisplayFormat } from '../types';
import { getSettings, updateSettings, onSettingsChange } from './settings';
import { copyAndReport, createFormatSelect } from './output';
import { bindPart } from './part-visibility';
import { createImageCopyControl } from './equation-image';
import { brailleText, onSpeechStyleChange, spokenText } from './speech';
import { whenQuiet } from './when-quiet';
import { brailleBreaks, prettyMathml, tidyTypst } from './source-display';

interface DisplayMeta {
  /** The option's name in "Show as". */
  readonly name: string;
  /** The name mid-sentence, as in "Copied as spoken text". */
  readonly inSentence: string;
  /** The text box's accessible name. */
  readonly boxName: string;
}

/** Formats offered for *display* in the source box, in menu order. */
const DISPLAY: Readonly<Record<DisplayFormat, DisplayMeta>> = {
  latex: { name: 'LaTeX', inSentence: 'LaTeX', boxName: 'LaTeX source' },
  mathml: { name: 'MathML', inSentence: 'MathML', boxName: 'MathML source' },
  asciimath: { name: 'AsciiMath', inSentence: 'AsciiMath', boxName: 'AsciiMath source' },
  typst: { name: 'Typst', inSentence: 'Typst', boxName: 'Typst source' },
  speech: { name: 'Spoken text', inSentence: 'spoken text', boxName: 'Spoken text' },
  braille: { name: 'Nemeth braille', inSentence: 'Nemeth braille', boxName: 'Nemeth braille' },
};

const DISPLAY_FORMATS = Object.keys(DISPLAY) as DisplayFormat[];

/** Formats made by the speech engine, which loads on first use. */
const fromSpeechEngine = (format: DisplayFormat): boolean =>
  format === 'speech' || format === 'braille';

/**
 * The equation in a display format. The text formats are ready at once; the
 * speech engine's answer a promise. Nemeth braille is '' when the engine
 * cannot make it.
 */
function serialise(editor: EditorController, format: DisplayFormat): string | Promise<string> {
  switch (format) {
    case 'latex':
      return editor.getLatex();
    case 'mathml':
    case 'asciimath':
    case 'typst':
      return editor.getValue(format);
    case 'speech':
      if (editor.isEmpty()) return '';
      return spokenText(editor.getValue('mathml'), () => editor.getSpokenText());
    case 'braille':
      if (editor.isEmpty()) return '';
      return brailleText(editor.getValue('mathml')).catch((error: unknown) => {
        console.error('Nemeth braille failed:', error);
        return '';
      });
    default: {
      const _never: never = format;
      throw new Error(`Unsupported format: ${String(_never)}`);
    }
  }
}

export function createSourceView(editor: EditorController): HTMLElement {
  const details = document.createElement('details');
  details.className = 'source';
  // Closed by default – most copies never touch the source, and raw LaTeX is
  // noise to users who don't read it. The open state persists per user, so
  // LaTeX-fluent users pay the cost once.
  details.open = getSettings().sourceOpen;
  // Once the user opens or closes the box here, that wins over a stored
  // value read or synced later. Set on the summary's click, which comes
  // before the box toggles, since the toggle event itself fires later.
  let userToggled = false;
  details.addEventListener('toggle', () => {
    if (details.open !== getSettings().sourceOpen) {
      void updateSettings({ sourceOpen: details.open });
    }
  });

  // The whole disclosure is a piece of interface the user can switch off; the
  // hairline above it goes with it (see boot in main.ts).
  bindPart('source', details);

  // One name whichever format is shown, so it matches the Interface checkbox
  // that switches it off; "Show as" inside says which format that is.
  const summary = document.createElement('summary');
  summary.className = 'disclosure__summary';
  summary.textContent = 'Equation source';
  summary.addEventListener('click', () => {
    userToggled = true;
  });
  details.appendChild(summary);

  const body = document.createElement('div');
  body.className = 'source__body';

  const bar = document.createElement('div');
  bar.className = 'source__bar';

  // "Show as" – the display format, independent of the copy format (merging
  // them would make the export format silently follow whatever is displayed:
  // a classic mode error).
  bar.appendChild(
    createFormatSelect<DisplayFormat>({
      id: 'display-format',
      label: 'Show as',
      formats: DISPLAY_FORMATS,
      name: (format) => DISPLAY[format].name,
      get: () => getSettings().displayFormat,
      set: (displayFormat) => {
        // Chosen by the user, so the speech engine may load now.
        engineAllowed = true;
        void updateSettings({ displayFormat });
      },
    }),
  );

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.id = 'source-copy';
  copyBtn.className = 'btn btn--secondary btn--slim';
  copyBtn.textContent = 'Copy';
  // One row of controls: the format, Copy for the text it shows, and Copy
  // as image, which copies the equation itself whatever the box shows.
  bar.append(copyBtn, createImageCopyControl(editor));
  body.appendChild(bar);

  const textarea = document.createElement('textarea');
  textarea.id = 'source-input';
  textarea.className = 'source__input';
  textarea.rows = 2;
  textarea.spellcheck = false;
  textarea.autocapitalize = 'off';
  textarea.setAttribute('autocomplete', 'off');
  textarea.setAttribute('autocorrect', 'off');
  body.appendChild(textarea);

  const readOnlyHint = document.createElement('span');
  readOnlyHint.id = 'source-input-hint';
  readOnlyHint.className = 'field__hint';
  readOnlyHint.textContent = 'Read only. To edit, show as LaTeX.';
  body.appendChild(readOnlyHint);

  // Suspend structure auto-boxing while the user edits raw LaTeX here, so a
  // half-typed `\frac` is not rewritten out from under them (the textarea and
  // field would desync until blur).
  textarea.addEventListener('focus', () => editor.setAutoBoxEnabled(false));
  textarea.addEventListener('blur', () => editor.setAutoBoxEnabled(true));
  // A selection copied from the braille box leaves its line-break marks behind.
  textarea.addEventListener('copy', (event) => {
    const selected = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
    if (!selected.includes('\u200b') || !event.clipboardData) return;
    event.clipboardData.setData('text/plain', selected.replaceAll('\u200b', ''));
    event.preventDefault();
  });

  details.appendChild(body);

  let format: DisplayFormat = getSettings().displayFormat;
  // The speech engine is one long task to load. A panel that opens on
  // spoken text or braille waits for a pause in typing before loading it;
  // choosing either format in Show as loads it straight away.
  let engineAllowed = false;
  /**
   * The text Copy takes for a read-only format: the serialiser's own, which
   * the box may lay out differently for reading (MathML on many lines).
   */
  let copyText = '';
  /** Counts renders, so a slow answer never overwrites a newer one. */
  let generation = 0;
  /** Settles once the box shows the equation in the current format. */
  let rendered: Promise<void> = Promise.resolve();
  /** The render waiting for a pause in typing, if any. */
  let quietRender: Promise<void> | null = null;

  /** Bring the text up to date, unless the user is typing LaTeX into it. */
  const render = (): void => {
    if (format === 'latex' && document.activeElement === textarea) return;
    const ticket = ++generation;
    const show = (text: string): void => {
      if (ticket !== generation) return;
      if (format === 'latex' && document.activeElement === textarea) return;
      copyText = format === 'typst' ? tidyTypst(text) : text;
      const shown =
        format === 'mathml' ? prettyMathml(text) : format === 'braille' ? brailleBreaks(text) : copyText;
      if (textarea.value !== shown) textarea.value = shown;
    };
    if (fromSpeechEngine(format) && !engineAllowed) {
      if (!quietRender) {
        quietRender = new Promise((resolve) => {
          whenQuiet([
            () => {
              engineAllowed = true;
              quietRender = null;
              render();
              resolve(rendered);
            },
          ]);
        });
      }
      rendered = quietRender;
      return;
    }
    const text = serialise(editor, format);
    if (typeof text === 'string') {
      show(text);
      rendered = Promise.resolve();
    } else {
      rendered = text.then(show);
    }
  };

  const applyFormat = (): void => {
    const editable = format === 'latex';
    const meta = DISPLAY[format];
    textarea.readOnly = !editable;
    textarea.classList.toggle('source__input--readonly', !editable);
    textarea.classList.toggle('source__input--prose', format === 'speech');
    textarea.classList.toggle('source__input--braille', format === 'braille');
    textarea.classList.toggle('source__input--markup', format === 'mathml');
    textarea.setAttribute('aria-label', meta.boxName);
    copyBtn.setAttribute('aria-label', `Copy as ${meta.name}`);
    readOnlyHint.hidden = editable;
    if (editable) textarea.removeAttribute('aria-describedby');
    else textarea.setAttribute('aria-describedby', readOnlyHint.id);
    // A format change never shows the old format's text under the new name.
    if (document.activeElement !== textarea) {
      textarea.value = '';
      copyText = '';
    }
    render();
  };

  // A closed box is not kept in step on every keystroke: serialising the
  // whole equation per key is wasted while nobody can see it. It is brought
  // up to date as it opens.
  const mirror = (): void => {
    if (details.open) render();
  };
  editor.onChange(mirror);
  details.addEventListener('toggle', mirror);
  // Spoken text follows the speech style, and the engine taking over from
  // MathLive's own rules.
  onSpeechStyleChange(() => {
    if (format === 'speech') mirror();
  });

  textarea.addEventListener('input', () => {
    if (!textarea.readOnly) editor.setLatex(textarea.value);
  });

  copyBtn.addEventListener('click', () => {
    const shown = format;
    void copyAndReport(
      editor,
      DISPLAY[shown].inSentence,
      async () => {
        // A closed box or a pending answer is brought up to date first.
        if (!details.open || fromSpeechEngine(shown)) {
          engineAllowed = true;
          render();
        }
        await rendered;
        return { plain: shown === 'latex' ? textarea.value : copyText };
      },
      copyBtn,
    );
  });

  onSettingsChange((settings) => {
    // The stored open state can arrive after the box is built; the box
    // follows it until the user toggles it here, and opening it brings the
    // text up to date (see mirror).
    if (!userToggled && details.open !== settings.sourceOpen) details.open = settings.sourceOpen;
    if (settings.displayFormat === format) return;
    format = settings.displayFormat;
    applyFormat();
  });

  applyFormat();
  return details;
}
