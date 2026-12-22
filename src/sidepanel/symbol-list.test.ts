import { describe, expect, it } from 'vitest';
import { shownCommand } from './symbol-list';

describe('shownCommand', () => {
  it('shows a template by the command it starts with', () => {
    expect(shownCommand('\\int_{#?}^{#?}')).toBe('\\int');
    expect(shownCommand('\\begin{cases}#?&#?\\\\#?&#?\\end{cases}')).toBe('\\begin{cases}');
    expect(shownCommand('\\left\\lVert#?\\right\\rVert')).toBe('\\left\\lVert \\right\\rVert');
  });

  it('shows a template with no command without its placeholders', () => {
    expect(shownCommand('#?^{#?}')).toBe('^');
  });

  it('leaves a plain command as it is', () => {
    expect(shownCommand('\\alpha')).toBe('\\alpha');
  });
});
