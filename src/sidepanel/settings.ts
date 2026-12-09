/**
 * Settings model and persistence.
 *
 * This module owns the settings *data*: defaults, load/save against
 * `chrome.storage.sync` (with fallback to `chrome.storage.local` when sync is
 * unavailable), and change notification. The settings *view* (the controls in
 * the panel) lives in settings-view.ts and talks to this module – keeping
 * data and UI separate.
 *
 * A small in-memory fallback is used when `chrome.storage` is unavailable
 * (e.g. unit tests, plain `vite preview`) so the rest of the app behaves
 * identically.
 */
import type { DisplayFormat, OutputFormat, Settings } from '../types';
import { report } from './a11y';
import { DEFAULT_SURFACE, normaliseSurface } from '../surface';
import { DEFAULT_INTERFACE_PARTS, normaliseInterfaceParts } from './interface-parts';
import {
  SETTINGS_STORAGE_KEY as STORAGE_KEY,
  getSettingsStorageArea as getStorageArea,
  hasSettingsStorage as hasChromeStorage,
  migrateSettingsRecord,
} from '../settings-storage';

export const DEFAULT_SETTINGS: Settings = {
  displayFormat: 'latex',
  copyFormat: 'mathml',
  theme: 'system',
  fontScale: 1,
  equationScale: 1,
  speechRuleSet: 'clearspeak',
  speechVerbosity: 'medium',
  speechVoice: '',
  speechRate: 1,
  commandDelay: 100,
  slashFraction: true,
  slashHintShown: false,
  autoFit: true,
  tidyBrackets: true,
  latexWrap: 'none',
  parts: { ...DEFAULT_INTERFACE_PARTS },
  defaultSurface: DEFAULT_SURFACE,
  sourceOpen: false,
  settingsGroupsOpen: {},
  paletteCategory: 'Recent',
};

/** localStorage key for the synchronous last-applied-appearance cache (see below). */
const APPEARANCE_CACHE_KEY = 'appearance-cache';

type Listener = (settings: Settings) => void;
// Listeners live for the panel's lifetime (the panel never unmounts), so no leak concern.
const listeners = new Set<Listener>();

/** Cached snapshot so synchronous reads (e.g. on copy) are cheap. */
let current: Settings = { ...DEFAULT_SETTINGS };

/** The appearance-relevant subset of Settings, cached synchronously (see below). */
type AppearanceCache = Pick<Settings, 'theme' | 'fontScale' | 'equationScale'>;

/**
 * Persist the appearance-relevant slice of settings to `localStorage` on every
 * save, so the *next* load can paint with it synchronously – before the
 * `chrome.storage.sync` round trip resolves – avoiding a flash of the wrong
 * theme. This is a best-effort cache, never the source of truth: `getSettings`
 * and `loadSettings` still only ever read `chrome.storage`. Non-fatal if
 * `localStorage` is unavailable (e.g. some embedding contexts) or throws.
 */
function cacheAppearance(settings: Settings): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const cache: AppearanceCache = {
      theme: settings.theme,
      fontScale: settings.fontScale,
      equationScale: settings.equationScale,
    };
    localStorage.setItem(APPEARANCE_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Storage unavailable/full – the next load simply won't have a cache.
  }
}

/**
 * Synchronously read the last-cached appearance (falling back to the current
 * in-memory settings for anything missing/invalid). Intended to be called
 * once, at boot, before the UI is first painted – so the panel doesn't flash
 * the default theme while the real `chrome.storage.sync` read is still in
 * flight.
 */
export function getCachedAppearance(): Settings {
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(APPEARANCE_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AppearanceCache>;
        return normalise({ ...current, ...parsed });
      }
    } catch {
      // Malformed/unavailable cache – fall through to the in-memory settings.
    }
  }
  return current;
}

/**
 * Coerce a stored format value onto the formats the extension still offers.
 * `asciimath` and `accessible` were once selectable and may survive in synced
 * storage; map each to its nearest current equivalent rather than silently
 * jumping to an unrelated default.
 */
function normaliseFormat(value: unknown, fallback: OutputFormat): OutputFormat {
  if (value === 'mathml' || value === 'latex') return value;
  if (value === 'asciimath') return 'latex';
  if (value === 'accessible') return 'mathml';
  return fallback;
}

/** Coerce a stored Show as value onto the formats the source box offers. */
function normaliseDisplayFormat(value: unknown): DisplayFormat {
  if (value === 'asciimath' || value === 'typst' || value === 'speech' || value === 'braille') return value;
  return normaliseFormat(value, 'latex');
}

/**
 * Snap a stored font scale from an older version's steps onto the current
 * scale (root 18px × multiplier → 16 / 18 / 20 / 22 / 24 px), so the
 * Font-size select still reflects a choice synced from an older version.
 * Unknown positive values pass through unchanged.
 */
