import { latex, assertEqual, fieldTakesKeys } from '../helpers.mjs';

/**
 * A library formula or shortcut does the same thing however it is reached:
 * typed as its `\`-trigger, picked from its tab's row, or picked from the
 * Ctrl+/ quick search. With part of the equation selected, every route puts
 * the selection into the entry's first empty slot.
 */
const ABS = '\\left|\\placeholder{}\\right|';

async function setUp(page) {
  await page.evaluate((body) => {
    window.__shortcuts.addShortcut({ trigger: 'abs', latex: body, name: 'Absolute value' });
    window.__library.addLibraryEntry({ name: 'Modulus', body });
    window.__mountEntryViews();
  }, ABS);
  await page.waitForTimeout(50);
}

async function selectX(page) {
  await page.evaluate(() => { window.__mf.setValue('a+x+b'); window.__mf.focus(); });
  await fieldTakesKeys(page);
  await page.waitForTimeout(30);
  await page.evaluate(() => { window.__mf.selection = { ranges: [[2, 3]] }; });
  await page.waitForTimeout(30);
}

const announced = (page) => page.evaluate(() => document.getElementById('sr-status')?.textContent ?? '');

export async function shortcutsRowClickWrapsTheSelection(page) {
  await setUp(page);
  await selectX(page);
  await page.click('.library-panel .library-row__insert[aria-label^="abs"]');
  await page.waitForTimeout(100);
  assertEqual(await latex(page), 'a+\\left|x\\right|+b', 'the shortcut row wraps the selection');
  assertEqual(await announced(page), 'Inserted Absolute value around the selection', 'the wrap is announced');
}

export async function libraryRowFromKeyboardWrapsTheSelection(page) {
  await setUp(page);
  await selectX(page);
  // Enter on the row: focus has left the field, the selection stays.
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('.library-row__insert')].find((button) =>
      button.closest('.library-row')?.textContent?.includes('Modulus'),
    );
    row?.focus();
  });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  assertEqual(await latex(page), 'a+\\left|x\\right|+b', 'the library row wraps the selection');
}

export async function quickSearchPickWrapsTheSelection(page) {
  await setUp(page);
  await selectX(page);
  await page.evaluate(() => window.__quickSearch.open());
  await page.keyboard.type('Absolute value');
  await page.waitForFunction(() => document.querySelector('.quick-search [role="option"]') !== null);
  await page.waitForTimeout(50);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  assertEqual(await latex(page), 'a+\\left|x\\right|+b', 'the quick search pick wraps the selection');
}

export async function rowInsertWrapUndoesInOneStep(page) {
  await setUp(page);
  await selectX(page);
  await page.click('.library-panel .library-row__insert[aria-label^="abs"]');
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__mf.focus());
  await fieldTakesKeys(page);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(150);
  assertEqual(await latex(page), 'a+x+b', 'one Ctrl+Z restores the unwrapped equation');
}

export async function rowInsertWithoutSelectionInsertsTheTemplate(page) {
  await setUp(page);
  await page.evaluate(() => { window.__mf.setValue(''); window.__mf.focus(); });
  await fieldTakesKeys(page);
  await page.click('.library-panel .library-row__insert[aria-label^="abs"]');
  await page.waitForTimeout(100);
  assertEqual(await latex(page), ABS, 'no selection: the empty template');
}
