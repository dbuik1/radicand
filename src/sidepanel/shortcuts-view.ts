/**
 * Keyboard shortcuts reference: the read-only list that is the body of the
 * workspace's Keyboard shortcuts mode (opened from the Shortcuts tab). The
 * browser-registered bindings are read live where `chrome.commands` exists,
 * because the user can rebind them at chrome://extensions/shortcuts; the
 * panel-local shortcuts are always listed.
 */
import {
  COPY_SHORTCUT_LABEL,
  MATRIX_COLUMN_SHORTCUT_LABEL,
  MATRIX_ROW_SHORTCUT_LABEL,
  PANEL_SHORTCUT_LABEL,
  PRIMARY_MODIFIER_LABEL,
  REDO_SHORTCUT_LABEL,
  SAVE_SHORTCUT_LABEL,
  SEARCH_SHORTCUT_LABEL,
  SETTINGS_SHORTCUT_LABEL,
  SYMBOLS_SHORTCUT_LABEL,
} from './shortcut-labels';

/**
 * A real link to Chrome's shortcut-editing page. Chrome blocks extension
 * pages from navigating to `chrome://` URLs directly, so a plain click is
 * intercepted and routed through `chrome.tabs.create` instead (this does not
 * require the "tabs" permission). In contexts without `chrome.tabs` (e.g. the
 * unit-test harness, or a plain browser tab this file is opened in), the
 * anchor's normal `href` navigation is left to fall through, and Chrome
 * blocks it there.
 *
 * A genuine `<a>` gives Enter-key activation and correct AT semantics for
 * free, unlike a styled `<button>` or `<span>` standing in for a link.
 */
function buildShortcutsLink(): HTMLAnchorElement {
  const link = document.createElement('a');
  link.className = 'shortcut-list__link';
  link.href = 'chrome://extensions/shortcuts';
  link.textContent = 'Change shortcuts in Chrome…';
  link.addEventListener('click', (event) => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      event.preventDefault();
      chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }).catch((error: unknown) => {
        console.error('Failed to open the shortcuts page:', error);
      });
    }
    // Otherwise (no chrome.tabs, e.g. test harness) let the default `href`
    // navigation attempt proceed/fail as a plain link would.
  });
  return link;
}

/** Keys drawn as a symbol, by the name a screen reader says for them. */
const SPOKEN_KEYS: Record<string, string> = { '↑': 'Up arrow', '↓': 'Down arrow', ',': 'Comma' };

/** One key as a chip; a key drawn as a symbol is spoken by its name. */
function keycap(key: string): HTMLElement {
  const kbd = document.createElement('kbd');
  kbd.className = 'keycap';
  const spoken = SPOKEN_KEYS[key];
  if (spoken === undefined) {
    kbd.textContent = key;
  } else {
    const face = document.createElement('span');
    face.setAttribute('aria-hidden', 'true');
    face.textContent = key;
    const name = document.createElement('span');
    name.className = 'visually-hidden';
    name.textContent = spoken;
    kbd.append(face, name);
  }
  return kbd;
}

/**
 * The keys of one row. `, ` and ` or ` separate choices, and `+` joins the
 * keys of one combination, each its own chip ("Ctrl", "+", "Shift");
 * words that follow the keys, such as "then letters" after the backslash,
 * come after a `|`, so a key never holds a sentence.
 */
function keysFor(shortcut: string): (string | HTMLElement)[] {
  const [keys = '', words] = shortcut.split('|');
  const parts: (string | HTMLElement)[] = [];
  for (const token of keys.split(/(, | or )/)) {
    if (token === '') continue;
    if (token === ', ') {
      const comma = document.createElement('span');
      comma.className = 'shortcut-list__comma';
      comma.textContent = ',';
      parts.push(comma);
      continue;
    }
    if (token === ' or ') {
      parts.push(token);
      continue;
    }
    // A plus at the end is the key itself ("Ctrl++"), not a join.
    const combination = token.split(/\+(?!$)/);
    if (combination.length === 1) {
      parts.push(keycap(token));
      continue;
    }
    // Nested <kbd> is HTML's mark-up for keys pressed together.
    const combo = document.createElement('kbd');
    combo.className = 'shortcut-list__combo';
    combination.forEach((key, index) => {
      if (index > 0) {
        const plus = document.createElement('span');
        plus.className = 'shortcut-list__plus';
        plus.textContent = '+';
        combo.append(plus);
      }
      combo.append(keycap(key));
    });
    parts.push(combo);
  }
  if (words) parts.push(words);
  return parts;
}

