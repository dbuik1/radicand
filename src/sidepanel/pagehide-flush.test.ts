// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * Writes wait 400 ms so a burst of changes costs one write, which leaves a
 * change made just before the panel closes unwritten. The pagehide handler
 * in each store writes it at once; without it the change is lost.
 */
function fakeArea() {
  const stored = new Map<string, unknown>();
  return {
    stored,
    get: vi.fn(async (key: string) => ({ [key]: stored.get(key) })),
    set: vi.fn(async (items: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(items)) stored.set(key, JSON.parse(JSON.stringify(value)));
    }),
    remove: vi.fn(async () => {}),
  };
}

function stubChrome(area: ReturnType<typeof fakeArea>): void {
  vi.stubGlobal('chrome', {
    storage: { sync: area, local: area, onChanged: { addListener: () => {} } },
  });
}

describe('closing the panel inside the write delay', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await vi.runOnlyPendingTimersAsync();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('writes a settings change at once', async () => {
    const area = fakeArea();
    stubChrome(area);
    const settings = await import('./settings');
    await settings.loadSettings();

    await settings.updateSettings({ theme: 'dark' });
    await vi.advanceTimersByTimeAsync(100);
    expect(area.set).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('pagehide'));
    expect(area.set).toHaveBeenCalledTimes(1);
    expect(area.set.mock.calls[0]![0].settings).toMatchObject({ theme: 'dark' });
  });

  it('writes a new library entry at once', async () => {
    const area = fakeArea();
    stubChrome(area);
    const library = await import('./library');
    await library.loadLibrary();

    library.addLibraryEntry({ name: 'Kept', body: 'x^2' });
    await vi.advanceTimersByTimeAsync(100);
    expect(area.set).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('pagehide'));
    expect(area.set).toHaveBeenCalledTimes(1);
    const record = area.set.mock.calls[0]![0].library as { entries: { name: string }[] };
    expect(record.entries.map((entry) => entry.name)).toEqual(['Kept']);
  });

  it('writes nothing when no change is waiting', async () => {
    const area = fakeArea();
    stubChrome(area);
    const settings = await import('./settings');
    const library = await import('./library');
    await settings.loadSettings();
    await library.loadLibrary();

    window.dispatchEvent(new Event('pagehide'));
    expect(area.set).not.toHaveBeenCalled();
  });
});
