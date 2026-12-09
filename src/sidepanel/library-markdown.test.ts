import { describe, it, expect } from 'vitest';
import type { LibraryEntry } from './library';
import { libraryMarkdown } from './library-markdown';

let next = 0;
function entry(fields: Partial<LibraryEntry> & Pick<LibraryEntry, 'name' | 'body'>): LibraryEntry {
  next += 1;
  return { id: `e${next}`, created: next, uses: 0, ...fields } as LibraryEntry;
}

describe('libraryMarkdown', () => {
  it('writes each formula as a heading over display maths, A–Z', () => {
    const markdown = libraryMarkdown(
      [
        entry({ name: 'Pythagoras', body: 'a^2+b^2=c^2' }),
        entry({ name: 'Euler', body: 'e^{i\\pi}+1=0' }),
      ],
      true,
    );
    expect(markdown).toBe(
      [
        '# Formulae',
        '',
        '## Euler',
        '',
        '$$',
        'e^{i\\pi}+1=0',
        '$$',
        '',
        '## Pythagoras',
        '',
        '$$',
        'a^2+b^2=c^2',
        '$$',
        '',
      ].join('\n'),
    );
  });

  it('groups by category, A–Z, with uncategorised formulae last', () => {
    const markdown = libraryMarkdown(
      [
        entry({ name: 'Loose', body: 'x' }),
        entry({ name: 'Sine rule', body: 'a', category: 'Trigonometry' }),
        entry({ name: 'Area', body: 'b', category: ' algebra ' }),
        entry({ name: 'Cosine rule', body: 'c', category: 'trigonometry' }),
      ],
      true,
    );
    const headings = markdown.split('\n').filter((line) => line.startsWith('#'));
    expect(headings).toEqual([
      '# Formulae',
      '## algebra',
      '### Area',
      '## Trigonometry',
      '### Cosine rule',
      '### Sine rule',
      '## Uncategorised',
      '### Loose',
    ]);
  });

  it('keeps maths in a name as inline maths and escapes the rest', () => {
    const markdown = libraryMarkdown(
      [entry({ name: 'Area of a circle $\\pi r^2$ costs \\$5 *roughly*', body: '\\pi r^2' })],
      true,
    );
    expect(markdown).toContain('## Area of a circle $\\pi r^2$ costs \\$5 \\*roughly\\*\n');
  });

  it('boxes empty slots, tidies brackets as copying does and never breaks the block', () => {
    const body = '\\left(\\placeholder{}+1\\right)\n\n=\\placeholder[a]{}';
    expect(libraryMarkdown([entry({ name: 'Slots', body })], true)).toContain(
      '$$\n(\\square +1)\n=\\square\n$$',
    );
    expect(libraryMarkdown([entry({ name: 'Slots', body })], false)).toContain(
      '$$\n\\left(\\square +1\\right)\n=\\square\n$$',
    );
  });

  it('names an unnamed formula', () => {
    expect(libraryMarkdown([entry({ name: '  ', body: 'x' })], true)).toContain('## Untitled formula\n');
  });
});
