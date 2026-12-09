import { insertTemplate, backspace, latex, assertEqual, fieldTakesKeys } from '../helpers.mjs';

const PH = '\\placeholder{}';

export async function integralPeelsOneLimitPerPress(page) {
  await insertTemplate(page, '\\int_{#?}^{#?}');
  assertEqual(await latex(page), `\\int_{${PH}}^{${PH}}`, 'after insert');
  await backspace(page);
  assertEqual(await latex(page), `\\int^{${PH}}`, 'bs1 peels focused (bottom) limit');
  await backspace(page);
  assertEqual(await latex(page), '\\int', 'bs2 peels top limit');
  await backspace(page);
  assertEqual(await latex(page), '', 'bs3 removes bare operator');
}

/** Backspace peels whichever limit has focus: Tab to the top limit and it goes first. */
export async function integralPeelsTheTabbedToTopLimitFirst(page) {
  await insertTemplate(page, '\\int_{#?}^{#?}');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(30);
  await backspace(page);
  assertEqual(await latex(page), `\\int_{${PH}}`, 'bs1 peels the focused top limit');
  await backspace(page);
  assertEqual(await latex(page), '\\int', 'bs2 peels the bottom limit');
}

export async function sumPeelsLikeIntegral(page) {
  await insertTemplate(page, '\\sum_{#?}^{#?}');
  await backspace(page);
  assertEqual(await latex(page), `\\sum^{${PH}}`, 'sum bs1');
  await backspace(page);
  assertEqual(await latex(page), '\\sum', 'sum bs2');
  await backspace(page);
  assertEqual(await latex(page), '', 'sum bs3');
}

export async function fractionAndRootDeleteWhole(page) {
  await insertTemplate(page, '\\frac{#?}{#?}');
  await backspace(page);
  assertEqual(await latex(page), '', 'empty fraction deletes whole');
  await insertTemplate(page, '\\sqrt{#?}');
  await backspace(page);
  assertEqual(await latex(page), '', 'empty sqrt deletes whole');
}

export async function integralWithSurroundingContentDeletesInOrder(page) {
  await page.evaluate(() => {
    const mf = window.__mf;
    mf.setValue('x+');
    mf.focus();
    mf.position = mf.lastOffset;
    window.__editor.insert('\\int_{#?}^{#?}');
  });
  await page.waitForTimeout(40);
  await backspace(page);
  assertEqual(await latex(page), `x+\\int^{${PH}}`, 'x+int bs1');
  await backspace(page);
  assertEqual(await latex(page), 'x+\\int', 'x+int bs2');
  await backspace(page);
  assertEqual(await latex(page), 'x+', 'x+int bs3 removes operator, not the +');
  await backspace(page);
  assertEqual(await latex(page), 'x', 'x+int bs4');
  await backspace(page);
  assertEqual(await latex(page), '', 'x+int bs5');
}

export async function filledStructuresArePreserved(page) {
  await insertTemplate(page, '\\frac{#?}{#?}');
  await page.keyboard.type('1');
  await page.keyboard.press('Tab');
  await page.keyboard.type('2');
  await page.waitForTimeout(30);
  assertEqual(await latex(page), '\\frac12', 'filled fraction');
  await backspace(page);
  assertEqual(await latex(page), '\\frac{1}{}', 'bs trims denominator only');
}

/**
 * Modified Backspaces are MathLive's own word and group deletions: the
 * structure-aware handler must leave them alone rather than turn them into
 * a one-step delete or a limit peel.
 */
async function pressOn(page, value, key) {
  await page.evaluate((v) => {
    const mf = window.__mf;
    mf.setValue(v);
    mf.focus();
    mf.position = mf.lastOffset;
  }, value);
  await fieldTakesKeys(page);
  await page.keyboard.press(key);
  await page.waitForTimeout(40);
  return latex(page);
}

/** The key that is not ControlOrMeta on this platform: Meta, or Control on a Mac. */
const OTHER_MODIFIER = process.platform === 'darwin' ? 'Control' : 'Meta';

export async function modifiedBackspaceStaysWithMathLive(page) {
  // MathLive's ctrl+Backspace (Cmd on a Mac) deletes to the start of the group.
  assertEqual(await pressOn(page, 'abc+xyz', 'ControlOrMeta+Backspace'), '', 'Ctrl+Backspace deletes to the group start');
  // Alt+Backspace deletes the previous word.
  assertEqual(await pressOn(page, 'abc+xyz', 'Alt+Backspace'), 'abc+', 'Alt+Backspace deletes the previous word');
  // Whatever the other modifier does natively, it is not a one-character delete.
  const other = await pressOn(page, 'abc+xyz', `${OTHER_MODIFIER}+Backspace`);
  if (other === 'abc+xy') throw new Error(`${OTHER_MODIFIER}+Backspace became a plain one-character delete`);
}

export async function modifiedBackspaceNeverPeelsALimit(page) {
  for (const key of ['ControlOrMeta+Backspace', 'Alt+Backspace', `${OTHER_MODIFIER}+Backspace`]) {
    await insertTemplate(page, '\\int_{#?}^{#?}');
    await page.keyboard.press(key);
    await page.waitForTimeout(40);
    const value = await latex(page);
    if (value === `\\int^{${PH}}`) throw new Error(`${key} peeled the focused limit like a plain Backspace`);
  }
}
