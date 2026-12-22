import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  onSpeakingChange,
  onSpeechEvent,
  sanitiseSpeech,
  speakAloud,
  speechEngineOptions,
  stopSpeaking,
  ttsPronunciation,
  type SpeechEvent,
} from './speech';

// Speech generation is exercised elsewhere; here the engine module is
// unavailable so every request falls back to the caller's spoken text.
vi.mock('speech-rule-engine', () => {
  throw new Error('unavailable in this test');
});
import { DEFAULT_SETTINGS, updateSettings } from './settings';
import { shareSpeechRules } from './speech';
import type { Settings } from '../types';

const base: Settings = { ...DEFAULT_SETTINGS };

/** A voice as the browser lists it. */
function voice(name: string, lang: string, localService: boolean, isDefault = false) {
  return { name, lang, localService, default: isDefault, voiceURI: name } as SpeechSynthesisVoice;
}
const LOCAL_GB = voice('Daniel', 'en-GB', true);
const REMOTE_GB = voice('Google UK English Female', 'en-GB', false);

describe('speechEngineOptions', () => {
  it('uses the clearspeak domain with default style', () => {
    const o = speechEngineOptions({ ...base, speechRuleSet: 'clearspeak' });
    expect(o.domain).toBe('clearspeak');
    expect(o.style).toBe('default');
    expect(o.locale).toBe('en');
    expect(o.markup).toBe('none');
  });

  it('maps mathspeak verbosity to SRE styles', () => {
    const terse = speechEngineOptions({
      ...base,
      speechRuleSet: 'mathspeak',
      speechVerbosity: 'terse',
    });
    const medium = speechEngineOptions({
      ...base,
      speechRuleSet: 'mathspeak',
      speechVerbosity: 'medium',
    });
    const verbose = speechEngineOptions({
      ...base,
      speechRuleSet: 'mathspeak',
      speechVerbosity: 'verbose',
    });
    expect(terse.style).toBe('sbrief');
    expect(medium.style).toBe('brief');
    expect(verbose.style).toBe('default');
    expect(terse.domain).toBe('mathspeak');
  });
});

describe('sanitiseSpeech', () => {
  it("strips MathLive's quoted, uppercased identifiers so a lone letter reads naturally", () => {
    // MathLive's fallback spoken form of the variable `a`.
    expect(sanitiseSpeech(" 'A'")).toBe('A');
    expect(sanitiseSpeech(" 'A' plus 'B'")).toBe('A plus B');
  });

  it('collapses whitespace and trims', () => {
    expect(sanitiseSpeech('  a   plus  b ')).toBe('a plus b');
  });

  it('leaves clean SRE output unchanged', () => {
    expect(sanitiseSpeech('a plus b')).toBe('a plus b');
    expect(sanitiseSpeech('the fraction with numerator 1')).toBe(
      'the fraction with numerator 1',
    );
  });

  it('does not modify standalone "a" (TTS pronunciation layer handles it separately)', () => {
    expect(sanitiseSpeech('4 a c')).toBe('4 a c');
    expect(sanitiseSpeech('a c')).toBe('a c');
    expect(sanitiseSpeech('a')).toBe('a');
    expect(sanitiseSpeech('b squared minus 4 a c')).toBe('b squared minus 4 a c');
  });
});

describe('ttsPronunciation', () => {
  it('replaces standalone "a" with "ay" to avoid TTS misreading', () => {
    expect(ttsPronunciation('4 a c')).toBe('4 ay c');
    expect(ttsPronunciation('a')).toBe('ay');
    expect(ttsPronunciation('a plus b')).toBe('ay plus b');
    expect(ttsPronunciation('4 a m')).toBe('4 ay m');
  });

  it('does not replace "a" inside words', () => {
    expect(ttsPronunciation('am')).toBe('am');
    expect(ttsPronunciation('alpha')).toBe('alpha');
  });

  it('does not replace capital "A"', () => {
    expect(ttsPronunciation('A plus b')).toBe('A plus b');
  });

  it('handles mixed cases correctly', () => {
    expect(ttsPronunciation('b squared minus 4 a c')).toBe('b squared minus 4 ay c');
  });
});

