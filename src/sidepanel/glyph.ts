/**
 * Writing a symbol's character into an element drawn in the maths face.
 *
 * STIX Two Math has no subscript letters, so each one is drawn as its base
 * letter in a <sub>: the whole glyph then comes from one face rather than
 * part of it from a fallback font. scripts/math-font.mjs reads
 * SUBSCRIPT_LETTERS from this file, so the font subset holds the base
 * letters for every glyph drawn through writeGlyph.
 */

/** Subscript letters the maths face lacks, as the letters they lower. */
const SUBSCRIPT_LETTERS: Record<string, string> = {
  ₕ: 'h', ₖ: 'k', ₗ: 'l', ₘ: 'm', ₙ: 'n', ₚ: 'p', ₛ: 's', ₜ: 't',
};

/** Replace `target`'s content with `glyph`, every character in the maths face. */
export function writeGlyph(target: HTMLElement, glyph: string): void {
  target.replaceChildren();
  let run = '';
  for (const char of glyph) {
    const letter = SUBSCRIPT_LETTERS[char];
    if (letter === undefined) {
      run += char;
      continue;
    }
    if (run !== '') target.append(run);
    run = '';
    const sub = document.createElement('sub');
    sub.className = 'glyph-sub';
    sub.textContent = letter;
    target.append(sub);
  }
  if (run !== '') target.append(run);
}
