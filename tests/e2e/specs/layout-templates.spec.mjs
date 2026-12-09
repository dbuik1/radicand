/**
 * The Cases and Aligned keys of the Layout category: each inserts an editable
 * grid whose cells Tab visits in reading order, and Ctrl+Enter adds a
 * row inside it like it does in a matrix. The LaTeX here must match the keys
 * in src/sidepanel/palette-categories.ts (palette.test.ts checks the pair).
 */
import { insertTemplate, latex, assertMatch, backspace } from '../helpers.mjs';

const CASES = '\\begin{cases}#?&#?\\\\#?&#?\\end{cases}';
const ALIGNED = '\\begin{aligned}#?&=#?\\\\&=#?\\end{aligned}';

const rowCount = (value) => (value.match(/\\\\/g) ?? []).length + 1;

async function typeCells(page, cells) {
  for (const [index, text] of cells.entries()) {
    if (index > 0) await page.keyboard.press('Tab');
    await page.keyboard.type(text);
  }
  await page.waitForTimeout(60);
}

export async function casesTemplateFillsByTab(page) {
  await insertTemplate(page, CASES);
  await typeCells(page, ['x', 'x>0', '0', 'x<0']);
  const value = await latex(page);
  assertMatch(value, /\\begin\{cases\}/, 'cases environment inserted');
  assertMatch(value, /x\s*&\s*x\s*>\s*0/, 'first row filled in order');
  assertMatch(value, /0\s*&\s*x\s*<\s*0/, 'second row filled in order');
  if (/placeholder/.test(value)) throw new Error(`a placeholder was left behind: ${value}`);
}

export async function ctrlEnterAddsCasesRow(page) {
  await insertTemplate(page, CASES);
  await page.keyboard.type('1');
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(60);
  const value = await latex(page);
  assertMatch(value, /\\begin\{cases\}/, 'still a cases environment');
  if (rowCount(value) !== 3) throw new Error(`expected 3 rows, got ${rowCount(value)}: ${value}`);
}

export async function alignedTemplateFillsByTab(page) {
  await insertTemplate(page, ALIGNED);
  // The second line's left cell is empty on purpose: Tab passes through it.
  await typeCells(page, ['y', '2x+2', '', '2(x+1)']);
  const value = await latex(page);
  assertMatch(value, /\\begin\{aligned\}/, 'aligned environment inserted');
  assertMatch(value, /y\s*&\s*=\s*2x\s*\+\s*2/, 'first line filled in order');
  assertMatch(value, /\\\\\s*&\s*=\s*2\\left\(x\s*\+\s*1\\right\)|\\\\\s*&\s*=\s*2\(x\s*\+\s*1\)/, 'second line filled');
}

export async function ctrlEnterAddsAlignedRow(page) {
  await insertTemplate(page, ALIGNED);
  await page.keyboard.type('y');
  await page.keyboard.press('Control+Enter');
  await page.waitForTimeout(60);
  const value = await latex(page);
  assertMatch(value, /\\begin\{aligned\}/, 'still an aligned environment');
  if (rowCount(value) !== 3) throw new Error(`expected 3 rows, got ${rowCount(value)}: ${value}`);
}

/**
 * Backspace from the last cell empties the grid without a press that changes
 * nothing. Aligned's = signs are content, so it is cleared from the end: a
 * caret at the grid's start has only content to its right, as at the start of
 * any field.
 */
async function clearsWithoutSticking(page, template, cells) {
  await insertTemplate(page, template);
  await typeCells(page, cells);
  let previous = await latex(page);
  let previousPosition = await page.evaluate(() => window.__mf.position);
  for (let i = 0; i < 30; i++) {
    await backspace(page);
    const current = await latex(page);
    const position = await page.evaluate(() => window.__mf.position);
    if (current === '') return;
    if (current === previous && position === previousPosition) {
      throw new Error(`stuck at ${JSON.stringify(current)} after ${i + 1} presses`);
    }
    previous = current;
    previousPosition = position;
  }
  throw new Error(`${template} did not clear within 30 presses`);
}

export async function casesClearsByBackspace(page) {
  await clearsWithoutSticking(page, CASES, ['1', '2', '3', '4']);
}

export async function alignedClearsByBackspace(page) {
  await clearsWithoutSticking(page, ALIGNED, ['y', '1', '', '2']);
}
