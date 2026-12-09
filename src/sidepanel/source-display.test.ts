import { describe, expect, it } from 'vitest';
import { brailleBreaks, prettyMathml, tidyTypst } from './source-display';

describe('prettyMathml', () => {
  it('puts one element on each line, indented by depth', () => {
    expect(prettyMathml('<math display="block"><mrow><mi>x</mi><mo>=</mo><mn>2</mn></mrow></math>')).toBe(
      ['<math display="block">', '  <mrow>', '    <mi>x</mi>', '    <mo>=</mo>', '    <mn>2</mn>', '  </mrow>', '</math>'].join(
        '\n',
      ),
    );
  });

  it('shows references as their characters, and invisible operators as references', () => {
    expect(prettyMathml('<mrow><mo>&#177;</mo><mo>&#8290;</mo><mo>\u2061</mo></mrow>')).toBe(
      ['<mrow>', '  <mo>±</mo>', '  <mo>&#x2062;</mo>', '  <mo>&#x2061;</mo>', '</mrow>'].join('\n'),
    );
  });

  it('gives each attribute of a many-attribute tag its own line', () => {
    expect(prettyMathml('<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mi>x</mi></math>')).toBe(
      ['<math', '  xmlns="http://www.w3.org/1998/Math/MathML"', '  display="block">', '  <mi>x</mi>', '</math>'].join(
        '\n',
      ),
    );
  });
});

describe('tidyTypst', () => {
  it('tidies the spacing MathLive leaves', () => {
    expect(tidyTypst(' x =(- b plus.minus sqrt( b ^2-4 a c ))/(2 a )')).toBe(
      'x = (-b plus.minus sqrt(b^2 - 4a c)) / (2a)',
    );
  });

  it('keeps comparison operators and arrows whole', () => {
    expect(tidyTypst('a <= b != c')).toBe('a <= b != c');
    expect(tidyTypst('a -> b')).toBe('a -> b');
  });

  it('keeps the space that ends an attachment', () => {
    expect(tidyTypst('x_1 a+b^(n-1)')).toBe('x_1 a + b^(n - 1)');
  });
});

describe('brailleBreaks', () => {
  it('marks breaks after blank cells and between the parts of a fraction', () => {
    expect(brailleBreaks('⠭⠀⠨⠅⠀⠹⠜⠃⠻⠌⠆⠼')).toBe('⠭⠀\u200b⠨⠅⠀\u200b⠹⠜⠃⠻\u200b⠌⠆⠼');
  });
});
