// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { buildShortcutHints } from './shortcuts-view';

describe('keyboard shortcuts reference', () => {
  it('renders the default bindings without chrome.commands', () => {
    const list = buildShortcutHints();
    expect(list.textContent).toContain('Open or close the panel');
    expect(list.textContent).toContain('Ctrl+Shift+U');
    expect(list.textContent).toContain('Show or hide the tabs');
  });

  it('always lists the panel-local shortcuts and the Chrome link', () => {
    const list = buildShortcutHints();
    const rows = Array.from(list.querySelectorAll('.shortcut-list__row')).map(
      (row) => row.querySelector('.shortcut-list__desc')?.textContent,
    );
    expect(rows).toEqual(
      expect.arrayContaining([
        'Quick copy',
        'Save to library',
        'Search for a symbol',
        'Find a command',
        'Choose from the command list',
        'Insert the command',
        'Add a matrix row',
        'Add a matrix column',
        'Undo',
        'Redo',
      ]),
    );
    expect(list.querySelector('a')?.textContent).toContain('Change shortcuts in Chrome');
  });

  it('lists both redo keys on a PC keyboard', () => {
    const list = buildShortcutHints();
    const redo = Array.from(list.querySelectorAll('.shortcut-list__row')).find(
      (row) => row.querySelector('.shortcut-list__desc')?.textContent === 'Redo',
    );
    expect(redo?.textContent).toContain('Ctrl+Y or Ctrl+Shift+Z');
  });

  it('draws each key of a combination as its own chip', () => {
    const list = buildShortcutHints();
    const redo = Array.from(list.querySelectorAll('.shortcut-list__row')).find(
      (row) => row.querySelector('.shortcut-list__desc')?.textContent === 'Redo',
    );
    const combos = Array.from(redo?.querySelectorAll('kbd.shortcut-list__combo') ?? []);
    expect(combos.map((combo) => Array.from(combo.querySelectorAll('.keycap'), (key) => key.textContent))).toEqual([
      ['Ctrl', 'Y'],
      ['Ctrl', 'Shift', 'Z'],
    ]);
  });
});
