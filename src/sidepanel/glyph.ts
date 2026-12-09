/**
 * Writing a symbol's character into an element drawn in the maths face.
 *
 * STIX Two Math has no subscript letters, so each one is drawn as its base
 * letter in a <sub>: the whole glyph then comes from one face rather than
 * part of it from a fallback font. A small Greek letter is drawn as its
 * mathematical italic form, the shape the equation field gives it, so a key
 * shows what it inserts. scripts/math-font.mjs reads SUBSCRIPT_LETTERS and
 * ITALIC_LETTERS from this file, so the font subset holds the characters
 * every glyph drawn through writeGlyph turns into.
 */

/** Subscript letters the maths face lacks, as the letters they lower. */
const SUBSCRIPT_LETTERS: Record<string, string> = {
  ₕ: 'h', ₖ: 'k', ₗ: 'l', ₘ: 'm', ₙ: 'n', ₚ: 'p', ₛ: 's', ₜ: 't',
};

/** Small Greek letters, as the mathematical italic letters drawn for them. */
const ITALIC_LETTERS: Record<string, string> = {
  α: '𝛼', β: '𝛽', γ: '𝛾', δ: '𝛿', ε: '𝜀', ζ: '𝜁', η: '𝜂', θ: '𝜃',
  ι: '𝜄', κ: '𝜅', λ: '𝜆', μ: '𝜇', ν: '𝜈', ξ: '𝜉', ο: '𝜊', π: '𝜋',
  ρ: '𝜌', ς: '𝜍', σ: '𝜎', τ: '𝜏', υ: '𝜐', φ: '𝜑', χ: '𝜒', ψ: '𝜓',
  ω: '𝜔', ϵ: '𝜖', ϑ: '𝜗', ϰ: '𝜘', ϕ: '𝜙', ϱ: '𝜚', ϖ: '𝜛',
};

/** Replace `target`'s content with `glyph`, every character in the maths face. */
export function writeGlyph(target: HTMLElement, glyph: string): void {
  target.replaceChildren();
  let run = '';
  for (const char of glyph) {
    const letter = SUBSCRIPT_LETTERS[char];
    if (letter === undefined) {
      run += ITALIC_LETTERS[char] ?? char;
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