/**
 * Playback lifecycle against a stubbed engine: the Speak toggle follows the
 * utterance, and audio starting, finishing and failing are each reported so
 * the panel can say what happened rather than what was requested.
 */
describe('speakAloud lifecycle', () => {
  type Handler = (event?: unknown) => void;
  let utterances: FakeUtterance[] = [];

  class FakeUtterance {
    text: string;
    lang = '';
    rate = 1;
    voice: unknown = null;
    private handlers = new Map<string, Handler[]>();
    constructor(text: string) {
      this.text = text;
    }
    addEventListener(type: string, handler: Handler): void {
      this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
    }
    fire(type: string, event?: unknown): void {
      for (const handler of this.handlers.get(type) ?? []) handler(event);
    }
  }

  const speak = () => speakAloud('<math><mi>x</mi></math>', () => 'x');

  beforeEach(() => {
    utterances = [];
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    vi.stubGlobal('speechSynthesis', {
      cancel: vi.fn(),
      getVoices: () => [LOCAL_GB],
      speak: (utterance: FakeUtterance) => utterances.push(utterance),
    });
  });

  afterEach(() => {
    stopSpeaking();
    vi.unstubAllGlobals();
  });

  it('reports start and end, and turns the toggle off when playback ends', async () => {
    const events: SpeechEvent[] = [];
    const states: boolean[] = [];
    const stopEvents = onSpeechEvent((event) => events.push(event));
    const stopStates = onSpeakingChange((speaking) => states.push(speaking));
    await speak();
    expect(states).toEqual([true]);
    expect(events).toEqual([]); // requested, not yet playing
    utterances[0]!.fire('start');
    expect(events).toEqual(['start']);
    utterances[0]!.fire('end');
    expect(events).toEqual(['start', 'end']);
    expect(states).toEqual([true, false]);
    stopEvents();
    stopStates();
  });

  it('reports an engine failure as an error, distinct from a normal end', async () => {
    const events: SpeechEvent[] = [];
    const states: boolean[] = [];
    const stopEvents = onSpeechEvent((event) => events.push(event));
    const stopStates = onSpeakingChange((speaking) => states.push(speaking));
    await speak();
    utterances[0]!.fire('error', { error: 'synthesis-failed' });
    expect(events).toEqual(['error']);
    expect(states).toEqual([true, false]);
    stopEvents();
    stopStates();
  });

  it('treats an interrupted utterance as speech that ended, not a failure', async () => {
    const events: SpeechEvent[] = [];
    const stop = onSpeechEvent((event) => events.push(event));
    await speak();
    utterances[0]!.fire('error', { error: 'interrupted' });
    expect(events).toEqual(['end']);
    stop();
  });

  it('ignores the late events of an utterance the user has stopped', async () => {
    const events: SpeechEvent[] = [];
    const stop = onSpeechEvent((event) => events.push(event));
    await speak();
    stopSpeaking();
    utterances[0]!.fire('error', { error: 'canceled' });
    utterances[0]!.fire('end');
    expect(events).toEqual([]);
    stop();
  });

  it('reports an error when the browser has no speech engine at all', async () => {
    vi.stubGlobal('speechSynthesis', undefined);
    const events: SpeechEvent[] = [];
    const stop = onSpeechEvent((event) => events.push(event));
    await speak();
    expect(events).toEqual(['error']);
    stop();
  });
});

/**
 * Read aloud never hands maths to a remote voice: those send the text to a
 * server. Only voices with `localService` are used, and with none the
 * panel is told instead of the browser choosing one.
 */
