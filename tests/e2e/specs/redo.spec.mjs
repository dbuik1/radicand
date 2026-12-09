import { assertEqual, fieldTakesKeys, latex } from '../helpers.mjs';

/** Type into the field one key at a time, so each key is its own undo step. */
async function typeIntoField(page, text) {
  await page.evaluate(() => { window.__mf.focus(); });
  await fieldTakesKeys(page);
  await page.keyboard.type(text, { delay: 30 });
  await page.waitForTimeout(50);
}

/** Ctrl+Y redoes what Ctrl+Z undid. */
export async function ctrlYRedoesAfterUndo(page) {
  await typeIntoField(page, 'x+1');
  assertEqual(await latex(page), 'x+1', 'after typing');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(50);
  const undone = await latex(page);
  if (undone === 'x+1') throw new Error('Ctrl+Z changed nothing');
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(50);
  assertEqual(await latex(page), 'x+1', 'after Ctrl+Y');
}

/** Ctrl+Shift+Z redoes too, the other common redo key. */
export async function ctrlShiftZRedoesAfterUndo(page) {
  await typeIntoField(page, 'x+1');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(50);
  await page.keyboard.press('Control+Shift+z');
  await page.waitForTimeout(50);
  assertEqual(await latex(page), 'x+1', 'after Ctrl+Shift+Z');
}

/** Redo also brings back an automatic completion that Ctrl+Z took away. */
export async function redoRestoresAutoBox(page) {
  await page.evaluate(() => { window.__mf.focus(); });
  await fieldTakesKeys(page);
  await page.keyboard.type('\\sum', { delay: 30 });
  await page.waitForTimeout(400);
  const boxed = await latex(page);
  if (!boxed.startsWith('\\sum_')) throw new Error(`expected a boxed \\sum, got ${JSON.stringify(boxed)}`);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(50);
  assertEqual(await latex(page), '\\sum', 'after Ctrl+Z');
  await page.keyboard.press('Control+y');
  await page.waitForTimeout(50);
  assertEqual(await latex(page), boxed, 'after Ctrl+Y');
}
