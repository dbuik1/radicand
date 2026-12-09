// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { SpeechEvent } from './speech';
import type { EditorController } from './editor';

const speechListeners: ((event: SpeechEvent) => void)[] = [];
vi.mock('./speech', () => ({
  onSpeakingChange: () => () => {},
  onSpeechStyleChange: () => () => {},
  onSpeechEvent: (listener: (event: SpeechEvent) => void) => {
    speechListeners.push(listener);
    return () => {};
  },
  speakAloud: () => Promise.resolve(''),
  stopSpeaking: () => {},
  warmUpSpeech: () => {},
}));

const { createActionsBar } = await import('./actions-bar');
const { createLibraryCapture } = await import('./library-capture');

function stubEditor(empty: boolean): EditorController {
  return {
    element: {} as never,
    getValue: () => '',
    getLatex: () => '',
    getSpokenText: () => '',
    setLatex: () => {},
    insert: () => {},
    insertEntry: () => false,
    isEmpty: () => empty,
    focus: () => {},
    onChange: () => () => {},
    setAutoBoxEnabled: () => {},
  };
}

/** Each failure is on screen in the result line and interrupts in the live region. */
describe('failures beside the equation', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="sr-status"></div><div id="sr-alert"></div>';
    speechListeners.length = 0;
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      fn(0);
      return 0;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const line = (): HTMLElement => document.querySelector<HTMLElement>('.actions-bar__status')!;
  const alert = (): string | null => document.getElementById('sr-alert')!.textContent;

  it('shows and speaks why Read aloud has nothing to read', () => {
    document.body.appendChild(createActionsBar(stubEditor(true)));
    document.querySelector<HTMLButtonElement>('.actions-bar > button.btn--secondary')!.click();
    expect(line().textContent).toBe('Nothing to read. The equation is empty.');
    expect(line().hidden).toBe(false);
    expect(alert()).toBe('Nothing to read. The equation is empty.');
  });

  it('shows and speaks what to check when speech cannot play', () => {
    document.body.appendChild(createActionsBar(stubEditor(false)));
    for (const listener of speechListeners) listener('error');
    const message = 'Speech could not play. Check that sound is on and a voice is installed.';
    expect(line().textContent).toBe(message);
    expect(line().classList.contains('actions-bar__status--error')).toBe(true);
    expect(alert()).toBe(message);
  });

  it('shows and speaks what to install when no voice runs on this computer', () => {
    document.body.appendChild(createActionsBar(stubEditor(false)));
    for (const listener of speechListeners) listener('no-voice');
    const message = "No voice installed. Add one in your system's speech settings.";
    expect(line().textContent).toBe(message);
    expect(line().classList.contains('actions-bar__status--error')).toBe(true);
    expect(alert()).toBe(message);
  });

  it('shows and speaks why Save to library has nothing to save', () => {
    document.body.appendChild(createActionsBar(stubEditor(true)));
    const host = { show: () => document.createElement('div'), hide: () => {} };
    createLibraryCapture(stubEditor(true), host).open();
    expect(line().textContent).toBe('Nothing to save. The equation is empty.');
    expect(alert()).toBe('Nothing to save. The equation is empty.');
  });
});
