import { describe, it, expect } from 'vitest';
import { automaticVoice, chooseVoice, offeredVoices } from './voices';

function voice(name: string, lang: string, localService = true, isDefault = false) {
  return { name, lang, localService, default: isDefault, voiceURI: `uri:${name}` } as SpeechSynthesisVoice;
}

const daniel = voice('Daniel', 'en-GB');
const samantha = voice('Samantha', 'en-US');
const anna = voice('Anna', 'de-DE', true, true);
const googleUk = voice('Google UK English Male', 'en-GB', false, true);

describe('offeredVoices', () => {
  it('lists local English voices by name and leaves remote ones out', () => {
    expect(offeredVoices([googleUk, samantha, anna, daniel])).toEqual([daniel, samantha]);
  });

  it('lists every local voice when none is English', () => {
    const thomas = voice('Thomas', 'fr-FR');
    expect(offeredVoices([thomas, anna, googleUk])).toEqual([anna, thomas]);
  });

  it('lists nothing when every voice is remote', () => {
    expect(offeredVoices([googleUk])).toEqual([]);
  });
});

describe('automaticVoice', () => {
  it("matches the browser's English", () => {
    expect(automaticVoice([daniel, samantha], 'en-US')).toBe(samantha);
    expect(automaticVoice([samantha, daniel], 'en-GB')).toBe(daniel);
    expect(automaticVoice([samantha, daniel], 'en_gb')).toBe(daniel);
  });

  it('prefers the system default among voices of the same language', () => {
    const kate = voice('Kate', 'en-GB', true, true);
    expect(automaticVoice([daniel, kate], 'en-GB')).toBe(kate);
  });

  it('falls back to an English voice for a browser in another language', () => {
    expect(automaticVoice([anna, samantha, daniel], 'de-DE')).toBe(daniel);
    expect(automaticVoice([anna, samantha], 'de-DE')).toBe(samantha);
  });

  it('uses the system default local voice when none is English', () => {
    expect(automaticVoice([voice('Thomas', 'fr-FR'), anna], 'en-GB')).toBe(anna);
  });

  it('never picks a remote voice, even the default one', () => {
    expect(automaticVoice([googleUk], 'en-GB')).toBeNull();
    expect(automaticVoice([googleUk, samantha], 'en-GB')).toBe(samantha);
  });
});

describe('chooseVoice', () => {
  it('uses the chosen local voice', () => {
    expect(chooseVoice([daniel, samantha], 'uri:Samantha', 'en-GB')).toBe(samantha);
  });

  it('falls back to the automatic voice when the chosen one is missing or remote', () => {
    expect(chooseVoice([daniel], 'uri:Samantha', 'en-GB')).toBe(daniel);
    expect(chooseVoice([googleUk, daniel], googleUk.voiceURI, 'en-GB')).toBe(daniel);
  });
});
