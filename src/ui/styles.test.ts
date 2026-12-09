import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The panel stylesheet with comments removed, so only rules remain. */
const css = readFileSync(join(__dirname, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('panel stylesheet', () => {
  it('sets no interface text in italic; maths variables take theirs from MathLive', () => {
    // An @font-face block declares a face's own style; it sets no text.
    const rules = css.replace(/@font-face\s*\{[^}]*\}/g, '');
    const lines = rules.split('\n').filter((line) => /font-style:\s*(italic|oblique)/.test(line));
    expect(lines).toEqual([]);
  });

  it('ends every transition and animation at once under prefers-reduced-motion', () => {
    const block = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    expect(block).toMatch(/(^|[\s,])\*\s*,\s*\*::before\s*,\s*\*::after\s*\{/);
    expect(block).toMatch(/transition-duration:\s*0\.001ms\s*!important/);
    expect(block).toMatch(/animation-duration:\s*0\.001ms\s*!important/);
  });
});
