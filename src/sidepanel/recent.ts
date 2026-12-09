/**
 * Recently-used symbols for the palette's Recent category.
 *
 * This is a small palette convenience (a list of symbol descriptors), not an
 * equation history – it stores no equations the user has authored, only which
 * palette symbols were last used. It is persisted to `chrome.storage.local`
 * (best effort; falls back to in-memory) so the Recent category stays useful
 * across sessions.
 */
import { hasChromeStorage } from '../settings-storage';

export interface RecentSymbol {
  glyph: string;
  label: string;
  latex: string;
}

const STORAGE_KEY = 'recentSymbols';
/* Two full rows of seven at the panel's usual width, so the grid never
   ends on a lone key once the list is full. */
const MAX = 14;

/** A starting set, so Recent is useful before any symbol is used: as many
 * as fill the list, so it starts as two full rows. */
const SEED: RecentSymbol[] = [
  { glyph: '½', label: 'Fraction', latex: '\\frac{#?}{#?}' },
  { glyph: '√', label: 'Square root', latex: '\\sqrt{#?}' },
  { glyph: 'xⁿ', label: 'Superscript (power)', latex: '#?^{#?}' },
  { glyph: 'xₙ', label: 'Subscript', latex: '#?_{#?}' },
  { glyph: 'π', label: 'Greek small letter pi', latex: '\\pi' },
  { glyph: '×', label: 'Multiplication sign', latex: '\\times' },
  { glyph: '≤', label: 'Less than or equal to', latex: '\\le' },
  { glyph: '≥', label: 'Greater than or equal to', latex: '\\ge' },
  { glyph: '±', label: 'Plus-minus sign', latex: '\\pm' },
  { glyph: '÷', label: 'Division sign', latex: '\\div' },
  { glyph: '≠', label: 'Not equal to', latex: '\\neq' },
  { glyph: '≈', label: 'Almost equal to', latex: '\\approx' },
  { glyph: '∞', label: 'Infinity', latex: '\\infty' },
  { glyph: 'θ', label: 'Greek small letter theta', latex: '\\theta' },
];

let recent: RecentSymbol[] = [...SEED];
let loaded = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** Current recently-used symbols, most-recent first. */
export function getRecent(): RecentSymbol[] {
  return recent;
}

/** Subscribe to changes (e.g. to rebuild the Recent panel). */
export function onRecentChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Record a symbol as just used: move it to the front, dedupe, cap the list. */
export function addRecent(item: RecentSymbol): void {
  const entry: RecentSymbol = {
    glyph: item.glyph,
    label: item.label,
    latex: item.latex,
  };
  recent = [entry, ...recent.filter((r) => r.latex !== entry.latex)].slice(0, MAX);
  notify();
  if (hasChromeStorage()) {
    void chrome.storage.local.set({ [STORAGE_KEY]: recent });
  }
}

/** The stored list's usable symbols, or null when it holds none. */
function parseStored(value: unknown): RecentSymbol[] | null {
  if (!Array.isArray(value)) return null;
  const parsed = value
    .filter(
      (v): v is RecentSymbol =>
        !!v &&
        typeof v.glyph === 'string' &&
        typeof v.label === 'string' &&
        typeof v.latex === 'string',
    )
    .slice(0, MAX);
  return parsed.length > 0 ? parsed : null;
}

/**
 * Load persisted recents once, then follow the list as other windows change
 * it. Notifies listeners whenever the list changes.
 */
export async function loadRecent(): Promise<void> {
  if (loaded || !hasChromeStorage()) {
    loaded = true;
    return;
  }
  loaded = true;
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    const value = parseStored(stored[STORAGE_KEY]);
    if (value) {
      recent = value;
      notify();
    }
  } catch (error) {
    console.error('Failed to load recent symbols:', error);
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[STORAGE_KEY]) return;
    const value = parseStored(changes[STORAGE_KEY].newValue);
    // This window's own write comes back unchanged and needs no redraw.
    if (!value || JSON.stringify(value) === JSON.stringify(recent)) return;
    recent = value;
    notify();
  });
}
