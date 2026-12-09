// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import coverage from '../assets/fonts/STIXTwoMath-subset.json';
import symbolIndex from '../assets/symbol-index.json';
import { writeGlyph } from './glyph';
import { createOption } from './symbol-list';

const held = new Set(coverage.codepoints);
const hex = (char: string): string =>
  `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;

/** Characters in `element`'s text that the bundled maths face cannot draw. */
function undrawable(element: Element): string[] {
  return [...(element.textContent ?? '')].filter(
    (char) => !(/\p{Zs}/u.test(char) && char !== ' ') && !held.has(hex(char)),
  );
}

describe('writeGlyph', () => {
  it('lowers each subscript letter the maths face lacks', () => {
    const target = document.createElement('span');
    writeGlyph(target, 'xⁿₘ');
    expect(target.innerHTML).toBe('xⁿ<sub class="glyph-sub">m</sub>');
  });

  it('leaves every other character as text', () => {
    const target = document.createElement('span');
    target.textContent = 'old';
    writeGlyph(target, 'x₁∑');
    expect(target.innerHTML).toBe('x₁∑');
  });
});

describe('symbol list rows', () => {
  it('draw every symbol-index glyph wholly in the bundled maths face', () => {
    const missing = new Map<string, string[]>();
    for (const [index, entry] of symbolIndex.entries.entries()) {
      const option = createOption({ id: `o${index}`, label: entry.c, glyph: entry.u });
      const glyph = option.querySelector('.symbol-list__glyph')!;
      const lacking = undrawable(glyph);
      if (lacking.length > 0) missing.set(entry.u, lacking.map(hex));
    }
    expect(Object.fromEntries(missing)).toEqual({});
  });
});
