/**
 * Speech.
 *
 * **Primary:** Speech Rule Engine (SRE), exposing ClearSpeak and MathSpeak rule
 * sets with a verbosity control. **Fallback:** a caller-supplied function (in
 * practice MathLive's built-in spoken text), used whenever SRE has not loaded
 * or errors – so the editor is fully usable before SRE finishes.
 *
 * The string produced here is the **single source of truth** for spoken
 * output, driving the Read aloud button. Once SRE is ready it is also handed
 * to MathLive ({@link shareSpeechRules}), so the field's own announcements
 * and spoken formula names use the same speech style.
 *
 * Performance: SRE is heavy, so it is loaded via a dynamic `import()`: when
 * speech is first requested or about to be, or once the user pauses (never
 * while keys are arriving). SRE's English locale maps are bundled locally and
 * loaded from the extension origin – no network.
 *
 * Integration notes:
 * - The SRE surface used here is `setupEngine({ locale, domain, style,
 *   markup, json })`, `engineSetup()`, `engineReady()` and `toSpeech(mathml)`.
 * - SRE is one engine shared by everything on the page. MathLive calls
 *   `setupEngine(textToSpeechRulesOptions)` before each utterance, without
 *   waiting, so those options must always equal the ones set here; and the
 *   engine's own state, not only a cache, decides whether it needs setting
 *   up again.
 * - The same engine makes Nemeth braille ({@link brailleText}). It is in
 *   braille mode only inside one synchronous run, and every speech setup
 *   names its modality, so speech never comes out as braille.
 */
import type { Settings } from '../types';
import { assetUrl } from './runtime';
import { getSettings, onSettingsChange } from './settings';
import { browserLanguage, chooseVoice, currentVoices, voicesReady } from './voices';

/** The SRE surface we use, from the ambient declaration in src/types. */
type SreModule = typeof import('speech-rule-engine');

/** Map our user-facing settings to SRE engine options. Exported for testing. */
export function speechEngineOptions(settings: Settings): Record<string, string> {
  const domain: string =
    settings.speechRuleSet === 'mathspeak' ? 'mathspeak' : 'clearspeak';

  // MathSpeak exposes verbosity directly as a "style": default (verbose),
  // brief (medium), super-brief (terse). ClearSpeak's verbosity is governed by
  // preferences rather than styles, so it stays on its default style; the
  // ruleset choice itself is the main lever there.
  let style = 'default';
  if (domain === 'mathspeak') {
    style =
      settings.speechVerbosity === 'terse'
        ? 'sbrief'
        : settings.speechVerbosity === 'medium'
          ? 'brief'
          : 'default';
  }

  return {
    locale: 'en',
    // Named outright: a setup that leaves it out keeps whatever modality the
    // engine had, so speech after braille would come out as braille rules.
    modality: 'speech',
    domain,
    style,
    markup: 'none', // plain text, ready for text-to-speech
    json: assetUrl(SRE_MATHMAPS_PATH),
  };
}

/**
 * Tidy a spoken-text string before it reaches text-to-speech.
 *
 * MathLive's fallback spoken output wraps identifiers in single quotes and
 * uppercases them (e.g. the variable `a` becomes `'A'`). Passed verbatim to the
 * Web Speech API, some voices mis-say `'A'` (e.g. as "am"/"ay") instead of
 * reading the letter. Strip those quote wrappers and collapse whitespace so
 * single letters are spoken naturally. SRE's output is already clean, so this is
 * a no-op on the primary path.
 */
