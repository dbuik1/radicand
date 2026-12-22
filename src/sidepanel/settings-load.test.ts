// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * Settings that could not be read must never be written over: the defaults
 * held in memory would replace the user's settings on every computer the
 * profile syncs to.
 */
type Changed = (changes: Record<string, { newValue: unknown }>, area: string) => void;

describe('settings: a stored record that cannot be read', () => {
  let changed: Changed | undefined;
  let set: ReturnType<typeof vi.fn>;
  let get: ReturnType<typeof vi.fn>;
  const problem = 'Your settings couldn’t be loaded. Close Radicand and open it again.';

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    changed = undefined;
    set = vi.fn(() => Promise.resolve());
    get = vi.fn(() => Promise.reject(new Error('IO error')));
    const area = { get, set, remove: vi.fn(() => Promise.resolve()) };
    vi.stubGlobal('chrome', {
      storage: {
        sync: area,
        local: area,
        onChanged: {
          addListener: (listener: Changed) => {
            changed = listener;
          },
        },
      },
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    document.body.innerHTML = '<div id="sr-status"></div><div id="sr-alert"></div>';
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('says so on screen and aloud, and never writes', async () => {
    const a11y = await import('./a11y');
    const shown: string[] = [];
    a11y.setResultDisplay((message, kind) => shown.push(`${kind}: ${message}`));
    const settings = await import('./settings');

    await expect(settings.loadSettings()).resolves.toEqual(settings.DEFAULT_SETTINGS);
    expect(shown).toEqual([`error: ${problem}`]);
    await vi.advanceTimersByTimeAsync(20);
    expect(document.getElementById('sr-alert')?.textContent).toBe(problem);

    await settings.updateSettings({ theme: 'dark' });
    expect(settings.getSettings().theme).toBe('dark');
    await vi.advanceTimersByTimeAsync(500);
    window.dispatchEvent(new Event('pagehide'));
    expect(set).not.toHaveBeenCalled();
  });

  it('keeps a change made while the read was in flight', async () => {
    const settings = await import('./settings');
    const loading = settings.loadSettings();
    await settings.updateSettings({ theme: 'dark' });
    await loading;
    expect(settings.getSettings().theme).toBe('dark');

    // A change after the read is not carried as a pre-load change: a stored
    // value from elsewhere replaces the settings, and only the changes not
    // yet written stay on top of it.
    await settings.updateSettings({ fontScale: 20 / 18 });
    changed!(
      { settings: { newValue: { ...settings.DEFAULT_SETTINGS, theme: 'light', equationScale: 2 } } },
      'sync',
    );
    expect(settings.getSettings()).toMatchObject({ equationScale: 2, theme: 'dark', fontScale: 20 / 18 });
  });

  it('writes again once a stored value has arrived from elsewhere', async () => {
    const settings = await import('./settings');
    await settings.loadSettings();
    expect(changed).toBeDefined();

    changed!({ settings: { newValue: { ...settings.DEFAULT_SETTINGS, equationScale: 2 } } }, 'sync');
    expect(settings.getSettings().equationScale).toBe(2);

    await settings.updateSettings({ theme: 'dark' });
    await vi.advanceTimersByTimeAsync(500);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0]![0].settings).toMatchObject({ theme: 'dark', equationScale: 2 });
  });
});
