// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createSettingsView } from './settings-view';
import { getSettings, updateSettings } from './settings';

function voice(name: string, lang: string, localService = true, isDefault = false) {
  return { name, lang, localService, default: isDefault, voiceURI: `uri:${name}` } as SpeechSynthesisVoice;
}

/** Settings › Speech: the Voice select and the Speaking rate control. */
describe('voice and speaking rate settings', () => {
  let voices: SpeechSynthesisVoice[];
  let voicesChanged: (() => void)[];
  let view: HTMLElement;

  const announceVoices = (next: SpeechSynthesisVoice[]): void => {
    voices = next;
    for (const handler of voicesChanged) handler();
  };
  const voiceSelect = () => view.querySelector<HTMLSelectElement>('#set-voice')!;
  const optionTexts = () => Array.from(voiceSelect().options).map((o) => o.textContent);

  beforeEach(() => {
    voices = [];
    voicesChanged = [];
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-GB');
    vi.stubGlobal('speechSynthesis', {
      getVoices: () => voices,
      addEventListener: (_type: string, handler: () => void) => voicesChanged.push(handler),
      removeEventListener: () => undefined,
    });
    document.body.innerHTML = '';
    view = createSettingsView();
    document.body.appendChild(view);
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await updateSettings({ speechVoice: '', speechRate: 1 });
  });

  it('lists only local voices, filled in when the browser loads them', () => {
    expect(view.querySelector('label[for="set-voice"]')?.textContent).toBe('Voice');
    expect(optionTexts()).toEqual(['Automatic']);
    announceVoices([
      voice('Google UK English Female', 'en-GB', false),
      voice('Daniel', 'en-GB'),
      voice('Samantha', 'en-US'),
    ]);
    expect(optionTexts()).toEqual(['Automatic (Daniel)', 'Daniel', 'Samantha']);
    expect(voiceSelect().value).toBe('');
  });

  it('saves the chosen voice', () => {
    announceVoices([voice('Daniel', 'en-GB'), voice('Samantha', 'en-US')]);
    voiceSelect().value = 'uri:Samantha';
    voiceSelect().dispatchEvent(new Event('change', { bubbles: true }));
    expect(getSettings().speechVoice).toBe('uri:Samantha');
  });

  it('shows Automatic for a saved voice this computer lacks, and keeps it saved', async () => {
    await updateSettings({ speechVoice: 'uri:Karen' });
    announceVoices([voice('Daniel', 'en-GB')]);
    expect(voiceSelect().value).toBe('');
    expect(getSettings().speechVoice).toBe('uri:Karen');
  });

  it('says what to install when no voice runs on this computer', async () => {
    voices = [voice('Google US English', 'en-US', false)];
    document.body.innerHTML = '';
    view = createSettingsView();
    document.body.appendChild(view);
    const hint = view.querySelector<HTMLElement>('#set-voice-hint')!;
    await vi.waitFor(() => expect(hint.hidden).toBe(false));
    expect(hint.textContent).toBe("Add one in your system’s speech settings");
    expect(optionTexts()).toEqual(['No voice installed']);
    expect(voiceSelect().getAttribute('aria-describedby')).toBe('set-voice-hint');
    announceVoices([voice('Daniel', 'en-GB')]);
    expect(hint.hidden).toBe(true);
    expect(voiceSelect().hasAttribute('aria-describedby')).toBe(false);
  });

  it('sets the speaking rate from the slider or a typed number', () => {
    const number = view.querySelector<HTMLInputElement>('#speech-rate-number')!;
    const range = view.querySelector<HTMLInputElement>('#speech-rate-range')!;
    expect(view.querySelector('label[for="speech-rate-number"]')?.textContent).toBe('Speaking rate');
    expect(number.closest('details')?.querySelector('summary')?.textContent).toBe('Speech');
    expect(number.value).toBe('1.0');

    range.value = '1.5';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    expect(getSettings().speechRate).toBe(1.5);
    expect(number.value).toBe('1.5');

    number.value = '0.7';
    number.dispatchEvent(new Event('change', { bubbles: true }));
    expect(getSettings().speechRate).toBe(0.7);
    expect(range.value).toBe('0.7');
  });

  it('shows a message for a rate out of range and keeps the last good one', () => {
    const number = view.querySelector<HTMLInputElement>('#speech-rate-number')!;
    const error = view.querySelector<HTMLElement>('#speech-rate-error')!;
    number.value = '5';
    number.dispatchEvent(new Event('input', { bubbles: true }));
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe('Enter a rate between 0.5 and 2.');
    expect(number.getAttribute('aria-invalid')).toBe('true');
    expect(getSettings().speechRate).toBe(1);
    number.dispatchEvent(new Event('change', { bubbles: true }));
    expect(error.hidden).toBe(true);
    expect(getSettings().speechRate).toBe(2);
  });
});
