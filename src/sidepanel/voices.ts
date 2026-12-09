/**
 * The voices Read aloud may use: only those that run on this computer.
 *
 * A voice with `localService === false` (Chrome's "Google …" voices, for
 * one) sends the text it reads to a remote server, which would put the
 * user's maths on the network. Those voices are never offered and never
 * chosen, and when no local voice exists Read aloud says so rather than
 * letting the browser pick a remote one.
 *
 * The browser fills its voice list asynchronously: `getVoices()` can be
 * empty until `voiceschanged` fires, so callers that need a voice now wait
 * briefly through {@link voicesReady}.
 */

/** The speech text is English, so an English voice reads it best. */
function isEnglish(voice: SpeechSynthesisVoice): boolean {
  return voice.lang.toLowerCase().startsWith('en');
}

/** Lower-case BCP 47 tag with hyphens, so "en_GB" and "en-gb" compare equal. */
function normaliseLang(lang: string): string {
  return lang.replace(/_/g, '-').toLowerCase();
}

/** The browser's speech engine, or null where there is none. */
function engine(): SpeechSynthesis | null {
  return typeof speechSynthesis === 'undefined' || !speechSynthesis ? null : speechSynthesis;
}

/**
 * The voices to offer, in display order: the local English ones, or every
 * local voice when none is English. Remote voices are left out.
 */
export function offeredVoices(all: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  const local = all.filter((voice) => voice.localService);
  const english = local.filter(isEnglish);
  return [...(english.length > 0 ? english : local)].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

/**
 * The voice Automatic stands for: the local English voice for the browser's
 * own English (en-GB for an en-GB browser), the system default among equals;
 * then the system's default English voice, an en-GB one, any English one,
 * and last any local voice at all.
 */
export function automaticVoice(
  all: readonly SpeechSynthesisVoice[],
  browserLang: string,
): SpeechSynthesisVoice | null {
  const offered = offeredVoices(all);
  const lang = normaliseLang(browserLang);
  const sameLang = offered.filter((voice) => normaliseLang(voice.lang) === lang && isEnglish(voice));
  return (
    sameLang.find((voice) => voice.default) ??
    sameLang[0] ??
    offered.find((voice) => voice.default && isEnglish(voice)) ??
    offered.find((voice) => normaliseLang(voice.lang) === 'en-gb') ??
    offered.find(isEnglish) ??
    offered.find((voice) => voice.default) ??
    offered[0] ??
    null
  );
}

/**
 * The voice to read with: the one chosen in Settings when this computer has
 * it as a local voice, otherwise {@link automaticVoice}. A chosen voice that
 * is missing (settings synced from another computer) is not an error.
 */
export function chooseVoice(
  all: readonly SpeechSynthesisVoice[],
  chosenUri: string,
  browserLang: string,
): SpeechSynthesisVoice | null {
  const chosen = chosenUri
    ? offeredVoices(all).find((voice) => voice.voiceURI === chosenUri)
    : undefined;
  return chosen ?? automaticVoice(all, browserLang);
}

/** The browser's language, for {@link automaticVoice}. */
export function browserLanguage(): string {
  return typeof navigator === 'undefined' ? 'en-GB' : navigator.language || 'en-GB';
}

/** Every voice the browser knows right now, local or not. */
export function currentVoices(): SpeechSynthesisVoice[] {
  return engine()?.getVoices() ?? [];
}

/**
 * Call `listener` whenever the browser's voice list changes, including the
 * first time it fills. Returns an unsubscribe function.
 */
export function onVoicesChange(listener: () => void): () => void {
  const synth = engine();
  if (!synth || typeof synth.addEventListener !== 'function') return () => undefined;
  synth.addEventListener('voiceschanged', listener);
  return () => synth.removeEventListener('voiceschanged', listener);
}

/** How long Read aloud waits for an empty voice list to fill. */
const VOICES_WAIT_MS = 1500;

/**
 * The voice list, waiting up to {@link VOICES_WAIT_MS} for it to fill when
 * it is still empty. An empty result means the browser has no voices.
 */
export function voicesReady(waitMs = VOICES_WAIT_MS): Promise<SpeechSynthesisVoice[]> {
  const now = currentVoices();
  if (now.length > 0) return Promise.resolve(now);
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      stop();
      resolve(currentVoices());
    };
    const timer = setTimeout(finish, waitMs);
    const stop = onVoicesChange(() => {
      if (currentVoices().length > 0) finish();
    });
  });
}
