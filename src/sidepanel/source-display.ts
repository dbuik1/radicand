/**
 * How the Equation source box sets out the generated formats. MathLive
 * writes MathML as one unbroken line of tags and Typst with stray spaces;
 * the box shows both laid out for reading. The Copy button copies the
 * serialiser's own text, so nothing pasted elsewhere depends on this.
 */

/**
 * Numeric character references as the characters they stand for: the box
 * shows ± rather than &#177;, and an invisible times as the invisible
 * character it is. The text stays well-formed MathML either way.
 */
function decodeReferences(text: string): string {
  return text.replace(/&#(x[0-9a-f]+|\d+);/gi, (whole, code: string) => {
    const value = code[0] === 'x' || code[0] === 'X' ? parseInt(code.slice(1), 16) : Number(code);
    return Number.isFinite(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : whole;
  });
}

/**
 * MathML with one element per line, indented two spaces per level. An
 * element holding only text stays on one line (`<mi>x</mi>`).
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
        lines.push(pad + token + decodeReferences(text) + close);
        i += 2;
      } else {
        lines.push(pad + token);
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
 * `_`, one each side of a lone `=`, none after an opening minus. The space
 * between two letters is kept – in Typst `a c` is a product and `ac` one
 * name.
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
    .trim();
}