export function sanitiseSpeech(text: string): string {
  return text
    .replace(/'([A-Za-z])'/g, '$1') // MathLive's quoted identifier: 'A' -> A
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Rewrite text for the text-to-speech engine ONLY (never for visual output).
 * TTS voices misparse the standalone letter "a":
 * a digit before it turns it into a time ("4 a" -> "four a.m.", even with a
 * comma), and alone it is pronounced as the article ("uh"). Substituting the
 * phonetic letter name "ay" makes every occurrence unambiguous. Trade-off:
 * if a speech rule ever emits "a" as an English article it will also say
 * "ay" – acceptable, since in maths output a standalone "a" is almost always
 * the variable.
 */
export function ttsPronunciation(text: string): string {
  return text.replace(/\ba\b/g, 'ay');
}

/**
 * Extension-relative path of SRE's bundled locale maps (written there by
 * scripts/copy-mathlive-assets.mjs). One constant for both places that need
 * it – the pre-import `SREfeature` seed in {@link loadSre} and the
 * `setupEngine` options – so the two can never drift apart.
 */
const SRE_MATHMAPS_PATH = 'sre/mathmaps';

let srePromise: Promise<SreModule | null> | null = null;
let configuredKey = '';

/**
 * The part of `MathfieldElement` that chooses how the field turns maths into
 * words: its built-in rules (`'mathlive'`) or SRE (`'sre'`).
 */
export interface SpeechRulesHost {
  textToSpeechRules: string;
  textToSpeechRulesOptions: Record<string, unknown>;
  /** Any value but `''` makes MathLive add SSML markup to the options. */
  textToSpeechMarkup: string;
  /** Plays what the field's own speak commands say (Alt+Ctrl+Arrow keys). */
  speakHook: (text: string) => void;
}

let rulesHost: SpeechRulesHost | null = null;
const styleListeners = new Set<() => void>();

/**
 * Let MathLive speak through SRE with the user's speech style once SRE is
 * ready. Until then, and if SRE never loads, MathLive keeps its own rules.
 */
export function shareSpeechRules(host: SpeechRulesHost): void {
  rulesHost = host;
  // MathLive's own hook lets the browser pick any voice, a remote one
  // included; the field's speak commands go through the local voice too.
  host.speakHook = (text) => void speakText(sanitiseSpeech(text));
}

/**
 * Subscribe to changes in how maths becomes words: SRE taking over from
 * MathLive's rules, or a new speech style. Returns an unsubscribe function.
 */
export function onSpeechStyleChange(listener: () => void): () => void {
  styleListeners.add(listener);
  return () => styleListeners.delete(listener);
}

/** Whether SRE is set up with exactly these options right now. */
function engineMatches(sre: SreModule, options: Record<string, string>): boolean {
  const actual = sre.engineSetup();
  return ['locale', 'modality', 'domain', 'style', 'markup'].every((key) => actual[key] === options[key]);
}

/** Lazily import SRE once. Resolves to `null` if the import fails. */
function loadSre(): Promise<SreModule | null> {
  if (!srePromise) {
    // SRE reads the global `SREfeature` object as its module initialises and
    // starts loading locale data immediately – before any later
    // `setupEngine({ json })` call could redirect it. Point it at the bundled
    // mathmaps BEFORE the import, so the very first fetch is served from the
    // extension itself rather than SRE's CDN default (the offline invariant;
    // caught by the packaged-extension smoke lane, tests/ext).
    (globalThis as { SREfeature?: Record<string, string> }).SREfeature = {
      json: assetUrl(SRE_MATHMAPS_PATH),
    };
    srePromise = import('speech-rule-engine')
      // Interop: the pre-built bundle may surface its API as a default export.
      .then((mod) => (mod as { default?: SreModule }).default ?? mod)
      .catch((error: unknown) => {
        console.error('Failed to load Speech Rule Engine:', error);
        return null;
      });
  }
  return srePromise;
}

/** (Re)configure the SRE engine for the given settings if needed. */
async function ensureEngine(sre: SreModule, settings: Settings): Promise<void> {
  const options = speechEngineOptions(settings);
  const key = JSON.stringify(options);
  // Set before the engine changes: an utterance from the field in between
  // then sets up the new style too, never the old one over it.
  if (rulesHost) {
    rulesHost.textToSpeechRulesOptions = { ...options };
    rulesHost.textToSpeechMarkup = '';
  }
  let changed = false;
  if (key !== configuredKey || !engineMatches(sre, options)) {
    await sre.setupEngine(options);
    await sre.engineReady();
    changed = key !== configuredKey;
    configuredKey = key;
  }
  if (rulesHost && rulesHost.textToSpeechRules !== 'sre') {
    // MathLive looks for the engine as a global named SRE.
    (globalThis as { SRE?: SreModule }).SRE = sre;
    rulesHost.textToSpeechRules = 'sre';
    changed = true;
  }
  if (changed && rulesHost) for (const listener of styleListeners) listener();
}

// Speech follows the settings wherever they change – in this window or,
// through storage, in another one – so a loaded engine is reconfigured at
// once and the next Read aloud never waits on it.
onSettingsChange((settings) => {
  if (!srePromise) return; // not loaded yet; configured on first use
  void loadSre().then((sre) =>
    sre
      ? ensureEngine(sre, settings).catch((error: unknown) => {
          console.error('Failed to configure SRE; will use fallback speech:', error);
        })
      : undefined,
  );
});

/**
 * The spoken text for the given MathML, in the user's speech style.
 *
 * Tries SRE first; on any failure (not loaded, engine error) calls `fallback`
 * – MathLive's built-in spoken text – so callers always get a usable string.
 */
export async function spokenText(
  mathml: string,
  fallback: () => string,
): Promise<string> {
  try {
    const sre = await loadSre();
    if (sre) {
      await ensureEngine(sre, getSettings());
      const spoken = sanitiseSpeech(sre.toSpeech(mathml));
      if (spoken) return spoken;
    }
  } catch (error) {
    console.error('SRE speech generation failed; using fallback:', error);
  }
  return sanitiseSpeech(fallback());
}

/** Resolves once SRE has the Nemeth locale maps. */
let nemethLoaded: Promise<unknown> | null = null;

/** Every character of Nemeth output is a braille cell or a space. */
const BRAILLE_ONLY = /^[\u2800-\u28FF\s]+$/;

/**
 * The Nemeth braille for the given MathML, as Unicode braille cells.
 *
 * The engine is the one that speaks, so it is in braille mode only inside
 * one synchronous run: switch, translate, switch back. Nothing else on the
 * page can run in between, so neither Read aloud nor the field's own
 * announcements can catch it in braille. The Nemeth maps load first, while
 * the engine stays set up for speech. Rejects when SRE is unavailable or the
 * result is not braille.
 */
export async function brailleText(mathml: string): Promise<string> {
  const sre = await loadSre();
  if (!sre) throw new Error('Speech Rule Engine is unavailable');
  await ensureEngine(sre, getSettings());
  const braille = {
    ...speechEngineOptions(getSettings()),
    locale: 'nemeth',
    modality: 'braille',
    domain: 'default',
    style: 'default',
  };
  if (!nemethLoaded) {
    // Naming the locale starts its fetch; setting speech straight back
    // leaves the engine speaking while the maps arrive.
    void sre.setupEngine(braille);
    void sre.setupEngine(speechEngineOptions(getSettings()));
    nemethLoaded = sre.engineReady().catch((error: unknown) => {
      nemethLoaded = null;
      throw error;
    });
  }
  await nemethLoaded;
  // Read after the wait: the speech style may have changed meanwhile.
  const speech = speechEngineOptions(getSettings());
  let cells: string;
  try {
    void sre.setupEngine(braille);
    cells = sre.toSpeech(mathml).trim();
  } finally {
    void sre.setupEngine(speech);
  }
  if (!BRAILLE_ONLY.test(cells)) throw new Error('Speech Rule Engine returned no braille');
  return cells;
}

/**
 * Whether an utterance started here is currently playing, and its change
 * subscribers – drives the single Read aloud / Stop reading toggle in the panel.
 */
let speakingNow = false;
/** The utterance whose lifecycle currently drives the speaking state – a
 * cancelled predecessor's late `end` event must not flip the state of its
 * replacement. */
let currentUtterance: SpeechSynthesisUtterance | null = null;
const speakingListeners = new Set<(speaking: boolean) => void>();

/**
 * What the engine reported for the current utterance: audio began
 * (`start`), played to the end (`end`), or could not play (`error`); or
 * that nothing was sent because this computer has no local voice
 * (`no-voice`). A user's own Stop is not reported here – the caller
 * already knows.
 */
export type SpeechEvent = 'start' | 'end' | 'error' | 'no-voice';
const eventListeners = new Set<(event: SpeechEvent) => void>();

function setSpeaking(next: boolean): void {
  if (next === speakingNow) return;
  speakingNow = next;
  for (const listener of speakingListeners) listener(next);
}

function emitSpeechEvent(event: SpeechEvent): void {
  for (const listener of eventListeners) listener(event);
}

/**
 * Subscribe to the engine's lifecycle events for utterances started here.
 * Returns an unsubscribe function.
 */
export function onSpeechEvent(listener: (event: SpeechEvent) => void): () => void {
  eventListeners.add(listener);
  return () => eventListeners.delete(listener);
}

/** Subscribe to speaking-state changes. Returns an unsubscribe function. */
export function onSpeakingChange(listener: (speaking: boolean) => void): () => void {
  speakingListeners.add(listener);
  return () => speakingListeners.delete(listener);
}

/**
 * Read an equation aloud using the browser's local speech synthesis (offline;
 * no network). Returns the spoken string so callers can also announce it.
 * Any in-progress utterance is cancelled first. Playback itself is reported
 * through {@link onSpeechEvent}; the return value only says what was sent.
 */
export async function speakAloud(
  mathml: string,
  fallback: () => string,
): Promise<string> {
  const text = await spokenText(mathml, fallback);
  if (text) await speakText(text);
  return text;
}

/**
 * Play spoken text through a voice that runs on this computer, at the
 * user's rate. Remote voices send the text over the network, so when no
 * local voice exists nothing is sent and `no-voice` is reported instead.
 */
async function speakText(text: string): Promise<void> {
  if (typeof speechSynthesis === 'undefined' || !speechSynthesis) {
    // No engine at all: the caller asked for audio and none can play.
    emitSpeechEvent('error');
    return;
  }
  const settings = getSettings();
  const voice = chooseVoice(await voicesReady(), settings.speechVoice, browserLanguage());
  if (!voice) {
    emitSpeechEvent('no-voice');
    return;
  }

  speechSynthesis.cancel();
  // The TTS-only rewrite goes to the utterance, never to the returned text.
  const utterance = new SpeechSynthesisUtterance(ttsPronunciation(text));
  // Always pinned: with no voice set the browser may choose a remote one.
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = settings.speechRate;
  // Track playback for the Read aloud toggle. `end` fires on natural completion
  // AND after cancel(); `error` covers engines that reject instead. Only the
  // current utterance may flip the state back off or report its lifecycle:
  // a cancelled predecessor's late events are dropped here.
  currentUtterance = utterance;
  const isCurrent = (): boolean => currentUtterance === utterance;
  utterance.addEventListener('start', () => {
    if (isCurrent()) emitSpeechEvent('start');
  });
  utterance.addEventListener('end', () => {
    if (!isCurrent()) return;
    setSpeaking(false);
    emitSpeechEvent('end');
  });
  utterance.addEventListener('error', (event) => {
    if (!isCurrent()) return;
    setSpeaking(false);
    // An utterance cut short by another cancel() is speech that stopped,
    // not an engine that cannot play.
    const reason = (event as SpeechSynthesisErrorEvent).error;
    emitSpeechEvent(reason === 'interrupted' || reason === 'canceled' ? 'end' : 'error');
  });
  setSpeaking(true);
  speechSynthesis.speak(utterance);
}

/** Stop any in-progress spoken output. */
export function stopSpeaking(): void {
  // Report the state change immediately: some engines fire the cancelled
  // utterance's `end` event late (or not at all).
  currentUtterance = null;
  setSpeaking(false);
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}

/**
 * Load and configure SRE now, so the next Read aloud does not wait on it.
 * Idempotent. Failure is non-fatal – the fallback covers it.
 */
export function warmUpSpeech(): void {
  // Asking for the voice list starts the browser loading it.
  currentVoices();
  void loadSre().then((sre) => {
    if (sre) void ensureEngine(sre, getSettings()).catch(() => undefined);
  });
}