/** One shortcut row: the action's name on the left, its keys on the right. */
function shortcutRow(description: string, shortcut: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'shortcut-list__row';

  const desc = document.createElement('span');
  desc.className = 'shortcut-list__desc';
  desc.textContent = description;

  // Each key is its own chip, so a narrow panel wraps between keys rather
  // than through one.
  const keys = document.createElement('span');
  keys.className = 'shortcut-list__keys';
  keys.append(...keysFor(shortcut));

  row.append(desc, keys);
  return row;
}

/** A titled group of rows, as the user guide groups them. */
function shortcutGroup(title: string, rows: readonly (readonly [string, string])[]): HTMLElement {
  const section = document.createElement('section');
  section.className = 'shortcut-list__group';
  const heading = document.createElement('h3');
  heading.className = 'shortcut-list__heading';
  heading.textContent = title;
  section.append(heading, ...rows.map(([description, shortcut]) => shortcutRow(description, shortcut)));
  return section;
}

/** Build the read-only keyboard shortcuts block (key chips and the Chrome link). */
export function buildShortcutHints(): HTMLElement {
  const list = document.createElement('div');
  list.className = 'shortcut-list';
  list.textContent = 'Loading…';

  // The browser commands' names here match the user guide's table, not
  // the longer descriptions Chrome shows on its own shortcuts page.
  const commandNames: Record<string, string> = {
    _execute_action: 'Open or close the panel',
    'toggle-symbols': 'Show or hide the tabs',
  };
  const defaults = [
    { description: commandNames['_execute_action']!, shortcut: PANEL_SHORTCUT_LABEL },
    { description: commandNames['toggle-symbols']!, shortcut: SYMBOLS_SHORTCUT_LABEL },
  ];
  const mod = PRIMARY_MODIFIER_LABEL;

  // The same groups and rows, in the same order and words, as the user
  // guide's Keyboard shortcuts section. The panel's own keys are never in
  // chrome.commands, so they are always listed.
  const renderList = (items: { description: string; shortcut: string }[]): void => {
    list.replaceChildren(
      shortcutGroup('Panel', [
        ...items.map((item) => [item.description, item.shortcut] as const),
        ['Search for a symbol', SEARCH_SHORTCUT_LABEL],
        ['Quick copy', COPY_SHORTCUT_LABEL],
        ['Save to library', SAVE_SHORTCUT_LABEL],
        ['Open Settings', SETTINGS_SHORTCUT_LABEL],
        ['Return to the equation', 'Esc'],
      ]),
      shortcutGroup('In the equation', [
        ['Find a command', '\\| then letters'],
        ['Choose from the command list', '↑ or ↓'],
        ['Insert the command', 'Enter, Tab or Space'],
        ['Dismiss the command list', 'Esc'],
        ['Build a fraction', '/'],
        ['Next empty slot', 'Tab'],
        ['Bold', `${mod}+B`],
        ['Italic', `${mod}+I`],
        ['Add a matrix row', MATRIX_ROW_SHORTCUT_LABEL],
        ['Add a matrix column', MATRIX_COLUMN_SHORTCUT_LABEL],
        ['Undo', `${mod}+Z`],
        ['Redo', REDO_SHORTCUT_LABEL],
      ]),
      buildShortcutsLink(),
    );
  };

  // Users can rebind these at chrome://extensions/shortcuts, so report the
  // live bindings where the API is available and treat `defaults` as a
  // fallback.
  if (typeof chrome !== 'undefined' && chrome.commands?.getAll) {
    chrome.commands
      .getAll()
      .then((commands) => {
        renderList(
          commands.map((cmd) => ({
            description: commandNames[cmd.name ?? ''] ?? cmd.description ?? 'Extension shortcut',
            shortcut: cmd.shortcut || 'Not set',
          })),
        );
      })
      .catch(() => renderList(defaults));
  } else {
    // Fallback when chrome.commands is not available (happy-dom in tests)
    renderList(defaults);
  }

  return list;
}