function normaliseFontScale(value: number): number {
  const legacy: Record<string, number> = {
    '0.875': 16 / 18,
    '1.125': 20 / 18,
    '1.25': 22 / 18,
    '1.5': 24 / 18,
  };
  return legacy[String(value)] ?? value;
}

/** Coerce a stored value onto one of an enum's allowed members. */
function normaliseEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** Keep only the boolean entries of a stored group open-state map. */
function normaliseOpenGroups(value: unknown): Record<string, boolean> {
  if (value === null || typeof value !== 'object') return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'),
  );
}

/** Speaking rates Read aloud accepts, as multiples of normal speed. */
export const SPEECH_RATE_MIN = 0.5;
export const SPEECH_RATE_MAX = 2;

/** A stored rate clamped to the offered range, to one decimal place. */
function normaliseSpeechRate(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SETTINGS.speechRate;
  const clamped = Math.min(SPEECH_RATE_MAX, Math.max(SPEECH_RATE_MIN, value));
  return Math.round(clamped * 10) / 10;
}

/** Coerce stored data back into a valid Settings object, tolerating gaps. */
function normalise(raw: unknown): Settings {
  // `defaultFormat` is the pre-split legacy key; fall back to it for copy.
  const r = (migrateSettingsRecord(raw) ?? {}) as Partial<Settings> & {
    defaultFormat?: Settings['copyFormat'];
  };
  return {
    displayFormat: normaliseDisplayFormat(r.displayFormat),
    copyFormat: normaliseFormat(r.copyFormat ?? r.defaultFormat, DEFAULT_SETTINGS.copyFormat),
    theme: normaliseEnum(
      r.theme,
      ['system', 'light', 'dark', 'high-contrast'],
      DEFAULT_SETTINGS.theme,
    ),
    fontScale:
      typeof r.fontScale === 'number' && r.fontScale > 0
        ? normaliseFontScale(r.fontScale)
        : DEFAULT_SETTINGS.fontScale,
    equationScale:
      typeof r.equationScale === 'number' && r.equationScale > 0
        ? r.equationScale
        : DEFAULT_SETTINGS.equationScale,
    speechRuleSet: normaliseEnum(
      r.speechRuleSet,
      ['clearspeak', 'mathspeak'],
      DEFAULT_SETTINGS.speechRuleSet,
    ),
    speechVerbosity: normaliseEnum(
      r.speechVerbosity,
      ['terse', 'medium', 'verbose'],
      DEFAULT_SETTINGS.speechVerbosity,
    ),
    speechVoice: typeof r.speechVoice === 'string' ? r.speechVoice : DEFAULT_SETTINGS.speechVoice,
    speechRate: normaliseSpeechRate(r.speechRate),
    commandDelay:
      typeof r.commandDelay === 'number' && r.commandDelay >= 0
        ? r.commandDelay
        : DEFAULT_SETTINGS.commandDelay,
    slashFraction: typeof r.slashFraction === 'boolean' ? r.slashFraction : DEFAULT_SETTINGS.slashFraction,
    slashHintShown:
      typeof r.slashHintShown === 'boolean' ? r.slashHintShown : DEFAULT_SETTINGS.slashHintShown,
    autoFit: typeof r.autoFit === 'boolean' ? r.autoFit : DEFAULT_SETTINGS.autoFit,
    tidyBrackets:
      typeof r.tidyBrackets === 'boolean' ? r.tidyBrackets : DEFAULT_SETTINGS.tidyBrackets,
    latexWrap: normaliseEnum(
      r.latexWrap,
      ['none', 'dollar', 'paren', 'bracket', 'double-dollar'],
      DEFAULT_SETTINGS.latexWrap,
    ),
    parts: normaliseInterfaceParts(r.parts),
    defaultSurface: normaliseSurface(r.defaultSurface),
    sourceOpen: typeof r.sourceOpen === 'boolean' ? r.sourceOpen : DEFAULT_SETTINGS.sourceOpen,
    settingsGroupsOpen: normaliseOpenGroups(r.settingsGroupsOpen),
    paletteCategory:
      typeof r.paletteCategory === 'string' && r.paletteCategory.length > 0
        ? r.paletteCategory
        : DEFAULT_SETTINGS.paletteCategory,
  };
}

/**
 * Patch of every change made through {@link updateSettings} before the initial
 * {@link loadSettings} read resolved. Boot deliberately does not await that
 * read (first paint must not block on a storage round trip), so a fast first
 * interaction – a toggle, a slider nudge – can land while it is in flight.
 * Merging this patch over the persisted snapshot keeps those changes from
 * being silently reverted when the read completes.
 */
let earlyPatch: Partial<Settings> = {};
let loadResolved = false;

/**
 * Set when the stored settings could not be read. Until a stored value
 * arrives from elsewhere, nothing is written: the defaults in memory would
 * replace the user's settings on every computer the profile syncs to.
 */
let loadProblem: string | null = null;

