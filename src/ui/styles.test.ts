import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The panel stylesheet with comments removed, so only rules remain. */
const css = readFileSync(join(__dirname, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('panel stylesheet', () => {
  it('sets no interface text in italic; maths variables take theirs from MathLive', () => {
    const lines = css.split('\n').filter((line) => /font-style:\s*(italic|oblique)/.test(line));
    expect(lines).toEqual([]);
  });
});
