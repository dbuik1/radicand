import { describe, it, expect, vi } from 'vitest';
import { DEFAULT_SETTINGS, updateSettings } from './settings';

/**
 * A stand-in for SRE's one shared engine: setupEngine applies its options at
 * once, as SRE's does before its first await.
 */
const { engine, setupEngine, sre } = vi.hoisted(() => {
  const engine: Record<string, unknown> = {};
  const setupEngine = vi.fn((options: Record<string, unknown>) => {
    Object.assign(engine, options);
    return Promise.resolve('');
  });
  const sre = {
    setupEngine,
    engineSetup: () => ({ ...engine }),
    engineReady: () => Promise.resolve(),
    toSpeech: () => `spoken in ${String(engine.domain)}`,
  };
  return { engine, setupEngine, sre };
});
vi.mock('speech-rule-engine', () => ({ ...sre, default: sre }));

const { onSpeechStyleChange, shareSpeechRules, speakAloud, speechEngineOptions, warmUpSpeech } =
  await import('./speech');
const { getSettings } = await import('./settings');

/** MathLive's static speech settings, as the panel hands them over. */
const host = {
  textToSpeechRules: 'mathlive',
  textToSpeechRulesOptions: {},
  textToSpeechMarkup: '',
  speakHook: (_text: string): void => undefined,
};
shareSpeechRules(host);

describe('the field speaks through the same engine as Read aloud', () => {
  it('keeps MathLive’s own rules until SRE is ready, then hands SRE over', async () => {
    expect(host.textToSpeechRules).toBe('mathlive');
    const changes = vi.fn();
    onSpeechStyleChange(changes);
    warmUpSpeech();
    await vi.waitFor(() => expect(host.textToSpeechRules).toBe('sre'));
    expect((globalThis as { SRE?: unknown }).SRE).toBeDefined();
    expect(host.textToSpeechRulesOptions).toEqual(speechEngineOptions(getSettings()));
    expect(changes).toHaveBeenCalled();
  });

  it('gives the field the new style as soon as the setting changes', async () => {
    await updateSettings({ speechRuleSet: 'mathspeak', speechVerbosity: 'terse' });
    const options = speechEngineOptions(getSettings());
    expect(options.domain).toBe('mathspeak');
    await vi.waitFor(() => expect(engine.domain).toBe('mathspeak'));
    expect(host.textToSpeechRulesOptions).toEqual(options);
    await updateSettings({
      speechRuleSet: DEFAULT_SETTINGS.speechRuleSet,
      speechVerbosity: DEFAULT_SETTINGS.speechVerbosity,
    });
    await vi.waitFor(() => expect(engine.domain).toBe('clearspeak'));
  });

  it('sets the engine up again when something else changed it underneath', async () => {
    // MathLive adds SSML markup to the options when asked for highlighted speech.
    engine.markup = 'ssml_step';
    const calls = setupEngine.mock.calls.length;
    vi.stubGlobal('speechSynthesis', undefined);
    await speakAloud('<math><mi>x</mi></math>', () => 'fallback');
    vi.unstubAllGlobals();
    expect(setupEngine.mock.calls.length).toBe(calls + 1);
    expect(engine.markup).toBe('none');
    expect(host.textToSpeechMarkup).toBe('');
  });
});
