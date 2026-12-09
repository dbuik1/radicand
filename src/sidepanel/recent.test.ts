import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { RecentSymbol } from './recent';

const symbol = (n: number): RecentSymbol => ({ glyph: `g${n}`, label: `Symbol ${n}`, latex: `\\s${n}` });

type ChangeListener = (changes: Record<string, { newValue?: unknown }>, area: string) => void;

/** A chrome.storage.local holding `stored`, with an onChanged the test can fire. */
function fakeStorage(stored: Record<string, unknown> = {}) {
  const listeners: ChangeListener[] = [];
  const set = vi.fn(async (items: Record<string, unknown>) => {
    Object.assign(stored, items);
  });
  vi.stubGlobal('chrome', {
    storage: {
      local: { get: vi.fn(async (key: string) => ({ [key]: stored[key] })), set },
      onChanged: { addListener: (listener: ChangeListener) => listeners.push(listener) },
    },
  });
  const emit = (newValue: unknown, area = 'local'): void => {
    for (const listener of listeners) listener({ recentSymbols: { newValue } }, area);
  };
  return { stored, set, emit };
}

async function freshRecent() {
  vi.resetModules();
  return import('./recent');
}

describe('recent symbols', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.stubGlobal('chrome', undefined);
  });

  it('keeps the fourteen most recent, newest first', async () => {
    const recent = await freshRecent();
    for (let n = 1; n <= 15; n++) recent.addRecent(symbol(n));
    const list = recent.getRecent();
    expect(list).toHaveLength(14);
    expect(list.map((item) => item.latex)).toEqual(
      Array.from({ length: 14 }, (_, i) => `\\s${15 - i}`),
    );
  });

  it('moves a symbol used again to the front instead of listing it twice', async () => {
    const recent = await freshRecent();
    recent.addRecent(symbol(1));
    recent.addRecent(symbol(2));
    recent.addRecent({ ...symbol(1), label: 'Renamed' });
    const list = recent.getRecent();
    expect(list.filter((item) => item.latex === '\\s1')).toHaveLength(1);
    expect(list[0]).toEqual({ ...symbol(1), label: 'Renamed' });
    expect(list[1]).toEqual(symbol(2));
  });

  it('tells listeners about each change until they unsubscribe', async () => {
    const recent = await freshRecent();
    const listener = vi.fn();
    const stop = recent.onRecentChange(listener);
    recent.addRecent(symbol(1));
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    recent.addRecent(symbol(2));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('saves each change to chrome.storage.local', async () => {
    const { set } = fakeStorage();
    const recent = await freshRecent();
    recent.addRecent(symbol(1));
    expect(set).toHaveBeenLastCalledWith({ recentSymbols: recent.getRecent() });
    expect(recent.getRecent()[0]).toEqual(symbol(1));
  });

  it('restores the stored list, dropping malformed rows and keeping at most fourteen', async () => {
    const rows = Array.from({ length: 16 }, (_, i) => symbol(i + 1));
    fakeStorage({ recentSymbols: [null, { glyph: 'x', label: 'No LaTeX' }, 'junk', ...rows] });
    const recent = await freshRecent();
    const listener = vi.fn();
    recent.onRecentChange(listener);
    await recent.loadRecent();
    expect(recent.getRecent()).toEqual(rows.slice(0, 14));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps the starting set when the stored list holds nothing usable', async () => {
    fakeStorage({ recentSymbols: [{ glyph: 1 }] });
    const recent = await freshRecent();
    const before = recent.getRecent();
    await recent.loadRecent();
    expect(recent.getRecent()).toBe(before);
    expect(before.length).toBeGreaterThan(0);
  });

  it('follows another window’s change, ignoring its own echo and other areas', async () => {
    const { emit } = fakeStorage({ recentSymbols: [symbol(1)] });
    const recent = await freshRecent();
    await recent.loadRecent();
    const listener = vi.fn();
    recent.onRecentChange(listener);

    emit([symbol(1)]); // the list it already shows
    emit([symbol(9)], 'sync');
    expect(listener).not.toHaveBeenCalled();
    expect(recent.getRecent()).toEqual([symbol(1)]);

    emit([symbol(2), symbol(1)]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(recent.getRecent()).toEqual([symbol(2), symbol(1)]);
  });
});
