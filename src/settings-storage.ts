/**
 * The chrome.storage location of the persisted settings – shared between the
 * side panel (sidepanel/settings.ts) and the service worker (background.ts).
 * The two are bundled separately, so this tiny module keeps them from
 * re-implementing (and drifting on) the key and area choice. It also holds
 * the one availability guard every persisting module uses, so the rule for
 * "no chrome.storage here – keep the data in memory" is stated once.
 */

export const SETTINGS_STORAGE_KEY = 'settings';

/**
 * Whether `chrome.storage.<area>` exists in this context. It is absent in
 * unit tests and a plain `vite preview`, where every store falls back to
 * memory.
 */
export function hasChromeStorage(area: 'sync' | 'local' = 'local'): boolean {
  return typeof chrome !== 'undefined' && !!chrome.storage?.[area];
}

/** Whether getSettingsStorageArea() has an area to return. */
export function hasSettingsStorage(): boolean {
  return hasChromeStorage('sync') || hasChromeStorage('local');
}

/** The storage area settings live in: sync (preferred) or local (fallback). */
export function getSettingsStorageArea(): chrome.storage.StorageArea {
  return chrome.storage.sync || chrome.storage.local;
}

/**
 * Part keys that only versions before 1.2.0 wrote. Those versions wrote
 * every part key on each save and later versions never write these, so a
 * stored record that holds one, or that has only the pre-`parts`
 * `symbolsOpen` flag, was last saved by an older version.
 */
const OLD_PART_KEYS = ['styleMenu', 'moreMenu', 'symbolSources'];

/**
 * Bring a stored settings record from before 1.2.0 into the current shape.
 *
 * There, `parts.symbols` (and `symbolsOpen` before it) hid the symbol
 * palette only; now it hides every tab below the field, Library included. A
 * user who hid the palette keeps it hidden through the symbol search and
 * keys flags, and keeps the tabs. The old keys are dropped, so the first
 * save from this version removes what marks the record as old and the remap
 * never runs over a choice made since. Any other record comes back as is.
 */
export function migrateSettingsRecord(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object') return raw;
  const { symbolsOpen, ...record } = raw as Record<string, unknown>;
  const stored = record.parts;
  const parts =
    stored !== null && typeof stored === 'object' ? { ...(stored as Record<string, unknown>) } : undefined;
  const oldParts = parts !== undefined && OLD_PART_KEYS.some((key) => key in parts);
  const preParts = typeof parts?.symbols !== 'boolean' && typeof symbolsOpen === 'boolean';
  if (!oldParts && !preParts) return raw;

  const next = { ...(parts ?? {}) };
  for (const key of OLD_PART_KEYS) delete next[key];
  const paletteShown = preParts ? symbolsOpen : next.symbols;
  if (paletteShown === false) {
    next.symbols = true;
    next.symbolSearch = false;
    next.symbolCategories = false;
  } else if (preParts) {
    next.symbols = true;
  }
  return { ...record, parts: next };
}
