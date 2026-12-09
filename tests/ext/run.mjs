/**
 * Extension smoke lane: builds the REAL extension and loads the `dist/`
 * output into Chromium as an unpacked extension – service worker, manifest,
 * bundled assets and all – then drives the actual side-panel page on its
 * `chrome-extension://` origin.
 *
 * This is the packaged-form complement to the e2e suite (which exercises the
 * editor behaviours against a dev-served bundle): it proves the pieces the
 * dev harness cannot – the manifest wiring, the MV3 service worker, real
 * `chrome.storage` persistence, and the offline invariant with assets served
 * from the extension origin. Exits non-zero on any failure.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchExtensionContext } from '../launch-browser.mjs';
import { npmRun } from '../run-tool.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const DIST = path.join(ROOT, 'dist');

console.log('Building the extension...');
npmRun('build');

const manifest = JSON.parse(readFileSync(path.join(DIST, 'manifest.json'), 'utf8'));
const panelPath = manifest.side_panel?.default_path;
if (!panelPath) {
  console.error('FAIL  manifest has no side_panel.default_path');
  process.exit(1);
}

const userDataDir = mkdtempSync(path.join(tmpdir(), 'ext-smoke-'));
const context = await launchExtensionContext(DIST, userDataDir);

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) {
    console.log(`  ok    ${name}`);
  } else {
    failures++;
    console.error(`  FAIL  ${name}${detail ? ` – ${detail}` : ''}`);
  }
};
// Each numbered section runs under its own name: a throw inside it (a
// missing element, a wait that never resolves) is reported as that section's
// failure, and every later section still runs.
// A failed section also leaves a screenshot of the panel, named in the
// failure, for failures seen on only one platform (in EXT_SMOKE_SCREENSHOTS
// when set, which CI keeps, otherwise the system temporary directory).
let currentPage = null;
const section = async (name, fn) => {
  try {
    await fn();
  } catch (error) {
    let shot = '';
    if (currentPage) {
      const file = path.join(process.env.EXT_SMOKE_SCREENSHOTS ?? tmpdir(), `ext-smoke-${name.replace(/[^a-z0-9]+/gi, '-')}.png`);
      shot = await currentPage.screenshot({ path: file }).then(() => ` (screenshot: ${file})`, () => '');
    }
    check(name, false, String(error?.message ?? error) + shot);
  }
};

try {
  // The MV3 service worker registers as soon as the extension loads; its URL
  // carries the (dynamically assigned) extension id.
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });
  check('service worker registered', Boolean(worker));
  const extensionId = new URL(worker.url()).host;

  // The keyboard shortcut that opens the editor is the reserved
  // `_execute_action` command, which Chrome turns into a toolbar click, so it
  // follows whichever surface the toolbar icon opens. Both platforms need a
  // suggested key, and neither may reuse the other command's.
  const commands = manifest.commands ?? {};
  const openKey = commands._execute_action?.suggested_key;
  check(
    'the manifest has a keyboard shortcut that opens the editor',
    Boolean(openKey?.default) && Boolean(openKey?.mac),
    JSON.stringify(commands._execute_action ?? null),
  );
  const keys = Object.values(commands).flatMap((c) => [c.suggested_key?.default, c.suggested_key?.mac]);
  check('no two manifest commands share a suggested key', new Set(keys).size === keys.length, keys.join(', '));

  const page = await context.newPage();
  currentPage = page;
  // MathLive focuses its keyboard sink ~60 ms after a click (and after a
  // programmatic focus()), so a keystroke sent straight after the click can
  // land on whatever was focused before. Wait for the field to own focus.
  // That delayed focus also takes the keyboard back from a control focused
  // inside the window, so the window is waited out once the field has focus.
  const FIELD_FOCUS_SETTLE = 120;
  const fieldHasFocus = async () => {
    await page.waitForFunction(() => document.activeElement?.tagName === 'MATH-FIELD', undefined, { timeout: 5000 });
    await page.waitForTimeout(FIELD_FOCUS_SETTLE);
  };
  // What the field holds, read from the field itself: the source view
  // mirrors it only while open.
  const fieldLatex = () => page.evaluate(() => document.querySelector('math-field').getValue('latex'));
  const focusField = async () => {
    await page.locator('math-field').click();
    await fieldHasFocus();
  };
  // Collect genuine errors for the whole session: console errors, page
  // crashes, and any request that fails or leaves the extension/data origin
  // (the offline invariant, observed on the packaged form).
  const consoleErrors = [];
  const badRequests = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(String(error)));
  page.on('requestfailed', (request) => {
    // A reload aborts any fetch still in flight (e.g. the idle-time speech
    // warm-up); an aborted extension-origin request is not a network breach.
    const errorText = request.failure()?.errorText;
    if (errorText === 'net::ERR_ABORTED' && request.url().startsWith(`chrome-extension://${extensionId}/`)) {
      return;
    }
    badRequests.push(`${request.url()} (${errorText})`);
  });
  const extensionRequests = [];
  page.on('request', (request) => {
    const url = request.url();
    if (url.startsWith(`chrome-extension://${extensionId}/`)) {
      extensionRequests.push(url);
    } else if (!url.startsWith('data:')) {
      badRequests.push(`non-extension request: ${url}`);
    }
  });

  // The workspace shows one tab at a time. Settings opens from its button
  // in the header and the keyboard shortcut list from the Shortcuts tab;
  // each of those two has its own close button.
  const openTab = async (mode) => {
    await page.locator(`#tab-${mode}`).click();
    await page.locator(`#panel-${mode}`).waitFor({ state: 'visible', timeout: 5000 });
  };
  const openSettings = async () => {
    await page.locator('#settings-trigger').click();
    await page.locator('.mode--settings').waitFor({ state: 'visible', timeout: 5000 });
  };
  // Settings groups are disclosures; a control inside a closed one cannot
  // be reached until its summary opens it.
  const openGroup = async (group) => {
    const details = page.locator(`details[data-group="${group}"]`);
    if (!(await details.evaluate((el) => el.open))) await page.locator(`#set-group-${group}`).click();
  };
  // A reload is complete once the panel has started up, which ends with
  // focus in the equation field; anything opened before then can have focus
  // taken from it.
  // Sections start from an empty field, so a reload drops the kept equation
  // unless the section is about keeping it.
  const reloadPanel = async ({ keepEquation = false } = {}) => {
    if (!keepEquation) {
      await page.evaluate(() => document.querySelector('math-field')?.setValue(''));
      await page.evaluate(() => chrome.storage.session.remove('draft'));
    }
    await page.reload();
    await page.locator('math-field').waitFor({ timeout: 15000 });
    await page.waitForFunction(() => document.activeElement?.tagName === 'MATH-FIELD', undefined, {
      timeout: 15000,
    });    await page.waitForTimeout(FIELD_FOCUS_SETTLE);
  };
  // Closing a view can put focus in the field, which opens the same window,
  // and the field may not hold focus yet when the click returns.
  const closeView = async () => {
    await page.locator('.mode:not([hidden]) .mode__close').click();
    await page.waitForTimeout(FIELD_FOCUS_SETTLE);
  };

  // Write one interface-part flag straight into storage, the way the
  // Ctrl+Shift+Y command's service worker does (the command itself cannot be
  // fired from Playwright).
  const setStoredPart = (part, shown) =>
    page.evaluate(async ({ part, shown }) => {
      const area = chrome.storage.sync ?? chrome.storage.local;
      const stored = (await area.get('settings')).settings ?? {};
      await area.set({
        settings: { ...stored, parts: { ...(stored.parts ?? {}), [part]: shown } },
      });
    }, { part, shown });
  const setSymbolsShown = (shown) => setStoredPart('symbols', shown);
  // page.waitForFunction treats a promise as a true result and returns at
  // once, so stored state is polled from here, where the promise is awaited.
  const untilStored = async (read, arg, { timeout = 5000 } = {}) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      const value = await page.evaluate(read, arg);
      if (value) return value;
      if (Date.now() > deadline) throw new Error('Timed out waiting for stored state');
      await page.waitForTimeout(50);
    }
  };
  // Storage writes are debounced (400 ms), so a reload must wait for the
  // write itself rather than a fixed sleep. Each helper resolves once the
  // stored record carries every given field with the given value.
  const storedSettingsHave = (fields) =>
    untilStored(
      (want) =>
        (chrome.storage.sync ?? chrome.storage.local)
          .get('settings')
          .then((r) => Object.entries(want).every(([key, value]) => r.settings?.[key] === value)),
      fields,
      { timeout: 5000 },
    );
  const storedLibraryEntryHas = (fields) =>
    untilStored(
      (want) =>
        chrome.storage.local
          .get('library')
          .then((r) =>
            (r.library?.entries ?? []).some((entry) => Object.entries(want).every(([key, value]) => entry[key] === value)),
          ),
      fields,
      { timeout: 5000 },
    );

  await section('the panel boots', async () => {
    // 1. The real panel page boots on the extension origin.
    await page.goto(`chrome-extension://${extensionId}/${panelPath}`);
    const field = page.locator('math-field');
    const booted = await field.waitFor({ timeout: 15000 }).then(() => true, () => false);
    check('panel boots on the chrome-extension:// origin', booted, 'no math-field appeared');
  });

  await section('typing reaches the source view', async () => {
    // 2. Typing renders and round-trips into the LaTeX source view, which
    //    follows the field while open.
    await page.locator('details.source > summary').click();
    await focusField();
    await page.keyboard.type('x^2+1');
    await page.waitForFunction(
      () => document.querySelector('#source-input')?.value.replace(/\s/g, '') === 'x^2+1',
      undefined,
      { timeout: 5000 },
    ).catch(() => {});
    const sourceValue = await page.locator('#source-input').inputValue();
    check(
      'typing reaches the LaTeX source view',
      sourceValue.replace(/\s/g, '') === 'x^2+1',
      `source shows ${JSON.stringify(sourceValue)}`,
    );
  });

  await section('a palette insert', async () => {
    // 3. A palette insert lands in the field and is announced.
    await page.locator('.palette__btn[aria-label="Fraction"]').first().click();
    await page.waitForFunction(
      () => document.querySelector('#sr-status')?.textContent.includes('Inserted'),
      undefined,
      { timeout: 5000 },
    ).catch(() => {});
    const status = await page.locator('#sr-status').textContent();
    check('palette insert is announced', status.includes('Inserted Fraction'), `live region: ${JSON.stringify(status)}`);
  });

  await section('the \\ finder', async () => {
    // 3b. The `\` finder: its two bundled indexes must dynamic-import cleanly
    //     under the extension's MV3 CSP, and Enter must insert the highlight.
    await page.evaluate(() => {
      document.querySelector('math-field')?.setValue('');
    });
    await focusField();
    await page.keyboard.press('Backslash');
    await page.waitForTimeout(80);
    await page.keyboard.type('su', { delay: 60 });
    await page
      .locator('#command-finder-listbox [role="option"]')
      .first()
      .waitFor({ timeout: 10000 })
      .catch(() => {});
    const suggestions = await page.locator('#command-finder-listbox [role="option"]').count();
    check('the \\ finder suggests commands on the packaged origin', suggestions > 1, `${suggestions} suggestions`);
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => (document.querySelector('math-field')?.getValue('latex') ?? '').includes('\\su'),
      undefined,
      { timeout: 5000 },
    ).catch(() => {});
    const finderSource = await fieldLatex();
    check(
      'the \\ finder inserts the highlighted command',
      finderSource.includes('\\su'),
      `the field holds ${JSON.stringify(finderSource)}`,
    );
    await page.evaluate(() => {
      document.querySelector('math-field')?.setValue('');
    });
  });

  await section('auto-fit', async () => {
    // 3c. Auto-fit shrinks an equation too wide for the panel. MathLive clips
    //     the rendered maths inside its own shadow root, so this measures the
    //     box that actually overflows – the host element never reports one.
    const wideWindow = page.viewportSize();
    try {
      await page.setViewportSize({ width: 400, height: 900 }); // a docked side panel
      await page.evaluate(() => {
        document
          .querySelector('math-field')
          ?.setValue('\\begin{pmatrix}1&2&3&4&5&6\\\\7&8&9&10&11&12\\end{pmatrix}');
      });
      await page.waitForTimeout(600);
      const fitted = await page.evaluate(() => {
        const field = document.querySelector('math-field');
        const content = field?.shadowRoot?.querySelector('.ML__content');
        if (!field || !content) return null;
        return {
          fit: field.style.getPropertyValue('--equation-fit'),
          overflow: content.scrollWidth - content.clientWidth,
        };
      });
      check(
        'auto-fit shrinks a too-wide equation until it fits',
        fitted !== null && fitted.fit !== '' && Number(fitted.fit) < 1 && fitted.overflow <= 1,
        fitted === null
          ? 'no .ML__content in the field shadow root'
          : `fit ${JSON.stringify(fitted.fit)}, overflowing by ${fitted.overflow}px`,
      );
      await page.evaluate(() => {
        document.querySelector('math-field')?.setValue('');
      });
    } finally {
      if (wideWindow) await page.setViewportSize(wideWindow);
    }
  });

  await section('symbol search', async () => {
    // 4. Symbol search works in the packaged form: the lazy-loaded index and
    //    engine chunks must dynamic-import cleanly under the extension's MV3
    //    CSP, render results, and insert on Enter.
    await page.locator('#symbol-search-input').fill('for all');
    await page.locator('[role="option"]').first().waitFor({ timeout: 10000 });
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => document.querySelector('math-field')?.getValue('latex').includes('\\forall'),
      undefined,
      { timeout: 5000 },
    ).catch(() => {});
    const searchedSource = await fieldLatex();
    check(
      'symbol search inserts on the packaged origin',
      searchedSource.includes('\\forall'),
      `the field holds ${JSON.stringify(searchedSource)}`,
    );
  });

  await section('Ctrl+/ and the Escape chain', async () => {
    // 4b. Ctrl+/ (Cmd+/ on a Mac) searches from anywhere in the panel –
    //     including out of MathLive's shadow root and out of an open
    //     workspace mode. With the Symbols tab showing it goes to that tab's
    //     own box rather than opening a second one; over any other tab the
    //     quick search opens. Either way Enter inserts and returns to the
    //     field, and Escape returns without inserting.
    const quickState = () =>
      page.evaluate(() => ({
        focused: document.activeElement?.id ?? '',
        shown: !(document.querySelector('.quick-search')?.hidden ?? true),
        query: document.getElementById('quick-search-input')?.value ?? '',
        tag: document.activeElement?.tagName ?? '',
        drawing: Boolean(document.querySelector('.mode--drawing:not([hidden])')),
      }));
    await focusField();
    await page.keyboard.press('ControlOrMeta+Slash');
    const fromField = await quickState();
    check(
      'Ctrl+/ with the Symbols tab showing goes to its own search box',
      fromField.focused === 'symbol-search-input' && !fromField.shown,
      `focus ${JSON.stringify(fromField.focused)}, quick search shown: ${fromField.shown}`,
    );
    await page.keyboard.press('Escape');
    // MathLive lands focus in its field on a short timer.
    await page.waitForFunction(() => document.activeElement?.tagName === 'MATH-FIELD', undefined, { timeout: 2000 }).catch(() => {});
    const afterEscape = await quickState();
    check(
      'Escape from the box Ctrl+/ reached returns to the field',
      !afterEscape.shown && afterEscape.tag === 'MATH-FIELD',
      `shown: ${afterEscape.shown}, focus on ${JSON.stringify(afterEscape.tag)}`,
    );

    // Enter in the Symbols box, reached by Ctrl+/, inserts and goes back to
    // the field, as the quick search does.
    const beforeBox = await fieldLatex();
    await page.keyboard.press('ControlOrMeta+Slash');
    await page.keyboard.type('empty set');
    await page.locator('#symbol-search-listbox [role="option"]').first().waitFor({ timeout: 10000 });
    await page.keyboard.press('Enter');
    await page
      .waitForFunction(() => document.activeElement?.tagName === 'MATH-FIELD', undefined, { timeout: 2000 })
      .catch(() => {});
    const boxInsert = await page.evaluate(() => ({
      tag: document.activeElement?.tagName ?? '',
      query: document.getElementById('symbol-search-input')?.value ?? '',
      latex: document.querySelector('math-field')?.getValue('latex') ?? '',
    }));
    check(
      'Enter in the Symbols box reached by Ctrl+/ inserts and returns to the field',
      boxInsert.tag === 'MATH-FIELD' && boxInsert.latex !== beforeBox && boxInsert.query === '',
      `focus on ${JSON.stringify(boxInsert.tag)}, query ${JSON.stringify(boxInsert.query)}`,
    );

    // MathLive re-focuses its field 60 ms after it gains focus: a Ctrl+/
    // pressed inside that window must still leave the search box focused.
    await page.keyboard.press('ControlOrMeta+Slash');
    await page.keyboard.press('Escape');
    await page.keyboard.press('ControlOrMeta+Slash');
    await page.waitForTimeout(200);
    const afterRefocus = await quickState();
    check(
      'Ctrl+/ straight after Escape reaches the search box and it keeps focus',
      afterRefocus.focused === 'symbol-search-input',
      `focus ${JSON.stringify(afterRefocus.focused)}`,
    );
    await page.keyboard.press('Escape');

    await openTab('drawing');
    await page.keyboard.press('ControlOrMeta+Slash');
    // The Escape above focused the field, so the same window is open here.
    await page.waitForTimeout(200);
    const fromMode = await quickState();
    check(
      'Ctrl+/ opens the quick search over another tab',
      fromMode.focused === 'quick-search-input' && fromMode.shown && fromMode.drawing,
      `focus ${JSON.stringify(fromMode.focused)}, drawing shown: ${fromMode.drawing}`,
    );
    const placement = await page.evaluate(() => {
      const quick = document.querySelector('.quick-search').getBoundingClientRect();
      const tabs = document.querySelector('.tabs').getBoundingClientRect();
      const copy = document.getElementById('copy-button').getBoundingClientRect();
      return { top: quick.top, tabsBottom: tabs.bottom, copyBottom: copy.bottom };
    });
    check(
      'the quick search opens below the copy buttons and the tab bar, covering neither',
      placement.top >= placement.tabsBottom && placement.top >= placement.copyBottom,
      `top ${placement.top}, tab bar ends ${placement.tabsBottom}, copy button ends ${placement.copyBottom}`,
    );
    const before = await fieldLatex();
    await page.keyboard.type('empty set');
    await page.locator('#quick-search-listbox [role="option"]').first().waitFor({ timeout: 10000 });
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      (prior) => document.querySelector('math-field')?.getValue('latex') !== prior,
      before,
      { timeout: 5000 },
    ).catch(() => {});
    // Focus reaches the field on MathLive's short timer, and sits on the page
    // until then.
    await page
      .waitForFunction(() => document.activeElement?.tagName === 'MATH-FIELD', undefined, { timeout: 2000 })
      .catch(() => {});
    const afterEnter = await quickState();
    const inserted = await fieldLatex();
    check(
      'Enter in the quick search inserts, closes it and returns to the field',
      inserted !== before && !afterEnter.shown && afterEnter.tag === 'MATH-FIELD',
      `source ${JSON.stringify(inserted)}, shown: ${afterEnter.shown}, focus on ${JSON.stringify(afterEnter.tag)}`,
    );
    await openTab('symbols');

    // MathLive's deferred field focus lands inside the grace window after the
    // Symbols box gains focus: the field's focus is forced here the way that
    // timer does it, and the list must survive.
    await page.locator('#symbol-search-input').fill('for all');
    await page.locator('#symbol-search-listbox [role="option"]').first().waitFor({ timeout: 10000 });
    await page.evaluate(() => {
      const input = document.getElementById('symbol-search-input');
      // Synchronous, so the timing cannot drift on a slow machine: the box
      // gains focus (the event the grace window counts from) and the field
      // takes it in the same task, as MathLive's deferred focus does.
      input.focus();
      input.dispatchEvent(new FocusEvent('focus'));
      document.querySelector('math-field').focus();
    });
    // A negative assertion: wait past MathLive's 60 ms timer so the steal, if
    // it is going to land, has.
    await page.waitForTimeout(300);
    const afterSteal = await page.evaluate(() => ({
      listHidden: document.getElementById('symbol-search-listbox')?.hidden ?? true,
      focused: document.activeElement?.id ?? '',
    }));
    check(
      'Symbols search keeps its list when the field takes focus just after it gained it',
      !afterSteal.listHidden && afterSteal.focused === 'symbol-search-input',
      `list hidden: ${afterSteal.listHidden}, focus on ${JSON.stringify(afterSteal.focused)}`,
    );

    // Escape is progressive: close the results list, clear the query, then
    // hand focus back to the equation field.
    await page.locator('#symbol-search-input').fill('for all');
    await page.locator('#symbol-search-listbox [role="option"]').first().waitFor({ timeout: 10000 });
    const escapeStep = async () => {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(80);
      return page.evaluate(() => ({
        listHidden: document.getElementById('symbol-search-listbox')?.hidden ?? true,
        query: document.getElementById('symbol-search-input')?.value ?? '',
        tag: document.activeElement?.tagName ?? '',
      }));
    };
    const describe = (state) =>
      `list ${state.listHidden ? 'hidden' : 'shown'}, query ${JSON.stringify(state.query)}, focus on ${JSON.stringify(state.tag)}`;
    const afterFirstEscape = await escapeStep();
    check(
      'the first Escape closes the results list and keeps the query',
      afterFirstEscape.listHidden && afterFirstEscape.query === 'for all' && afterFirstEscape.tag === 'INPUT',
      describe(afterFirstEscape),
    );
    const afterSecondEscape = await escapeStep();
    check(
      'the second Escape clears the query and stays in the search box',
      afterSecondEscape.query === '' && afterSecondEscape.tag === 'INPUT',
      describe(afterSecondEscape),
    );
    const afterThirdEscape = await escapeStep();
    check(
      'the third Escape returns to the equation field',
      afterThirdEscape.tag === 'MATH-FIELD' && afterThirdEscape.query === '',
      describe(afterThirdEscape),
    );
  });

  await section('draw-to-find', async () => {
    // 4c. Draw-to-find works in the packaged form: the lazy recogniser chunk
    //     must dynamic-import under the MV3 CSP, and a real pointer-drawn ∀
    //     (two slanted strokes and a crossbar) must rank "For all" among the
    //     candidates and insert it.
    await focusField();
    for (let tries = 0; tries < 5; tries++) {
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.press('Backspace');
      await page.waitForTimeout(250); // the source view updates on a debounce
      if ((await fieldLatex()).trim() === '') break;
    }
    check(
      'equation cleared before the draw test',
      (await fieldLatex()).trim() === '',
    );
    await openTab('drawing');
    const surfaceBox = await page.locator('.draw-find__surface').boundingBox();
    if (!surfaceBox) throw new Error('the drawing surface has no bounding box');
    // Draw at twice the symbol's natural width – the measured tolerance for
    // most symbols (recogniser.test.ts asserts it per drawing; genuinely
    // ambiguous-when-flattened shapes are asserted at 1.5x). The surface
    // itself is width-capped in CSS so the box never invites more stretch
    // than the matcher can read.
    const inset = 8;
    const regionHeight = surfaceBox.height - 2 * inset;
    const regionWidth = Math.min(surfaceBox.width - 2 * inset, 2 * regionHeight);
    const at = (fx, fy) => [
      surfaceBox.x + (surfaceBox.width - regionWidth) / 2 + fx * regionWidth,
      surfaceBox.y + inset + fy * regionHeight,
    ];
    const drawStroke = async (points) => {
      await page.mouse.move(...at(...points[0]));
      await page.mouse.down();
      for (const point of points.slice(1)) {
        await page.mouse.move(...at(...point), { steps: 8 });
      }
      await page.mouse.up();
      await page.waitForTimeout(150);
    };
    await drawStroke([[0.18, 0.06], [0.5, 0.92]]);
    await drawStroke([[0.82, 0.06], [0.5, 0.92]]);
    await drawStroke([[0.31, 0.45], [0.69, 0.45]]);
    // The drawn ∀ must not merely appear somewhere in the list – it must be
    // the best match.
    const bestOption = page.locator('.draw-find__option--best[aria-label="For all"]');
    const recognised = await bestOption
      .waitFor({ timeout: 10000 })
      .then(() => true)
      .catch(() => false);
    check('draw-to-find ranks a double-width drawn ∀ as the best match', recognised);
    if (recognised) {
      await bestOption.click();
      await page.waitForFunction(
        () => document.querySelector('math-field')?.getValue('latex').includes('\\forall'),
        undefined,
        { timeout: 5000 },
      ).catch(() => {});
    }
    const drawnSource = await fieldLatex();
    check(
      'draw-to-find recognises and inserts on the packaged origin',
      drawnSource.includes('\\forall'),
      `the field holds ${JSON.stringify(drawnSource)}`,
    );
    await openTab('symbols');
    const symbolsBack = await page
      .locator('#symbol-search-input')
      .waitFor({ state: 'visible', timeout: 5000 })
      .then(() => true, () => false);
    check('the Symbols tab hands the workspace back to the symbols', symbolsBack, 'the search box did not reappear');
  });

  await section('the text style keys and the symbols flag', async () => {
    // 5. A text style key styles the selection through a real MathLive field, and
    //    the tabs follow the persisted flag the Ctrl+Shift+Y
    //    command flips in storage.
    await focusField();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await page.keyboard.type('x');
    await page.keyboard.press('Control+a');
    await page.getByRole('tab', { name: 'Styles', exact: true }).click();
    await page.getByRole('button', { name: 'Bold', exact: true }).click();
    await page.waitForFunction(
      () => document.querySelector('math-field')?.getValue('latex').includes('\\mathbf'),
      undefined,
      { timeout: 5000 },
    ).catch(() => {});
    const styledSource = await fieldLatex();
    check('the Bold key applies bold to the selection', styledSource.includes('\\mathbf'), `the field holds ${JSON.stringify(styledSource)}`);
    const focusInField = await fieldHasFocus().then(() => true, () => false);
    check('the Bold key returns focus to the field', focusInField);

    await setSymbolsShown(false);
    const collapsed = await page
      .locator('.palette__tab')
      .first()
      .waitFor({ state: 'hidden', timeout: 5000 })
      .then(() => true, () => false);
    check('hiding the symbols from storage collapses the workspace', collapsed, 'the palette tabs stayed visible');
    await setSymbolsShown(true);
    const reopened = await page
      .locator('.palette__tab')
      .first()
      .waitFor({ state: 'visible', timeout: 5000 })
      .then(() => true, () => false);
    check('showing the symbols from storage reopens the workspace', reopened, 'the palette tabs stayed hidden');
  });

  await section('a docked panel never scrolls sideways', async () => {
    // 5a. At a docked panel's width every tab, the copy buttons and the
    //     keys fit the viewport: nothing is clipped and nothing scrolls
    //     sideways.
    const wideWindow = page.viewportSize();
    try {
      await page.setViewportSize({ width: 400, height: 900 });
      const fit = await page.evaluate(() => {
        const outside = [...document.querySelectorAll('.tabs__tab, .actions-bar button, .palette__btn')]
          .filter((el) => el.checkVisibility())
          .filter((el) => {
            const rect = el.getBoundingClientRect();
            return rect.left < 0 || rect.right > window.innerWidth;
          })
          .map((el) => el.textContent.trim());
        return { outside, scrolls: document.documentElement.scrollWidth > window.innerWidth };
      });
      check('every tab, action and key is inside a 400px panel', fit.outside.length === 0, fit.outside.join(', '));
      check('a 400px panel does not scroll sideways', !fit.scrolls);
    } finally {
      if (wideWindow) await page.setViewportSize(wideWindow);
    }
  });

  await section('Ctrl+/ with hidden symbols', async () => {
    // 5b. Ctrl+/ still opens the quick search once the symbols are hidden:
    //     the popup lives under the field, so the symbols stay hidden.
    await setSymbolsShown(false);
    await page.locator('.palette__tab').first().waitFor({ state: 'hidden', timeout: 5000 });
    await focusField();
    await page.keyboard.press('ControlOrMeta+Slash');
    const afterHidden = await page.evaluate(() => ({
      focused: document.activeElement?.id ?? '',
      stillHidden: document.querySelector('.palette__tab')?.offsetParent === null,
    }));
    check(
      'Ctrl+/ opens the quick search with the symbols hidden',
      afterHidden.focused === 'quick-search-input' && afterHidden.stillHidden,
      `focus ${JSON.stringify(afterHidden.focused)}, symbols still hidden: ${afterHidden.stillHidden}`,
    );
    await page.keyboard.press('Escape');
    await focusField();
  });

  await section('the interface toggles', async () => {
    // 5c. Every piece of interface except the equation field can be switched
    //     off from Settings and switched back on, by keyboard alone, and the
    //     choice survives a reload through real chrome.storage. Settings
    //     itself stays reachable throughout, from its button and from Alt+,.
    await openSettings();
    await openGroup('interface');
    const boxes = page.locator('input[id^="set-part-"]');
    const partCount = await boxes.count();
    check('Settings offers a checkbox for every piece of interface', partCount >= 8, `${partCount} checkboxes`);

    for (let index = 0; index < partCount; index += 1) {
      const box = boxes.nth(index);
      await box.focus();
      await page.keyboard.press('Space');
    }
    const bare = await page.evaluate(() => {
      const off = (selector) => {
        const el = document.querySelector(selector);
        return !el || el.hidden || el.closest('[hidden]') !== null;
      };
      return {
        field: Boolean(document.querySelector('math-field')),
        heading: off('#editor-label') || document.querySelector('#editor-label').classList.contains('visually-hidden'),
        source: off('details.source'),
        actions: off('.actions-bar'),
      };
    });
    check('switching every piece off leaves the equation field', bare.field);
    check('the heading, the source and the actions bar all go', bare.heading && bare.source && bare.actions, JSON.stringify(bare));

    // Wait for the debounced write of the last toggle before reloading.
    await untilStored(
      () =>
        (chrome.storage.sync ?? chrome.storage.local)
          .get('settings')
          .then((r) => r.settings?.parts?.source === false),
      undefined,
      { timeout: 5000 },
    );
    await reloadPanel();
    // The stored settings arrive just after the first paint.
    const sourceGone = await page
      .waitForFunction(() => document.querySelector('details.source')?.hidden === true, undefined, { timeout: 5000 })
      .then(() => true, () => false);
    const fieldThere = await page.evaluate(() => Boolean(document.querySelector('math-field')));
    check('the choice survives a reload', sourceGone && fieldThere);

    // Alt+, opens Settings from the field, which is all that is left on
    // screen besides the Settings button.
    await page.locator('math-field').click();
    await page.keyboard.press('Alt+Comma');
    const settingsOpen = await page
      .locator('.mode--settings')
      .waitFor({ state: 'visible', timeout: 5000 })
      .then(() => true, () => false);
    check('Alt+, opens Settings with every piece switched off', settingsOpen);

    await page.locator('#set-parts-restore').focus();
    await page.keyboard.press('Enter');
    // The source steps aside while Settings is open, so it is checked as
    // switched back on, not as visible.
    const restored = await page
      .waitForFunction(() => document.querySelector('details.source')?.hidden === false, undefined, { timeout: 5000 })
      .then(() => true, () => false);
    check('"Show every piece" brings the whole interface back', restored);
    // The button turns inert once nothing is hidden; focus stays on it, so
    // Escape still closes Settings.
    await page.waitForTimeout(FIELD_FOCUS_SETTLE);
    const focusKept = await page.evaluate(() => document.activeElement?.id);
    check('"Show every piece" keeps focus once it turns inert', focusKept === 'set-parts-restore', `focus on ${focusKept}`);
    await page.keyboard.press('Escape');
    const settingsClosed = await page
      .locator('.mode--settings')
      .waitFor({ state: 'hidden', timeout: 5000 })
      .then(() => true, () => false);
    check('Escape then closes Settings', settingsClosed);
    if (!settingsClosed) await closeView();
  });

  await section('settings persistence', async () => {
    // 6. A settings change persists across a reload through real chrome.storage.
    //    Wait for the debounced write to land before reloading so the test
    //    exercises the normal write path, not the pagehide flush.
    await openSettings();
    await openGroup('appearance');
    await page.locator('#eq-size-number').fill('150');
    await page.locator('#eq-size-number').dispatchEvent('change');
    await storedSettingsHave({ equationScale: 1.5 });
    await reloadPanel();
    await openSettings();
    const persisted = await page.locator('#eq-size-number').inputValue();
    check('equation size persists across a reload', persisted === '150', `after reload: ${persisted}%`);
    await closeView();
  });

  await section('the toolbar icon follows the chosen surface', async () => {
    // The side panel opens on a toolbar click only while Chrome's panel
    // behaviour says so; any other choice hands the click to the worker,
    // which opens the window or tab. A real click cannot be sent from
    // Playwright, so the behaviour Chrome holds is what is checked.
    const opensPanel = () => worker.evaluate(async () => (await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick);
    const waitFor = async (want) => {
      for (let i = 0; i < 50; i += 1) {
        if ((await opensPanel()) === want) return true;
        await page.waitForTimeout(100);
      }
      return false;
    };
    check('the toolbar icon opens the side panel by default', await waitFor(true));
    await openSettings();
    await openGroup('window');
    const select = page.locator('#set-surface');
    await select.selectOption('tab');
    await storedSettingsHave({ defaultSurface: 'tab' });
    check('choosing a tab hands the toolbar click to the worker', await waitFor(false));
    await select.selectOption('panel');
    await storedSettingsHave({ defaultSurface: 'panel' });
    check('choosing the side panel gives the click back to Chrome', await waitFor(true));
    await closeView();
  });

  await section('the pop-out window remembers its bounds', async () => {
    // The pop-out opens at the bounds saved in chrome.storage.local, and
    //   resizing it stores the new ones.
    const seeded = { left: 40, top: 50, width: 700, height: 600, area: { left: 0, top: 0, width: 1920, height: 1080 } };
    await page.evaluate((bounds) => chrome.storage.local.set({ popoutBounds: bounds }), seeded);
    // Headless Chromium sizes every popup to the screen whatever it is asked
    // for, so what is checked is the request the panel makes.
    await page.evaluate(() => {
      const create = chrome.windows.create.bind(chrome.windows);
      window.__popupRequests = [];
      chrome.windows.create = (options) => {
        window.__popupRequests.push(options);
        return create(options);
      };
    });
    const popupPromise = context.waitForEvent('page', { timeout: 10000 });
    await openSettings();
    await openGroup('window');
    await page.locator('#set-open-window').click();
    const popup = await popupPromise;
    await popup.locator('math-field').waitFor({ timeout: 15000 });
    const request = await page.evaluate(() => window.__popupRequests[0] ?? null);
    check(
      'the pop-out reopens at the saved size and place',
      request?.type === 'popup' &&
        request.width === 700 && request.height === 600 && request.left === 40 && request.top === 50,
      JSON.stringify(request),
    );
    const opened = await page.evaluate(async () => (await chrome.windows.getAll({ windowTypes: ['popup'] }))[0] ?? null);
    await page.evaluate((id) => chrome.windows.update(id, { width: 640, height: 520 }), opened?.id);
    const stored = await untilStored(
        () =>
          chrome.storage.local
            .get('popoutBounds')
            .then((r) => (Math.abs((r.popoutBounds?.width ?? 0) - 640) <= 20 ? r.popoutBounds : false)),
        undefined,
        { timeout: 10000 },
      )
      .then((bounds) => bounds, () => null);
    check('resizing the pop-out stores its new bounds', stored !== null, 'popoutBounds stayed at the seeded size');
    await popup.close();
  });

  await section('the expression library', async () => {
    // 6b. The expression library round-trips through real chrome.storage.local:
    //     Alt+S captures the equation, the Library tab lists it, Insert puts it
    //     back, and it survives a reload.
    await focusField();
    await page.keyboard.type('a+b');
    await page.waitForTimeout(200);
    await page.keyboard.press('Alt+s');
    const nameField = page.locator('.library-form input').first();
    await nameField.waitFor({ timeout: 5000 });
    // Typed, not filled: typing replaces the suggested name only if the form
    // selected it.
    await page.waitForFunction(() => document.activeElement?.matches('.library-form input'), undefined, { timeout: 5000 });
    await page.keyboard.type('Smoke expression');
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      () => document.querySelector('#sr-status')?.textContent.includes('Saved “Smoke expression”'),
      undefined,
      { timeout: 5000 },
    ).catch(() => {});
    check(
      'Alt+S saves the equation to the library',
      (await page.locator('#sr-status').textContent()).includes('Saved “Smoke expression”'),
    );
    check(
      'the save is confirmed on screen',
      (await page.locator('.actions-bar__status').textContent()).includes('Saved “Smoke expression”'),
    );
    await openTab('library');
    const row = page.locator('.library-row__insert[aria-label="Insert formula, Smoke expression"]');
    await row.waitFor({ timeout: 5000 });
    await page.evaluate(() => { window.__cleared = document.querySelector('math-field').setValue(''); });
    await row.click();
    await page.waitForFunction(
      () => document.querySelector('math-field')?.getValue('latex').replace(/\s/g, '').includes('a+b'),
      undefined,
      { timeout: 5000 },
    ).catch(() => {});
    check(
      'a library entry inserts from the Library tab',
      (await fieldLatex()).replace(/\s/g, '').includes('a+b'),
    );
    // The insert bumps the entry's use count; that debounced write landing
    // means the whole entry is in storage.
    await storedLibraryEntryHas({ name: 'Smoke expression', uses: 1 });
    await reloadPanel();
    await openTab('library');
    const survived = await page
      .locator('.library-row__insert[aria-label="Insert formula, Smoke expression"]')
      .waitFor({ timeout: 5000 })
      .then(() => true, () => false);
    check('the library survives a reload through chrome.storage.local', survived, 'the saved entry was not listed after the reload');
  });

  await section('the equation actions', async () => {
    // 6c. The two copy buttons and Read aloud sit directly under the field, out
    //     of the scrolling workspace, as one Tab stop, and stay on screen in
    //     a short, narrow panel.
    await reloadPanel();
    const place = await page.evaluate(() => {
      const bar = document.querySelector('.actions-bar');
      const field = document.querySelector('math-field').getBoundingClientRect();
      const body = document.querySelector('.panel-body').getBoundingClientRect();
      const box = bar.getBoundingClientRect();
      return {
        toolbar: bar.getAttribute('role') === 'toolbar',
        outside: !bar.closest('.panel-body'),
        between: box.top >= field.bottom && box.bottom <= body.top,
      };
    });
    check('the actions bar is a toolbar outside the scrolling workspace', place.toolbar && place.outside);
    check('the actions bar sits between the field and the workspace', place.between);

    // The walk below passes the source summary straight to "Back to
    // equation", so the source starts closed; an earlier section opened it
    // and the panel keeps it open across reloads.
    if (await page.locator('details.source').evaluate((el) => el.open)) {
      await page.locator('details.source > summary').click();
      await storedSettingsHave({ sourceOpen: false });
    }
    await focusField();
    await page.keyboard.press('Tab');
    const onCopy = await page.evaluate(() => document.activeElement?.id === 'copy-button');
    check('Tab from the field lands on the main copy button', onCopy);
    const walk = [];
    for (let step = 0; step < 2; step += 1) {
      await page.keyboard.press('ArrowRight');
      walk.push(await page.evaluate(() => document.activeElement?.textContent.trim()));
    }
    check('arrow keys walk the actions', walk[0] === 'Copy LaTeX' && walk[1] === 'Read aloud', walk.join(' | '));
    await page.keyboard.press('Tab');
    const skip = await page.evaluate(() => {
      const link = document.activeElement;
      const box = link?.getBoundingClientRect();
      return { text: link?.textContent.trim(), shown: Boolean(box && box.width > 40 && box.height > 20) };
    });
    check('the next Tab shows "Skip symbols"', skip.text === 'Skip symbols' && skip.shown, JSON.stringify(skip));
    await page.keyboard.press('Enter');
    const onSource = await page.evaluate(() => document.activeElement?.matches('details.source > summary'));
    check('"Skip symbols" moves focus past the tabs to the source', onSource);
    await page.keyboard.press('Tab');
    const backLink = await page.evaluate(() => document.activeElement?.textContent.trim());
    check('"Back to equation" is the last stop in the panel', backLink === 'Back to equation', backLink);
    await page.keyboard.press('Enter');
    check('"Back to equation" returns focus to the field', await fieldHasFocus().then(() => true, () => false));
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const intoWorkspace = await page.evaluate(() => document.activeElement?.id === 'tab-symbols');
    check('Tab after the skip link goes on into the tabs', intoWorkspace);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    const back = await page.evaluate(() => document.activeElement?.textContent.trim());
    check('Shift+Tab returns to the last action used', back === 'Read aloud', back);

    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 360, height: 400 });
    await page.waitForTimeout(200);
    const onScreen = await page.evaluate(() =>
      [...document.querySelectorAll('.actions-bar button')]
        .every((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.top >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
        }),
    );
    check('every action is on screen in a 360×400 panel', onScreen);

    // The result of a copy shows on the line held for it under the actions,
    // so it never moves the tabs, at the docked width or the narrowest.
    await page.evaluate(() => document.querySelector('math-field').setValue('x^2'));
    for (const width of [400, 320]) {
      await page.setViewportSize({ width, height: 760 });
      await page.waitForTimeout(200);
      const tabsTop = () => page.evaluate(() => document.querySelector('.tabs').getBoundingClientRect().top);
      const before = await tabsTop();
      await page.locator('#copy-button').click();
      await page.locator('.actions-bar__status--done').waitFor({ timeout: 5000 });
      const after = await tabsTop();
      check(`a copy result at ${width}px leaves the tabs where they were`, before === after, `${before} → ${after}`);
    }
    if (viewport) await page.setViewportSize(viewport);
  });

  await section('maths in library names and previews', async () => {
    // 6d. Rendered maths outside the field is laid out (MathLive's static
    //     stylesheet is loaded), and maths between $ signs in a formula name
    //     renders in the list and is spoken in its accessible name. The
    //     Name field starts empty, the equation rendered above it.
    await focusField();
    await page.keyboard.type('x^2');
    await page.waitForTimeout(200);
    await page.keyboard.press('Alt+s');
    const nameField = page.locator('.library-form input').first();
    await nameField.waitFor({ timeout: 5000 });
    const suggested = await nameField.inputValue();
    const formPreview = await page.locator('.library-form > .library-form__preview .ML__latex').count();
    check('the Name field starts empty under a rendered preview', suggested === '' && formPreview === 1, suggested);
    await nameField.fill('Area $\\pi r^2$');
    const namePreview = await page
      .locator('.library-form__name-preview .name-maths')
      .waitFor({ timeout: 5000 })
      .then(() => true, () => false);
    check('a name with maths shows it rendered under the Name field', namePreview);
    await nameField.press('Enter');
    await openTab('library');
    const row = page.locator('.library-row__insert', { has: page.locator('.name-maths') }).first();
    const listed = await row.waitFor({ timeout: 5000 }).then(() => true, () => false);
    check('the name renders its maths in the Library tab', listed);
    const label = listed ? await row.getAttribute('aria-label') : '';
    check('the name is spoken as words', /^Insert formula, Area /.test(label ?? '') && !(label ?? '').includes('$'), label ?? '');
    const laidOut = await page.evaluate(() => {
      const maths = document.querySelector('.library-row .ML__latex');
      return maths ? getComputedStyle(maths).display === 'inline-block' : false;
    });
    check('rendered previews get MathLive\'s layout styles', laidOut);
  });

  await section('custom shortcuts', async () => {
    // 6b'. In the Shortcuts tab the common set lands in real
    //      chrome.storage.local, a trigger from it confirms in the field, and
    //      at 320px every control of the mode is on screen.
    await openTab('customShortcuts');
    await page.locator('.mode--customShortcuts button:visible', { hasText: /^Add common shortcuts$/ }).click();
    await page.locator('.mode--customShortcuts .library-row__insert').first().waitFor({ timeout: 5000 });
    const stored = await untilStored(
        () => chrome.storage.local.get('shortcuts').then((r) => (r.shortcuts?.entries?.length ?? 0) >= 40),
        undefined,
        { timeout: 5000 },
      )
      .then(() => true, () => false);
    check('the common shortcuts are stored in chrome.storage.local', stored);

    const wideWindow = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 800 });
    await page.waitForTimeout(200);
    const offscreen = await page.evaluate(() =>
      [...document.querySelectorAll('.mode--customShortcuts button, .mode--customShortcuts input')]
        .filter((el) => el.checkVisibility())
        .map((el) => ({ el, rect: el.getBoundingClientRect() }))
        .filter(({ rect }) => rect.left < 0 || rect.right > 320)
        .map(({ el }) => el.textContent.trim() || el.id || el.className),
    );
    check(
      'every control in the Shortcuts tab is on screen at 320px',
      offscreen.length === 0,
      `outside the viewport: ${offscreen.slice(0, 4).join(', ')}`,
    );
    if (wideWindow) await page.setViewportSize(wideWindow);
    await openTab('symbols');

    await page.evaluate(() => document.querySelector('math-field').setValue(''));
    await focusField();
    await page.keyboard.type('\\al');
    await page.keyboard.press('Space');
    const expanded = await page
      .waitForFunction(
        () => document.querySelector('math-field')?.getValue('latex').includes('\\alpha'),
        undefined,
        { timeout: 5000 },
      )
      .then(() => true, () => false);
    check(
      'a common shortcut confirms in the field',
      expanded,
      `the field holds ${JSON.stringify(await fieldLatex())}`,
    );
    await page.evaluate(() => document.querySelector('math-field').setValue(''));
  });

  await section('a 2,000-entry library', async () => {
    // 6c. A 2,000-entry synthetic library renders and scrolls responsively –
    //     previews are lazy, so opening the mode must not render 2,000 formulae.
    //     The budgets are smoke-level: wide enough for a loaded runner, with the
    //     measured figure printed so a slide is visible before it fails.
    await page.evaluate(() => {
      const entries = Array.from({ length: 2000 }, (_, i) => ({
        id: `seed-${i}`,
        name: `Synthetic entry ${i}`,
        body: `x_{${i}}+\\frac{${i}}{2}`,
        created: i,
        modified: i,
        uses: 0,
      }));
      return chrome.storage.local.set({ library: { version: 1, entries } });
    });
    await reloadPanel();
    const tabOpenStart = Date.now();
    await openTab('library');
    await page.locator('.library-row').first().waitFor({ timeout: 10000 });
    const tabOpenMs = Date.now() - tabOpenStart;
    check(`a 2,000-entry library opens responsively (${tabOpenMs} ms, smoke budget 10 s)`, tabOpenMs < 10000);
    const scrollFrameMs = await page.evaluate(async () => {
      const list = document.querySelector('.library-panel__list');
      const t0 = performance.now();
      list.scrollTop = list.scrollHeight / 2;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      list.scrollTop = list.scrollHeight;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return (performance.now() - t0) / 2;
    });
    check(
      `a 2,000-entry library scrolls without jank (${scrollFrameMs.toFixed(0)} ms/frame, smoke budget 250 ms)`,
      scrollFrameMs < 250,
    );
    // Each filter keystroke rebuilds every matching row, so the handler plus
    // the next painted frame must stay within a few frames at 2,000 entries.
    const filterKeystrokeMs = await page.evaluate(async () => {
      const filter = document.getElementById('library-filter');
      const samples = [];
      for (const value of ['S', 'Sy', 'Syn', 'Synt', 'Synth']) {
        filter.value = value;
        const t0 = performance.now();
        filter.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        samples.push(performance.now() - t0);
      }
      filter.value = '';
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      return Math.max(...samples);
    });
    check(
      `filtering a 2,000-entry library keeps up with typing (${filterKeystrokeMs.toFixed(0)} ms/keystroke, smoke budget 250 ms)`,
      filterKeystrokeMs < 250,
    );
    // Inserting must not rebuild the list: the activated button stays in the
    // document with focus, so a second Enter inserts again.
    const insertFromList = await page.evaluate(async () => {
      const button = document.querySelector('.library-row__insert');
      button.focus();
      const t0 = performance.now();
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return {
        ms: performance.now() - t0,
        connected: button.isConnected,
        focused: document.activeElement === button,
        id: button.closest('.library-row')?.dataset.id ?? null,
      };
    });
    check(
      `inserting from a 2,000-entry library keeps the row and its focus (${insertFromList.ms.toFixed(0)} ms, smoke budget 250 ms)`,
      insertFromList.connected && insertFromList.focused && insertFromList.ms < 250,
    );
    // Leave storage clean for the checks that follow – once the use count's
    // debounced write has landed, so it cannot write the library back.
    await storedLibraryEntryHas({ id: insertFromList.id, uses: 1 });
    await page.evaluate(() => chrome.storage.local.remove('library'));
  });

  await section('library category filter', async () => {
    // The category control appears only for a library with categories, is a
    // labelled select a keyboard can drive, and narrows the list with the
    // text search; an empty result names the way out.
    await page.evaluate(() =>
      chrome.storage.local.set({
        library: { version: 1, entries: [{ id: 'own-1', name: 'Own', body: 'x', created: 1, modified: 1, uses: 0 }] },
      }),
    );
    await reloadPanel();
    await openTab('library');
    await page.locator('.library-row').first().waitFor({ timeout: 5000 });
    check('the category filter is hidden while no entry has a category', !(await page.locator('#library-category').isVisible()));
    await page.locator('.library-row__edit').first().click();
    await page.getByLabel('Category (optional)').fill(' Algebra ');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.locator('#library-category').waitFor({ state: 'visible', timeout: 5000 });
    check(
      'a category set in the edit form appears in the filter at once',
      (await page.locator('#library-category option').allTextContents()).join('|') === 'All categories|Algebra',
    );
    // An edit still waiting to be written stays on top of a stored library
    // that lands meanwhile, so the edit is stored before the next library is.
    await untilStored(() =>
      chrome.storage.local.get('library').then((r) => r.library?.entries?.[0]?.category === 'Algebra'),
    );
    await page.evaluate(() => {
      const entry = (i, name, category) => ({
        id: `cat-${i}`,
        name,
        body: `x_{${i}}`,
        created: i,
        modified: i,
        uses: 0,
        ...(category ? { category } : {}),
      });
      return chrome.storage.local.set({
        library: {
          version: 1,
          entries: [entry(1, 'Alpha', 'Algebra'), entry(2, 'Beta', 'Statistics'), entry(3, 'Gamma', 'Statistics')],
        },
      });
    });
    await reloadPanel();
    await openTab('library');
    const select = page.getByLabel('Category', { exact: true });
    await select.waitFor({ timeout: 5000 });
    const rows = page.locator('.library-row');
    check('the category filter lists every category once', (await select.locator('option').allTextContents()).join('|') === 'All categories|Algebra|Statistics');
    await select.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => document.querySelectorAll('.library-row').length === 2);
    check('choosing a category from the keyboard narrows the list', (await rows.count()) === 2);
    await page.locator('#library-filter').fill('alpha');
    await page.waitForFunction(() => document.querySelectorAll('.library-row').length === 0);
    const emptyText = await page.locator('.library-panel .palette__empty').textContent();
    check('a category and search with no match say so', emptyText === 'No formulae match', emptyText ?? '');
    await page.locator('#library-filter').fill('');
    await select.selectOption({ label: 'All categories' });
    await page.waitForFunction(() => document.querySelectorAll('.library-row').length === 3);
    check('All categories shows the whole library again', (await rows.count()) === 3);
    await page.evaluate(() => chrome.storage.local.remove('library'));
  });

  await section('speech data', async () => {
    // 7. Speech data is positively served from the extension itself: the SRE
    //    warm-up (after 2 s without input, or on Read aloud) must fetch its
    //    locale maps from the extension origin – the one asset with a remote
    //    default that would otherwise silently break the offline invariant.
    const sawLocalMathmaps = () => extensionRequests.some((url) => /\/sre\/mathmaps\/.+\.json$/.test(url));
    for (let waited = 0; !sawLocalMathmaps() && waited < 5000; waited += 250) {
      await page.waitForTimeout(250);
    }
    check('speech locale maps load from the extension origin', sawLocalMathmaps());

    // Read aloud sends the speech engine's own wording to the synthesiser,
    // not the field's fallback text (which says "x squared" as "x  squared"
    // with quoted, capitalised letters).
    // Headless Chromium has no voices; offer one local and one remote voice
    // as Chrome lists them on a desktop, so the choice between them is real.
    await page.evaluate(() => {
      window.__spoken = [];
      window.__voices = [
        { name: 'Google UK English Female', lang: 'en-GB', localService: false, default: true, voiceURI: 'Google UK English Female' },
        { name: 'Daniel', lang: 'en-GB', localService: true, default: false, voiceURI: 'Daniel' },
      ];
      window.SpeechSynthesisUtterance = class {
        constructor(text) {
          this.text = text;
          this.voice = null;
        }
        addEventListener() {}
      };
      speechSynthesis.getVoices = () => window.__voices;
      speechSynthesis.speak = (utterance) => window.__spoken.push(utterance);
    });
    const spokenFor = async (latex) => {
      await page.evaluate((value) => {
        window.__spoken.length = 0;
        document.querySelector('math-field').setValue(value);
      }, latex);
      await page.locator('.actions-bar > button.btn--quiet').click();
      await page.waitForFunction(() => window.__spoken.length > 0, null, { timeout: 10000 });
      const text = await page.evaluate(() => window.__spoken[0].text);
      // The button is a toggle: put it back to rest for the next reading.
      await page.locator('.actions-bar > button.btn--quiet').click();
      return text;
    };
    const half = await spokenFor('\\frac{1}{2}');
    check('Read aloud says a simple fraction in ClearSpeak', half === 'one half', half);
    const quadratic = await spokenFor('x^2+3x');
    check('Read aloud says a power and a product in ClearSpeak', quadratic === 'x squared plus 3 x', quadratic);
    const voiceUsed = await page.evaluate(() => window.__spoken[0]?.voice?.name);
    check('Read aloud uses the local voice, never the remote one', voiceUsed === 'Daniel', voiceUsed);

    // With only remote voices, nothing goes to the synthesiser and the
    // result line says what to install.
    await page.evaluate(() => {
      window.__voices = window.__voices.filter((voice) => !voice.localService);
      window.__spoken.length = 0;
      document.querySelector('math-field').setValue('x');
    });
    await page.locator('.actions-bar > button.btn--quiet').click();
    const noVoice = await page
      .waitForFunction(() => /No voice installed/.test(document.querySelector('.actions-bar__status')?.textContent ?? ''), null, { timeout: 5000 })
      .then(() => true, () => false);
    check(
      'with only remote voices Read aloud sends nothing and says so',
      noVoice && (await page.evaluate(() => window.__spoken.length)) === 0,
      await page.evaluate(() => document.querySelector('.actions-bar__status')?.textContent),
    );

    // The field's own spoken text – what a screen reader hears as the caret
    // moves – comes from the same engine, in the same style, and follows
    // the Speech style setting.
    const fieldSpeaks = (expected) =>
      page
        .waitForFunction(
          (want) => {
            const field = document.querySelector('math-field');
            field.setValue('\\sqrt{x}');
            return field.getValue('spoken').trim() === want;
          },
          expected,
          { timeout: 10000 },
        )
        .then(() => true, () => false);
    const fieldSpoken = () => page.evaluate(() => document.querySelector('math-field').getValue('spoken'));
    check('the field speaks in ClearSpeak like Read aloud', await fieldSpeaks('the square root of x'), await fieldSpoken());
    await openSettings();
    await openGroup('speech');
    await page.locator('#set-ruleset').selectOption('mathspeak');
    check('the field switches to MathSpeak with the setting', await fieldSpeaks('StartRoot x EndRoot'), await fieldSpoken());
    await page.locator('#set-ruleset').selectOption('clearspeak');
    check('the field switches back to ClearSpeak', await fieldSpeaks('the square root of x'), await fieldSpoken());
    await page.evaluate(() => document.querySelector('math-field').setValue(''));
  });

  await section('more source formats and Nemeth braille', async () => {
    // Show as offers AsciiMath, Typst, spoken text and Nemeth braille, all
    // read-only, and the Copy beside it copies what is shown. Braille comes
    // from the same engine as speech, so speech must still be speech after.
    await reloadPanel();
    if (!(await page.locator('details.source').evaluate((el) => el.open))) {
      await page.locator('details.source > summary').click();
    }
    await page.evaluate(() => {
      document.querySelector('math-field').setValue('\\frac{1}{2}');
      window.__clipboard = [];
      navigator.clipboard.writeText = (text) => {
        window.__clipboard.push(text);
        return Promise.resolve();
      };
    });
    const source = page.locator('#source-input');
    const shows = (format, test) =>
      page
        .locator('#display-format')
        .selectOption(format)
        .then(() =>
          page.waitForFunction(
            ([pattern]) => new RegExp(pattern, 'u').test(document.querySelector('#source-input').value),
            [test.source],
            { timeout: 10000 },
          ),
        )
        .then(() => true, () => false);
    check('Show as AsciiMath shows AsciiMath', await shows('asciimath', /^\(1\)\/\(2\)$/), await source.inputValue());
    check('AsciiMath is read-only', await source.evaluate((el) => el.readOnly));
    await page.evaluate(() => document.querySelector('math-field').setValue('\\binom{n}{k}'));
    check('Show as Typst shows Typst', await shows('typst', /^binom\(\s*n\s*,\s*k\s*\)$/), await source.inputValue());
    await page.evaluate(() => document.querySelector('math-field').setValue('\\frac{1}{2}'));
    check('Show as Spoken text shows the words', await shows('speech', /^one half$/), await source.inputValue());
    // The box may mark a line break before the fraction line; Copy takes the cells alone.
    check('Show as Nemeth braille shows braille cells', await shows('braille', /^⠹⠂\u200b?⠌⠆⠼$/), await source.inputValue());
    check(
      'the Nemeth maps load from the extension origin',
      extensionRequests.some((url) => url.endsWith('/sre/mathmaps/nemeth.json')),
    );
    const brailleFont = await source.evaluate((el) => getComputedStyle(el).fontFamily);
    check('braille is set in a braille face', /Segoe UI Symbol/.test(brailleFont), brailleFont);

    await page.locator('#source-copy').click();
    await page.waitForFunction(() => window.__clipboard.length > 0, undefined, { timeout: 5000 }).catch(() => {});
    check('Copy copies the braille shown', (await page.evaluate(() => window.__clipboard[0])) === '⠹⠂⠌⠆⠼');
    await page
      .waitForFunction(() => document.querySelector('#sr-status')?.textContent?.includes('Copied as Nemeth'), undefined, { timeout: 5000 })
      .catch(() => {});
    const status = await page.locator('#sr-status').textContent();
    check('the copy is announced', status.includes('Copied as Nemeth braille. Paste into your document.'), status);

    // Speech after braille: the field's own announcements and Read aloud.
    const fieldSpoken = await page.evaluate(() => {
      const field = document.querySelector('math-field');
      field.setValue('\\sqrt{x}');
      return field.getValue('spoken').trim();
    });
    check('the field still speaks after braille', fieldSpoken === 'the square root of x', fieldSpoken);
    await page.evaluate(() => {
      window.__spoken = [];
      // Read aloud speaks only through a local voice; headless Chromium has none.
      const local = { name: 'Daniel', lang: 'en-GB', localService: true, default: true, voiceURI: 'Daniel' };
      speechSynthesis.getVoices = () => [local];
      window.SpeechSynthesisUtterance = class {
        constructor(text) {
          this.text = text;
          this.voice = null;
        }
        addEventListener() {}
      };
      speechSynthesis.speak = (utterance) => window.__spoken.push(utterance.text);
      document.querySelector('math-field').setValue('\\frac{1}{2}');
    });
    await page.locator('.actions-bar > button.btn--quiet').click();
    await page.waitForFunction(() => window.__spoken.length > 0, null, { timeout: 10000 }).catch(() => {});
    const readAloud = await page.evaluate(() => window.__spoken[0]);
    check('Read aloud still speaks after braille', readAloud === 'one half', readAloud);
    await page.locator('.actions-bar > button.btn--quiet').click();

    await page.locator('#display-format').selectOption('latex');
    await page.evaluate(() => document.querySelector('math-field').setValue(''));
  });

  await section('focus survives a Recent insert and a hidden palette', async () => {
    // 7. Two keyboard paths that used to leave focus on <body>. The Recent
    //    tab rebuilds its grid when a key is used, and hiding the palette
    //    takes a focused key off screen.
    await reloadPanel();
    await page.locator('.palette__tab').first().click();
    const recentKey = page.locator('.palette__grid:visible .palette__btn').first();
    await recentKey.waitFor({ timeout: 5000 });
    await recentKey.focus();
    await page.keyboard.press('Space');
    await page.waitForTimeout(300);
    check(
      'a key pressed in the Recent category keeps focus in the grid',
      await page.evaluate(() => document.activeElement?.classList.contains('palette__btn') === true),
      await page.evaluate(() => document.activeElement?.tagName),
    );
    await setSymbolsShown(false);
    const rescued = await page
      .waitForFunction(() => document.activeElement?.tagName === 'MATH-FIELD', undefined, { timeout: 5000 })
      .then(() => true, () => false);
    check('hiding the palette moves focus to the field', rescued, await page.evaluate(() => document.activeElement?.tagName));
    await setSymbolsShown(true);
    await page.locator('.palette__tab').first().waitFor({ state: 'visible', timeout: 5000 });
  });

  await section('copy as image', async () => {
    // Copy as image, pressed from the keyboard, puts a PNG and an HTML
    // <img> carrying the spoken text as alt on the clipboard, drawn on the
    // panel's own origin.
    await reloadPanel();
    // Reading the clipboard back needs a permission the panel itself never asks for.
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    await page.evaluate(() => {
      const field = document.querySelector('math-field');
      field.setValue('\\frac{a}{b}');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const source = page.locator('details.source');
    const wasOpen = await source.evaluate((el) => el.open);
    if (!wasOpen) await page.locator('details.source > summary').click();
    await page.locator('#copy-image-button').focus();
    await page.keyboard.press('Enter');
    const status = page.locator('.actions-bar__status');
    await status.filter({ hasText: 'Copied as an image' }).waitFor({ timeout: 10000 });
    check('the result line says the image was copied', (await status.textContent()).includes('Paste into your document'));
    const clip = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      const png = await item.getType('image/png');
      const bitmap = await createImageBitmap(png);
      const html = await (await item.getType('text/html')).text();
      return { types: item.types, width: bitmap.width, height: bitmap.height, html };
    });
    check('the clipboard holds a PNG and an HTML image', clip.types.includes('image/png') && clip.types.includes('text/html'), clip.types.join(', '));
    check('the PNG has the equation in it', clip.width > 20 && clip.height > 40, `${clip.width}×${clip.height}`);
    const alt = /alt="([^"]*)"/.exec(clip.html)?.[1] ?? '';
    check('the HTML image carries the spoken text as alt', /\ba\b.*\bb\b/.test(alt), alt);
    check('focus stays on Copy as image', await page.evaluate(() => document.activeElement?.id === 'copy-image-button'));
    if (!wasOpen) {
      await page.locator('details.source > summary').click();
      await storedSettingsHave({ sourceOpen: false });
    }
  });

  await section('the equation survives a reload', async () => {
    // 7a. The field's LaTeX is kept in chrome.storage.session, so a reload
    //     (or a close and reopen) brings the equation back.
    await page.evaluate(() => document.querySelector('math-field').setValue(''));
    await focusField();
    await page.keyboard.type('k+7');
    await untilStored(
      () => chrome.storage.session.get('draft').then((r) => r.draft === 'k+7'),
      undefined,
      { timeout: 5000 },
    );
    await reloadPanel({ keepEquation: true });
    const kept = await page
      .waitForFunction(() => document.querySelector('math-field').getValue('latex') === 'k+7', undefined, { timeout: 5000 })
      .then(() => true, () => false);
    check('the equation is back after a reload', kept, await page.evaluate(() => document.querySelector('math-field').getValue('latex')));
  });

  await section('typing straight after opening', async () => {
    // 7b. Start-up work must not block keys typed the moment the panel
    //     opens. A fresh panel at 4× CPU throttle types straight after
    //     focus; the speech engine and the symbol index must wait for a
    //     pause, and no task may hold the main thread for long. Typing
    //     tasks here run near 60 ms, and the speech engine's set-up over
    //     400 ms, so the limit leaves room for slower machines.
    const LONGEST_TASK_LIMIT_MS = 200;
    const probe = await context.newPage();
    try {
      await probe.setViewportSize({ width: 400, height: 900 });
      await probe.addInitScript(() => {
        window.__longTasks = [];
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) window.__longTasks.push({ start: entry.startTime, duration: entry.duration });
        }).observe({ type: 'longtask', buffered: true });
      });
      const cdp = await context.newCDPSession(probe);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      const requests = [];
      probe.on('request', (request) => requests.push({ file: request.url().split('/').pop(), typing: Boolean(probe.__typing) }));
      await probe.goto(`chrome-extension://${extensionId}/${panelPath}`);
      await probe.waitForFunction(() => document.activeElement?.tagName === 'MATH-FIELD', undefined, { timeout: 30000 });
      const fontsBeforeFocus = requests.filter((r) => /^KaTeX_.*\.woff2$/.test(r.file)).length;
      const typingFrom = await probe.evaluate(() => performance.now());
      probe.__typing = true;
      for (const key of 'x+y=2ab-c+d=e+f-g=h+i') {
        await probe.keyboard.type(key);
        await probe.waitForTimeout(100);
      }
      probe.__typing = false;
      const longest = await probe.evaluate(
        (from) => Math.round(Math.max(0, ...window.__longTasks.filter((t) => t.start >= from).map((t) => t.duration))),
        typingFrom,
      );
      const lazy = requests.filter((r) => r.typing && /^(sre-|symbol-index-|minisearch|base\.json|en\.json|nemeth\.json)/.test(r.file));
      check('the speech engine and symbol index wait for a pause in typing', lazy.length === 0, lazy.map((r) => r.file).join(', '));
      check(`no task over ${LONGEST_TASK_LIMIT_MS} ms while typing straight after opening`, longest <= LONGEST_TASK_LIMIT_MS, `longest ${longest} ms`);
      check('only the maths fonts in use load before the field takes focus', fontsBeforeFocus <= 4, `${fontsBeforeFocus} KaTeX files`);
    } finally {
      await probe.close();
    }
  });

  await section('LaTeX cannot fetch a remote address', async () => {
    // 7c. LaTeX that names a URL must not reach it. A local server stands in
    //     for the remote host, and a second page keeps the refusal Chrome
    //     logs out of the main page's error count.
    const hits = [];
    const server = createServer((request, response) => {
      hits.push(request.url);
      response.end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const probe = await context.newPage();
    try {
      await probe.goto(`chrome-extension://${extensionId}/${panelPath}`);
      await probe.locator('math-field').waitFor({ timeout: 15000 });
      const outcome = await probe.evaluate(async (port) => {
        const url = `http://127.0.0.1:${port}/beacon.png`;
        // The policy's refusal is the proof that the page tried: without it,
        // an empty hit list could mean the request had not been made yet.
        const refused = new Promise((resolve) => {
          document.addEventListener('securitypolicyviolation', (event) => {
            if (event.blockedURI.includes('/beacon.png')) resolve(true);
          });
          setTimeout(() => resolve(false), 5000);
        });
        const field = document.querySelector('math-field');
        field.setValue(`\\htmlStyle{background-image:url(${url})}{x}`);
        // MathLive may drop the URL itself, so a box styled outside it makes
        // sure the page has something to fetch in the same frame.
        const control = document.createElement('div');
        control.style.cssText = `width:8px;height:8px;background-image:url(${url}?control)`;
        document.body.append(control);
        return { kept: field.getValue().includes('beacon.png'), refused: await refused };
      }, server.address().port);
      check('the field keeps the LaTeX that names a URL', outcome.kept, 'the field dropped the URL, so the next check proves nothing');
      check('the policy refuses a URL the page tries to load', outcome.refused, 'no refusal seen, so the next check proves nothing');
      check('LaTeX with a URL makes no request', hits.length === 0, hits.join(', '));
    } finally {
      await probe.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  await section('errors and traffic', async () => {
    // 8. No genuine errors and no non-extension traffic during any of the above.
    check('no console or page errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
    check('no failed or external requests (offline invariant)', badRequests.length === 0, badRequests.slice(0, 3).join(' | '));
  });

  await page.close();
} catch (error) {
  failures++;
  console.error(`  FAIL  ${String(error?.message ?? error)}`);
} finally {
  await context.close();
  rmSync(userDataDir, { recursive: true, force: true });
}

if (failures > 0) {
  console.error(`\n${failures} extension smoke failure(s)`);
  process.exit(1);
}
console.log('\nAll extension smoke checks passed.');