/** Read the stored record, taking over one left in local storage by an older version. */
async function readPersisted(storage: chrome.storage.StorageArea): Promise<unknown> {
  const stored = await storage.get(STORAGE_KEY);
  let persisted: unknown = stored[STORAGE_KEY];

  // One-time migration: if sync has no settings but local does, use local and copy to sync.
  if (!persisted) {
    try {
      const local = await chrome.storage.local.get(STORAGE_KEY);
      if (local[STORAGE_KEY]) {
        persisted = local[STORAGE_KEY];
        await storage.set({ [STORAGE_KEY]: normalise(persisted) });
        await chrome.storage.local.remove(STORAGE_KEY);
      }
    } catch (error) {
      console.error('Failed to migrate settings from local to sync:', error);
    }
  }
  return persisted;
}

/** Load settings once at startup. Subsequent reads use {@link getSettings}. */
export async function loadSettings(): Promise<Settings> {
  if (hasChromeStorage()) {
    const before = current;
    const storage = getStorageArea();
    try {
      const persisted = await readPersisted(storage);
      current = normalise({ ...((persisted as Partial<Settings>) ?? {}), ...earlyPatch });
    } catch (error) {
      console.error('Failed to load settings:', error);
      // The changes made so far stay in memory; nothing is replayed later.
      loadProblem = 'Your settings couldn’t be loaded. Close Radicand and open it again.';
      report(loadProblem, 'error');
    }
    loadResolved = true;
    earlyPatch = {};

    cacheAppearance(current);
    // The caller may already have built the UI from in-memory defaults (to
    // avoid blocking first paint on this round trip – see boot() in main.ts).
    // Notify subscribers now if the persisted value turned out to differ, so
    // those already-built views pick up the real settings.
    if (JSON.stringify(current) !== JSON.stringify(before)) {
      for (const listener of listeners) listener(current);
    }

    // Keep the cache fresh if settings change in another context.
    chrome.storage.onChanged.addListener((changes, area) => {
      if ((area === 'sync' || area === 'local') && changes[STORAGE_KEY]) {
        // A stored value that lands while a local change is still on its way
        // to storage is older than that change: the local change stays on
        // top, so the write that follows does not carry the setting back.
        const next = normalise({
          ...((changes[STORAGE_KEY].newValue as Partial<Settings>) ?? {}),
          ...unwritten,
        });
        // A stored value has now been read, so writing is safe again.
        loadProblem = null;
        // Skip re-notification when the value hasn't actually changed – this
        // would otherwise notify twice in the context that made the change.
        if (JSON.stringify(next) === JSON.stringify(current)) return;
        current = next;
        cacheAppearance(current);
        for (const listener of listeners) listener(current);
      }
    });
  }
  // With no chrome.storage there is nothing in flight to race against.
  loadResolved = true;
  return current;
}

/** Synchronous access to the most recently loaded settings. */
export function getSettings(): Settings {
  return current;
}

/** Trailing-debounce handle for the persistence write (see updateSettings). */
let persistTimer: ReturnType<typeof setTimeout> | undefined;

/** Every local change that storage has not yet confirmed holding. */
let unwritten: Partial<Settings> = {};

/** Set while writes are failing, so the failure is reported once. */
let saveFailed = false;

/** Write the current settings to storage now, reporting (never throwing) failure. */
function persistNow(): void {
  persistTimer = undefined;
  if (!hasChromeStorage() || loadProblem !== null) return;
  const carried = unwritten;
  getStorageArea()
    .set({ [STORAGE_KEY]: current })
    .then(() => {
      saveFailed = false;
      // Changes made while this write was in flight are still unwritten.
      if (unwritten === carried) unwritten = {};
    })
    .catch((error: unknown) => {
      console.error('Failed to save settings:', error);
      if (!saveFailed) report('Settings were not saved. They reset when the panel closes.', 'error');
      saveFailed = true;
    });
}

// Flush any pending write when the panel is closed or navigated away, so a
// change made just before closing is never lost to the debounce window.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistNow();
    }
  });
}

/** Merge and persist a partial update; notifies subscribers synchronously. */
export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  // Remember changes made while the initial storage read is still in flight,
  // so loadSettings can replay them over the persisted snapshot (see above).
  if (!loadResolved) earlyPatch = { ...earlyPatch, ...patch };
  current = normalise({ ...current, ...patch });
  unwritten = { ...unwritten, ...patch };
  cacheAppearance(current);
  // Always notify listeners synchronously for instant UI updates.
  for (const listener of listeners) listener(current);
  // Persist on a short trailing debounce: rapid successive updates (e.g. the
  // equation-size slider firing once per step of a drag) coalesce into a
  // single write, staying well within chrome.storage.sync's write quotas
  // (MAX_WRITE_OPERATIONS_PER_MINUTE is only 120). A failed write is logged,
  // never thrown – the in-memory settings and the UI stay correct either way.
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, 400);
  return current;
}

/** Subscribe to settings changes. Returns an unsubscribe function. */
export function onSettingsChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
