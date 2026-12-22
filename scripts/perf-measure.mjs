/**
 * Panel performance, measured on the built extension in `dist/` (run
 * `npm run build` first). Opens the side panel as a real unpacked extension
 * at 400×900, at 1× and 4× CPU throttle, and reports per throttle:
 *
 * - time to a focused field (median of the warm opens);
 * - the longest main-thread task, and the slowest key to its next frame,
 *   while typing straight after focus;
 * - which lazy chunks (speech engine, symbol index) load while typing;
 * - how many KaTeX font files load before focus;
 * - the first symbol search, focus to results;
 * - draw recognition for a quick four-stroke "#", last stroke to result.
 *
 * Usage: node scripts/perf-measure.mjs [--dist DIR] [--opens N] [--throttle 1,4] [--json]
 * Numbers vary with the machine; compare runs from the same one, e.g. a
 * copy of `dist/` built before a change against one built after it.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchExtensionContext } from '../tests/launch-browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
};
const DIST = path.resolve(arg('dist', path.join(ROOT, 'dist')));
const OPENS = Number(arg('opens', 5));
const THROTTLES = String(arg('throttle', '1,4')).split(',').map(Number);
const KEYS = 'x+y=2ab-c+d=e+f-g=h+i';

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

const userDataDir = mkdtempSync(path.join(tmpdir(), 'perf-'));
const context = await launchExtensionContext(DIST, userDataDir);
await context.addInitScript(() => {
  window.__longTasks = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      window.__longTasks.push({ start: entry.startTime, duration: entry.duration });
    }
  }).observe({ type: 'longtask', buffered: true });
  document.addEventListener(
    'focusin',
    (event) => {
      if (window.__focusAt === undefined && event.target?.tagName === 'MATH-FIELD') {
        window.__focusAt = performance.now();
        window.__focusWall = Date.now();
      }
    },
    true,
  );
});
let [worker] = context.serviceWorkers();
if (!worker) worker = await context.waitForEvent('serviceworker');
const panelUrl = `chrome-extension://${new URL(worker.url()).host}/src/sidepanel/index.html`;

/** Open the panel in a fresh page at the given throttle. */
async function openPanel(throttle) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 400, height: 900 });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  const requests = [];
  page.on('request', (request) => requests.push({ file: request.url().split('/').pop(), at: Date.now() }));
  await page.goto(panelUrl);
  await page.waitForFunction(() => window.__focusAt !== undefined, undefined, { timeout: 30000 });
  return { page, requests };
}

async function bootAndType(throttle) {
  const { page, requests } = await openPanel(throttle);
  const focusAt = await page.evaluate(() => window.__focusAt);
  const focusWall = await page.evaluate(() => window.__focusWall);
  const fontsBeforeFocus = requests.filter((r) => /^KaTeX_.*\.woff2$/.test(r.file) && r.at <= focusWall).length;
  await page.evaluate(() => {
    window.__keyLatency = [];
    window.__typingFrom = performance.now();
    window.addEventListener(
      'keydown',
      (event) => {
        const pressed = event.timeStamp;
        requestAnimationFrame(() =>
          setTimeout(() => window.__keyLatency.push(performance.now() - pressed), 0),
        );
      },
      true,
    );
  });
  const typingFrom = Date.now();
  for (const key of KEYS) {
    await page.keyboard.type(key);
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(300);
  const typingTo = Date.now();
  const typed = await page.evaluate(() => ({
    longest: Math.max(0, ...window.__longTasks.filter((t) => t.start >= window.__typingFrom).map((t) => t.duration)),
    slowestKey: Math.max(...window.__keyLatency),
  }));
  const lazyWhileTyping = requests
    .filter((r) => r.at >= typingFrom && r.at <= typingTo && /^(sre-|symbol-index-|minisearch|en\.json|base\.json)/.test(r.file))
    .map((r) => r.file);
  await page.close();
  return { focusAt, fontsBeforeFocus, ...typed, lazyWhileTyping };
}

async function firstSymbolSearch(throttle) {
  const { page } = await openPanel(throttle);
  await page.locator('#tab-symbols').click();
  const box = page.locator('#symbol-search-input');
  await box.focus();
  const started = Date.now();
  await box.pressSequentially('sum');
  await page.locator('#symbol-search-listbox [role="option"]').first().waitFor({ timeout: 10000 });
  const ms = Date.now() - started;
  await page.close();
  return ms;
}

async function drawBurst(throttle) {
  const { page } = await openPanel(throttle);
  await page.locator('#tab-drawing').click();
  const surface = page.locator('.draw-find__surface');
  await surface.waitFor({ timeout: 10000 });
  await page.waitForTimeout(1500); // the recognition worker starts
  // Every ranking that arrives rebuilds the candidate list, even when it
  // shows the same symbols, so each rebuild marks one result.
  await page.evaluate(() => {
    window.__changes = [];
    new MutationObserver(() => window.__changes.push(performance.now())).observe(
      document.querySelector('.draw-find__list'),
      { childList: true },
    );
  });
  const box = await surface.boundingBox();
  const at = (x, y) => [box.x + x * box.width, box.y + y * box.height];
  const strokes = [
    [[0.4, 0.15], [0.35, 0.85]],
    [[0.65, 0.15], [0.6, 0.85]],
    [[0.2, 0.4], [0.8, 0.4]],
    [[0.2, 0.65], [0.8, 0.65]],
  ];
  const trials = [];
  for (let trial = 0; trial < 3; trial++) {
    await page.evaluate(() => {
      const clear = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Clear');
      if (clear && !clear.disabled) clear.click();
    });
    await page.waitForTimeout(500);
    let lastUp = 0;
    for (const [from, to] of strokes) {
      await page.mouse.move(...at(...from));
      await page.mouse.down();
      await page.mouse.move(...at(...to), { steps: 4 });
      await page.mouse.up();
      lastUp = await page.evaluate(() => performance.now());
    }
    await page.waitForTimeout(3000);
    trials.push(await page.evaluate((since) => (window.__changes.at(-1) ?? Number.NaN) - since, lastUp));
  }
  await page.close();
  return Math.round(median(trials));
}

const report = {};
try {
  for (const throttle of THROTTLES) {
    const runs = [];
    // The first open warms the browser's caches; it is not counted.
    await bootAndType(throttle);
    for (let i = 0; i < OPENS; i++) runs.push(await bootAndType(throttle));
    report[`${throttle}x`] = {
      focusMs: Math.round(median(runs.map((r) => r.focusAt))),
      longestTaskWhileTypingMs: Math.round(Math.max(...runs.map((r) => r.longest))),
      slowestKeyToFrameMs: Math.round(Math.max(...runs.map((r) => r.slowestKey))),
      lazyChunksWhileTyping: [...new Set(runs.flatMap((r) => r.lazyWhileTyping))],
      katexFontsBeforeFocus: median(runs.map((r) => r.fontsBeforeFocus)),
      firstSymbolSearchMs: await firstSymbolSearch(throttle),
      drawBurstLastStrokeToResultMs: await drawBurst(throttle),
    };
  }
} finally {
  await context.close();
  rmSync(userDataDir, { recursive: true, force: true });
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  for (const [throttle, row] of Object.entries(report)) {
    console.log(`\n${throttle} CPU`);
    for (const [name, value] of Object.entries(row)) {
      console.log(`  ${name.padEnd(32)} ${Array.isArray(value) ? value.join(', ') || 'none' : value}`);
    }
  }
}
