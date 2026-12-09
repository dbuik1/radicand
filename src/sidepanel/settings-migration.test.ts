import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { migrateSettingsRecord } from '../settings-storage';

/**
 * Until 1.2.0, `parts.symbols` hid the symbol palette only; since then it
 * hides every tab below the field, Library included. These are the records
 * each version saves for a user who hid the palette or the tabs.
 */
const SAVED_BY_1_1_0 = Object.freeze({
  displayFormat: 'latex',
  copyFormat: 'mathml',
  theme: 'dark',
  fontScale: 1,
  equationScale: 1,
  speechRuleSet: 'clearspeak',
  speechVerbosity: 'medium',
  commandDelay: 100,
  slashFraction: true,
  slashHintShown: true,
  autoFit: true,
  tidyBrackets: true,
  parts: {
    equationHeading: true,
    styleMenu: true,
    moreMenu: true,
    symbols: false,
    symbolSearch: true,
    symbolCategories: true,
    symbolSources: true,
    source: true,
    copy: true,
    speak: true,
    saveToLibrary: true,
  },
  defaultSurface: 'panel',
  sourceOpen: false,
  paletteCategory: 'Greek',
});

const SAVED_BY_1_2_0 = Object.freeze({
  ...SAVED_BY_1_1_0,
  parts: {
    equationHeading: true,
    symbols: false,
    symbolSearch: true,
    symbolCategories: true,
    source: true,
    copy: true,
    speak: true,
    saveToLibrary: true,
  },
});

async function loadFrom(record: unknown) {
  vi.resetModules();
  const area = {
    get: vi.fn(() => Promise.resolve({ settings: record })),
    set: vi.fn(() => Promise.resolve()),
    remove: vi.fn(() => Promise.resolve()),
  };
  vi.stubGlobal('chrome', {
    storage: { sync: area, local: area, onChanged: { addListener: () => {} } },
  });
  const settings = await import('./settings');
  return { loaded: await settings.loadSettings(), settings, area };
}

describe('settings saved by 1.1.0', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keep the palette hidden and the tabs shown', async () => {
    const { loaded } = await loadFrom(SAVED_BY_1_1_0);
    expect(loaded.parts).toMatchObject({ symbols: true, symbolSearch: false, symbolCategories: false });
    expect(loaded).toMatchObject({ theme: 'dark', paletteCategory: 'Greek' });
    expect(loaded.parts).not.toHaveProperty('moreMenu');
  });

  it('with the palette shown come through unchanged', async () => {
    const { loaded } = await loadFrom({ ...SAVED_BY_1_1_0, parts: { ...SAVED_BY_1_1_0.parts, symbols: true } });
    expect(loaded.parts).toMatchObject({ symbols: true, symbolSearch: true, symbolCategories: true });
  });

  it('are saved in the new shape, so a later choice to hide the tabs holds', async () => {
    const { settings, area } = await loadFrom(SAVED_BY_1_1_0);
    await settings.updateSettings({ parts: { ...settings.getSettings().parts, symbols: false } });
    await vi.advanceTimersByTimeAsync(500);
    const written = (area.set.mock.calls[0] as unknown as [{ settings: { parts: object } }])[0].settings;
    expect(written.parts).not.toHaveProperty('moreMenu');
    expect(migrateSettingsRecord(written)).toBe(written);
    expect(settings.getSettings().parts.symbols).toBe(false);
  });
});

describe('settings saved by 1.2.0', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keep the tabs hidden', async () => {
    const { loaded } = await loadFrom(SAVED_BY_1_2_0);
    expect(loaded.parts).toMatchObject({ symbols: false, symbolSearch: true, symbolCategories: true });
    expect(migrateSettingsRecord(SAVED_BY_1_2_0)).toBe(SAVED_BY_1_2_0);
  });
});

describe('settings from before the interface parts', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('read symbolsOpen as the palette, not the tabs', async () => {
    const { loaded } = await loadFrom({ theme: 'light', symbolsOpen: false });
    expect(loaded.parts).toMatchObject({ symbols: true, symbolSearch: false, symbolCategories: false });
    expect(loaded).not.toHaveProperty('symbolsOpen');
    expect((await loadFrom({ symbolsOpen: true })).loaded.parts.symbolSearch).toBe(true);
  });
});

describe('speech voice and rate', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('start at the automatic voice and normal speed for a record without them', async () => {
    const { loaded } = await loadFrom(SAVED_BY_1_2_0);
    expect(loaded).toMatchObject({ speechVoice: '', speechRate: 1 });
  });

  it('keep a saved voice and rate', async () => {
    const { loaded } = await loadFrom({ ...SAVED_BY_1_2_0, speechVoice: 'Daniel', speechRate: 1.7 });
    expect(loaded).toMatchObject({ speechVoice: 'Daniel', speechRate: 1.7 });
  });

  it('clamp a rate outside 0.5 to 2 and drop values of the wrong type', async () => {
    const fast = await loadFrom({ ...SAVED_BY_1_2_0, speechRate: 9 });
    expect(fast.loaded.speechRate).toBe(2);
    const slow = await loadFrom({ ...SAVED_BY_1_2_0, speechRate: 0.1 });
    expect(slow.loaded.speechRate).toBe(0.5);
    const wrong = await loadFrom({ ...SAVED_BY_1_2_0, speechRate: 'fast', speechVoice: 3 });
    expect(wrong.loaded).toMatchObject({ speechVoice: '', speechRate: 1 });
  });
});
