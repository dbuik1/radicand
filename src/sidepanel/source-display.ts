/**
 * How the Equation source box sets out the generated formats. MathLive
 * writes MathML as one unbroken line of tags and Typst with stray spaces;
 * the box shows both laid out for reading. The Copy button copies the
 * serialiser's own text, so nothing pasted elsewhere depends on this.
 */

/**
 * The invisible operators (function application, invisible times,
 * separator and plus). Shown as themselves they would leave an element that
 * looks empty, `<mo></mo>`, so the box writes them as references.
 */
const INVISIBLE = /[\u2061-\u2064]/gu;

/**
 * Numeric character references as the characters they stand for: the box
 * shows ± rather than &#177;. An invisible operator is the exception: it
 * is written as its reference, `&#x2062;`, whichever way it arrived. The
 * text stays well-formed MathML either way.
 */
function decodeReferences(text: string): string {
  return text
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (whole, code: string) => {
      const value = code[0] === 'x' || code[0] === 'X' ? parseInt(code.slice(1), 16) : Number(code);
      return Number.isFinite(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : whole;
    })
    .replace(INVISIBLE, (char) => `&#x${char.codePointAt(0)!.toString(16)};`);
}

/**
 * A start tag with more than one attribute, one attribute per line under
 * it, so a long value (the namespace URL) starts a line of its own rather
 * than wrapping in the middle.
 */
function splitAttributes(tag: string, pad: string): string {
  const parts = tag.match(/^<([^\s/>]+)((?:\s+[^\s=]+="[^"]*")*)\s*(\/?>)$/);
  if (!parts) return pad + tag;
  const [, name, rest = '', end] = parts;
  const attributes = rest.match(/[^\s=]+="[^"]*"/g) ?? [];
  if (attributes.length < 2) return pad + tag;
  const last = attributes.length - 1;
  return [
    `${pad}<${name}`,
    ...attributes.map((attribute, i) => `${pad}  ${attribute}${i === last ? end : ''}`),
  ].join('\n');
}

/**
 * MathML with one element per line, indented two spaces per level. An
 * element holding only text stays on one line (`<mi>x</mi>`), and a start
 * tag with several attributes gives each a line.
 */
export function prettyMathml(mathml: string): string {
  const tokens = mathml.match(/<[^>]+>|[^<]+/g) ?? [];
  const lines: string[] = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const pad = '  '.repeat(depth);
    if (token.startsWith('</')) {
      depth = Math.max(0, depth - 1);
      lines.push('  '.repeat(depth) + token);
    } else if (token.startsWith('<')) {
      const selfClosing = token.endsWith('/>') || token.startsWith('<?') || token.startsWith('<!');
      const text = tokens[i + 1];
      const close = tokens[i + 2];
      if (!selfClosing && text !== undefined && !text.startsWith('<') && close?.startsWith('</')) {
        lines.push(splitAttributes(token, pad) + decodeReferences(text) + close);
        i += 2;
      } else {
        lines.push(splitAttributes(token, pad));
        if (!selfClosing) depth++;
      }
    } else if (token.trim() !== '') {
      lines.push(pad + decodeReferences(token.trim()));
    }
  }
  return lines.join('\n');
}

/**
 * Typst with its spacing tidied: none inside brackets or around `^` and
 * `_`, one each side of a lone `=` and of a binary `+`, `-` or `/`, none
 * after a minus that opens a term or between a number and the letter it
 * multiplies. The space between two letters is kept – in Typst `a c` is a
 * product and `ac` one name.
 */
export function tidyTypst(typst: string): string {
  return typst
    .trim()
    .replace(/ {2,}/g, ' ')
    .replace(/([([{]) +/g, '$1')
    .replace(/ +([)\]}])/g, '$1')
    .replace(/ *([\^_]) */g, '$1')
    .replace(/(^|[^!<>:=]) *= *(?![=>])/g, '$1 = ')
    .replace(/(^|[([{=,] ?)- +(?=\S)/g, '$1-')
    // A number before a letter is a product with no space needed: `2a`.
    // After `^` or `_` the space ends the attachment, so it stays.
    .replace(/(^|[^\p{L}\p{N}^_.])(\p{N}+) (?=\p{L})/gu, '$1$2')
    // A binary operator follows a term: a letter, a digit or a closing
    // bracket. An arrow (`->`) or a comparison (`<=`) is not one.
    .replace(/([\p{L}\p{N})\]}]) *([-+/]) *(?![->=/\s])(?=\S)/gu, '$1 $2 ')
    .trim();
}

/**
 * Nemeth braille with the places a line may break marked by zero-width
 * spaces: after each blank cell, after a radical's termination indicator
 * (⠻) and before a fraction line (⠌), so a long fraction breaks between
 * its parts rather than at whichever cell meets the edge. Braille cells
 * are letters to the line breaker, which otherwise breaks a run of them
 * anywhere. The Copy button copies the text without the marks.
 */
export function brailleBreaks(braille: string): string {
  return braille.replace(/\u2800(?!$)|\u283b(?=[^\u2800])|(?<=[^\u2800\u2838\u2820\u283b])(?=\u280c)/gu, (cell) => `${cell}\u200b`);
}
