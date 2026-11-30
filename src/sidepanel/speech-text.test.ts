import { describe, it, expect, vi } from 'vitest';
import path from 'node:path';
import { convertLatexToMathMl } from 'mathlive';
import { toMathMlDocument } from './editor/index';

/**
 * The words Read aloud says, from the real path: MathLive's MathML export
 * of the equation, then Speech Rule Engine with the panel's settings. A
 * fallback that answers instead of the engine fails every assertion here.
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
const { speakAloud } = await import('./speech');
const { DEFAULT_SETTINGS, loadSettings } = await import('./settings');
await loadSettings();

const spoken = (latex: string): Promise<string> =>
  speakAloud(toMathMlDocument(convertLatexToMathMl(latex)), () => 'fallback');

describe('spoken text from the speech engine', () => {
  it('follows a speech style chosen in another window', async () => {
    await spoken('x');
    storageChanged({ settings: { newValue: { ...DEFAULT_SETTINGS, speechRuleSet: 'mathspeak' } } }, 'sync');
    expect(await spoken('\\frac{a}{b}')).toBe('StartFrac a Over b EndFrac');
  });
});