describe('speakAloud voice choice', () => {
  type Handler = () => void;
  interface Spoken {
    text: string;
    voice: SpeechSynthesisVoice | null;
    lang: string;
    rate: number;
  }
  let spoken: Spoken[] = [];
  let voices: SpeechSynthesisVoice[] = [];
  let voicesChanged: Handler[] = [];

  class FakeUtterance {
    lang = '';
    rate = 1;
    voice: SpeechSynthesisVoice | null = null;
    constructor(public text: string) {}
    addEventListener(): void {}
  }

  const speak = () => speakAloud('<math><mi>x</mi></math>', () => 'x');

  beforeEach(() => {
    spoken = [];
    voicesChanged = [];
    voices = [];
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    vi.stubGlobal('speechSynthesis', {
      cancel: vi.fn(),
      getVoices: () => voices,
      speak: (utterance: Spoken) => spoken.push(utterance),
      addEventListener: (_type: string, handler: Handler) => voicesChanged.push(handler),
      removeEventListener: (_type: string, handler: Handler) => {
        voicesChanged = voicesChanged.filter((h) => h !== handler);
      },
    });
  });

  afterEach(async () => {
    stopSpeaking();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    await updateSettings({ speechVoice: '', speechRate: 1 });
  });

  it('uses a local voice even when a remote one is listed first', async () => {
    voices = [REMOTE_GB, LOCAL_GB];
    await speak();
    expect(spoken).toHaveLength(1);
    expect(spoken[0]!.voice).toBe(LOCAL_GB);
    expect(spoken[0]!.lang).toBe('en-GB');
  });

  it('sends nothing and reports no-voice when every voice is remote', async () => {
    voices = [REMOTE_GB, voice('Google US English', 'en-US', false)];
    const events: SpeechEvent[] = [];
    const states: boolean[] = [];
    const stopEvents = onSpeechEvent((event) => events.push(event));
    const stopStates = onSpeakingChange((speaking) => states.push(speaking));
    await speak();
    expect(spoken).toEqual([]);
    expect(events).toEqual(['no-voice']);
    expect(states).toEqual([]);
    stopEvents();
    stopStates();
  });

  it('waits for the voice list to load before choosing', async () => {
    const pending = speak();
    await vi.waitFor(() => expect(voicesChanged).toHaveLength(1));
    voices = [LOCAL_GB];
    for (const handler of voicesChanged) handler();
    await pending;
    expect(spoken[0]!.voice).toBe(LOCAL_GB);
    expect(voicesChanged).toEqual([]);
  });

  it('reports no-voice when the list stays empty', async () => {
    vi.useFakeTimers();
    const events: SpeechEvent[] = [];
    const stop = onSpeechEvent((event) => events.push(event));
    const pending = speak();
    await vi.advanceTimersByTimeAsync(2000);
    await pending;
    expect(spoken).toEqual([]);
    expect(events).toEqual(['no-voice']);
    stop();
  });

  it('uses the voice and rate chosen in Settings', async () => {
    const karen = voice('Karen', 'en-AU', true);
    voices = [LOCAL_GB, karen];
    await updateSettings({ speechVoice: 'Karen', speechRate: 1.6 });
    await speak();
    expect(spoken[0]!.voice).toBe(karen);
    expect(spoken[0]!.rate).toBe(1.6);
  });

  it('falls back to the automatic voice when the chosen one is remote or missing', async () => {
    voices = [REMOTE_GB, LOCAL_GB];
    await updateSettings({ speechVoice: REMOTE_GB.voiceURI });
    await speak();
    expect(spoken[0]!.voice).toBe(LOCAL_GB);
  });

  it("routes the field's own speak commands through the local voice", async () => {
    voices = [REMOTE_GB, LOCAL_GB];
    const host = {
      textToSpeechRules: 'mathlive',
      textToSpeechRulesOptions: {},
      textToSpeechMarkup: '',
      speakHook: (_text: string): void => undefined,
    };
    shareSpeechRules(host);
    host.speakHook("'X' squared");
    await vi.waitFor(() => expect(spoken).toHaveLength(1));
    expect(spoken[0]!.voice).toBe(LOCAL_GB);
    expect(spoken[0]!.text).toBe('X squared');
  });
});
