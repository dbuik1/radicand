import { describe, it, expect, vi } from 'vitest';
import path from 'node:path';
import { convertLatexToMathMl } from 'mathlive';
import { toMathMlDocument } from './editor/index';

/**
 * Nemeth braille from the real speech engine, and the speech that shares it.
 * The engine is one object: braille must never leak into Read aloud or the
 * field's own announcements.
 */
type Changed = (changes: Record<string, { newValue: unknown }>, area: string) => void;
let storageChanged: Changed = () => undefined;
const area = {
  get: () => Promise.resolve({}),
  set: () => Promise.resolve(),
  remove: () => Promise.resolve(),
};
vi.stubGlobal('chrome', {
  runtime: {
    // The engine's locale maps, from the package instead of the extension.
    getURL: (asset: string) =>
      asset === 'sre/mathmaps' ? path.resolve('node_modules/speech-rule-engine/lib/mathmaps') : asset,
  },
  storage: {
    sync: area,
    local: area,
    onChanged: {
      addListener: (listener: Changed) => {
        storageChanged = listener;
      },
    },
  },
});
const { brailleText, shareSpeechRules, spokenText } = await import('./speech');
const { DEFAULT_SETTINGS, loadSettings } = await import('./settings');
await loadSettings();

/** Stands in for MathfieldElement, which reads these before each utterance. */
const host = { textToSpeechRules: 'mathlive', textToSpeechRulesOptions: {} as Record<string, unknown>, textToSpeechMarkup: '', speakHook: (_text: string): void => {} };
shareSpeechRules(host);

const mathml = (latex: string): string => toMathMlDocument(convertLatexToMathMl(latex));
const speak = (latex: string): Promise<string> => spokenText(mathml(latex), () => 'fallback');
const braille = (latex: string): Promise<string> => brailleText(mathml(latex));

interface Sre {
  setupEngine(options: Record<string, unknown>): Promise<string>;
  engineSetup(): Record<string, unknown>;
  toSpeech(mathml: string): string;
}
const engine = (): Sre => (globalThis as unknown as { SRE: Sre }).SRE;

/** What the field does before each announcement: set up, then speak at once. */
const fieldSays = (latex: string): string => {
  void engine().setupEngine(host.textToSpeechRulesOptions);
  return engine().toSpeech(mathml(latex));
};

describe('Nemeth braille', () => {
  it('never leaves the engine in braille while its maps load', async () => {
    await speak('x');
    const seen = new Set<unknown>();
    let done = false;
    const watch = async (): Promise<void> => {
      while (!done) {
        seen.add(engine().engineSetup().modality);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };
    const watching = watch();
    const [cells, words] = await Promise.all([braille('\\frac{a}{b}'), speak('\\frac{a}{b}')]);
    done = true;
    await watching;
    expect(cells).toBe('⠹⠁⠌⠃⠼');
    expect(words).toBe('a over b');
    expect([...seen]).toEqual(['speech']);
  });

  it('writes the quadratic formula in Nemeth', async () => {
    expect(await braille('\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}')).toBe('⠹⠤⠃⠬⠤⠜⠃⠘⠆⠐⠤⠲⠁⠉⠻⠌⠆⠁⠼');
  });

  it('puts speech straight back afterwards', async () => {
    await braille('x^2');
    expect(engine().engineSetup()).toMatchObject({ locale: 'en', modality: 'speech', domain: 'clearspeak' });
    expect(await speak('x^2')).toBe('x squared');
    expect(fieldSays('\\sqrt{x}')).toBe('the square root of x');
  });

  it('keeps the speech style chosen while braille was in use', async () => {
    storageChanged({ settings: { newValue: { ...DEFAULT_SETTINGS, speechRuleSet: 'mathspeak' } } }, 'sync');
    await braille('\\frac{a}{b}');
    expect(await speak('\\frac{a}{b}')).toBe('StartFrac a Over b EndFrac');
    expect(fieldSays('\\sqrt{x}')).toBe('StartRoot x EndRoot');
    storageChanged({ settings: { newValue: { ...DEFAULT_SETTINGS } } }, 'sync');
    expect(await speak('\\frac{a}{b}')).toBe('a over b');
  });
});
