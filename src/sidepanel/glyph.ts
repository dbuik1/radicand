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

/** The ink size, as a share of the em, that a lone glyph is scaled towards. */
const INK_TARGET = 0.73;
/** How far a glyph may be scaled, so a dot stays a dot and a large operator stays large. */
const INK_SCALE_MIN = 0.7;
const INK_SCALE_MAX = 1.25;

let inkCanvas: CanvasRenderingContext2D | null | undefined;

/**
 * Scale `target`'s lone glyph so its ink is near one size: the maths face
 * draws ∀ at cap height and ⋁ at large-operator height, so a row of tiles
 * at one font size still looks uneven. The ink is measured once the face
 * has loaded; where it cannot be measured the glyph keeps its own size.
 */
export function evenGlyphSize(target: HTMLElement, glyph: string): void {
  if ([...glyph].length !== 1 || typeof document.fonts?.load !== 'function') return;
  const font = "100px 'STIX Two Math'";
  void document.fonts.load(font, glyph).then(() => {
    inkCanvas ??= document.createElement('canvas').getContext('2d');
    if (!inkCanvas) return;
    inkCanvas.font = font;
    const ink = inkCanvas.measureText(glyph);
    const height = ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent;
    const width = ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight;
    const size = Math.max(height, width) / 100;
    if (!(size > 0)) return;
    const scale = Math.min(INK_SCALE_MAX, Math.max(INK_SCALE_MIN, INK_TARGET / size));
    target.style.setProperty('--glyph-scale', scale.toFixed(3));
  }, () => undefined);
}
