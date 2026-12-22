/**
 * MathLive's own context menu stays closed: it opens only with a mouse,
 * and names commands differently from the panel's buttons and keys.
 */

/** A right-click on the field opens no menu: every command is on the panel. */
export async function rightClickOpensNoMenu(page) {
  await page.evaluate(() => window.__mf.setValue('x^2'));
  const box = await page.locator('math-field').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await page.waitForTimeout(300);
  const menus = await page.evaluate(() => {
    const all = [document, window.__mf.shadowRoot].flatMap((root) => [...root.querySelectorAll('[role="menu"]')]);
    return all.filter((menu) => menu.getBoundingClientRect().width > 0).length;
  });
  if (menus !== 0) throw new Error(`${menus} menu(s) open after a right-click`);
}
