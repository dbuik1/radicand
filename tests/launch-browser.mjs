/**
 * Shared headless-Chromium launcher for the e2e, a11y and extension suites,
 * tolerating environments without a Playwright-downloaded browser (CI
 * containers, system Chromium installs). Set CHROME_PATH to force a specific
 * binary.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

/**
 * Where Playwright keeps its browsers: PLAYWRIGHT_BROWSERS_PATH when set
 * (`0` means inside node_modules, where Playwright's own resolution looks),
 * else the platform's cache folder.
 */
function playwrightCacheRoots() {
  const roots = [];
  const custom = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (custom && custom !== '0') roots.push(custom);
  if (process.platform === 'win32') {
    roots.push(path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'ms-playwright'));
  } else if (process.platform === 'darwin') {
    roots.push(path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'));
  } else {
    roots.push(path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache'), 'ms-playwright'));
  }
  return roots;
}

/**
 * The full Chromium binary inside one cached revision, per platform: newer
 * revisions ship Chrome for Testing in `chrome-<os><arch>`, older ones
 * Chromium in `chrome-<os>`.
 */
const REVISION_BINARIES = {
  win32: [
    ['chrome-win64', 'chrome.exe'],
    ['chrome-win', 'chrome.exe'],
  ],
  darwin: [
    ['chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
    ['chrome-mac-x64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
    ['chrome-mac-arm64', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'],
    ['chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'],
  ],
  linux: [
    ['chrome-linux64', 'chrome'],
    ['chrome-linux', 'chrome'],
  ],
};

/**
 * The newest full Chromium already in Playwright's cache. A machine that
 * upgraded Playwright without re-downloading still holds an older
 * revision, which runs these suites fine.
 */
function newestCachedChromium() {
  const binaries = REVISION_BINARIES[process.platform] ?? REVISION_BINARIES.linux;
  for (const cache of playwrightCacheRoots()) {
    let revisions;
    try {
      revisions = fs
        .readdirSync(cache)
        .map((name) => /^chromium-(\d+)$/.exec(name))
        .filter(Boolean)
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .map((match) => match[0]);
    } catch {
      continue;
    }
    for (const revision of revisions) {
      for (const parts of binaries) {
        const binary = path.join(cache, revision, ...parts);
        if (fs.existsSync(binary)) return binary;
      }
    }
  }
  return undefined;
}

const CANDIDATES = [
  process.env.CHROME_PATH,
  // A pre-provisioned browser store (e.g. a CI image) often carries a stable
  // `chromium` entry point even when its revision differs from the one this
  // Playwright version would download.
  process.env.PLAYWRIGHT_BROWSERS_PATH &&
    `${process.env.PLAYWRIGHT_BROWSERS_PATH}/chromium`,
  newestCachedChromium(),
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter(Boolean);

/**
 * Run `launch` with Playwright's own browser resolution first (executablePath
 * undefined), then retry with each candidate executable. The one home for the
 * fallback policy, shared by both launchers below.
 */
async function withExecutableFallback(launch) {
  try {
    return await launch(undefined);
  } catch (error) {
    for (const executablePath of CANDIDATES) {
      if (!fs.existsSync(executablePath)) continue;
      try {
        return await launch(executablePath);
      } catch {
        /* try next */
      }
    }
    throw error;
  }
}

/**
 * Launch the full Chromium binary, as users run, not Playwright's default
 * headless shell: the shell draws canvas text without the page's web
 * fonts, so the Copy as image specs measured a fallback serif there.
 */
export function launchBrowser() {
  return withExecutableFallback((executablePath) =>
    chromium.launch({
      args: ['--no-sandbox'],
      ...(executablePath ? { executablePath } : { channel: 'chromium' }),
    }),
  );
}

/**
 * Launch a persistent context with an unpacked extension loaded from
 * `extensionDir` – how the extension smoke lane (tests/ext) drives the real
 * built extension. Extensions only work in the FULL Chromium binary's new
 * headless mode: a bare `headless: true` would make Playwright pick its
 * extension-incapable headless shell, so the first attempt pins
 * `channel: 'chromium'` (the full binary). The fallback candidates are full
 * Chromium builds already; `channel` must be omitted alongside an explicit
 * executable.
 */
export function launchExtensionContext(extensionDir, userDataDir) {
  const args = [
    `--disable-extensions-except=${extensionDir}`,
    `--load-extension=${extensionDir}`,
    '--no-sandbox',
  ];
  return withExecutableFallback((executablePath) =>
    chromium.launchPersistentContext(userDataDir, {
      headless: true,
      args,
      ...(executablePath ? { executablePath } : { channel: 'chromium' }),
    }),
  );
}
