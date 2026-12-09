import { describe, expect, it } from 'vitest';
import { prettyMathml, tidyTypst } from './source-display';

describe('prettyMathml', () => {
  it('puts one element on each line, indented by depth', () => {
    expect(prettyMathml('<math display="block"><mrow><mi>x</mi><mo>=</mo><mn>2</mn></mrow></math>')).toBe(
      ['<math display="block">', '  <mrow>', '    <mi>x</mi>', '    <mo>=</mo>', '    <mn>2</mn>', '  </mrow>', '</math>'].join(
        '\n',
      ),
    );
  });

  it('shows references as their characters', () => {
    expect(prettyMathml('<mrow><mo>&#177;</mo><mo>&#8290;</mo></mrow>')).toBe(
      ['<mrow>', '  <mo>±</mo>', '  <mo>\u2062</mo>', '</mrow>'].join('\n'),
    );
  });
});

describe('tidyTypst', () => {
  it('tidies the spacing MathLive leaves', () => {
    expect(tidyTypst(' x =(- b plus.minus sqrt( b ^2-4 a c ))/(2 a )')).toBe(
      'x = (-b plus.minus sqrt(b^2-4 a c))/(2 a)',
    );
  });

  it('keeps comparison operators whole', () => {
    expect(tidyTypst('a <= b != c')).toBe('a <= b != c');
  });
});
