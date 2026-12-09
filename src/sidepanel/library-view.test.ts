// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { EditorController } from './editor';

/**
 * The Library tab and the capture flow against the real (in-memory) store and
 * a stub editor: the contract is that a keyboard-only user can save,
 * find, insert, rename and delete without a pointer. Previews render
 * eagerly here (happy-dom has no IntersectionObserver) through the real
 * MathLive markup path.
 */
function stubEditor() {
  const insert = vi.fn();
  const focus = vi.fn();
  const element = {
    selectionIsCollapsed: true,
    selection: {},
    getValue: () => '',
    focus,
  };
  // Rows insert through insertEntry; one spy stands for both inserts.
  const editor = {
    insert,
    insertEntry: insert,
    focus,
    element,
    isEmpty: () => false,
    getLatex: () => 'x+1',
    getSpokenText: () => 'x plus 1',
  } as unknown as EditorController;
  return { editor, insert, focus, element };
}

async function freshModules() {
  vi.resetModules();
  vi.stubGlobal('chrome', undefined);
  const library = await import('./library');
  const view = await import('./library-view');
  const capture = await import('./library-capture');
  return { library, view, capture };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('library view', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('lists saved entries as [Insert][Edit] rows and inserts on activation', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'Pythagoras', body: 'a^2+b^2=c^2' });
    const { editor, insert } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);

    const insertBtn = panel.querySelector<HTMLButtonElement>('.library-row__insert')!;
    expect(insertBtn.getAttribute('aria-label')).toBe('Insert formula, Pythagoras');
    expect(insertBtn.querySelector('.library-row__verb')!.textContent).toBe('Insert formula');
    // The row is the name over its preview, with the trigger in its own
    // right-hand slot – never folded into the name.
    expect(insertBtn.querySelector('.library-row__text .library-row__name')!.textContent).toBe(
      'Pythagoras',
    );
    expect(insertBtn.querySelector('.library-row__text .library-row__preview')).not.toBeNull();
    expect(insertBtn.querySelector('.library-row__trigger')).toBeNull();
    insertBtn.click(); // detail 0 = keyboard: insert without moving focus
    expect(insert).toHaveBeenCalledWith('a^2+b^2=c^2', { focus: false });
    expect(library.getLibraryEntries()[0]!.uses).toBe(1);
  });

  it('renames through the Edit form', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'Old name', body: 'x' });
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);

    panel.querySelector<HTMLButtonElement>('.library-row__edit')!.click();
    const form = panel.querySelector<HTMLFormElement>('.library-form')!;
    const name = form.querySelector<HTMLInputElement>('input')!;
    name.value = 'New name';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(library.getLibraryEntries()[0]!.name).toBe('New name');
    // The row rebuilt with the new name.
    expect(
      panel.querySelector('.library-row__insert')!.getAttribute('aria-label'),
    ).toBe('Insert formula, New name');
  });

  it('requires a second press to delete, then offers a working undo', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'Keep me', body: 'x' });
    const savedId = library.getLibraryEntries()[0]!.id;
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);

    panel.querySelector<HTMLButtonElement>('.library-row__edit')!.click();
    const del = [...panel.querySelectorAll('button')].find((button) =>
      button.textContent!.startsWith('Delete'),
    )!;
    // Both states of the confirmation name what is deleted.
    expect(del.textContent).toBe('Delete “Keep me”');
    del.click();
    expect(library.getLibraryEntries()).toHaveLength(1); // armed, not deleted
    expect(del.textContent).toContain('Keep me');
    expect(del.textContent).toContain('press again');
    del.click();
    expect(library.getLibraryEntries()).toHaveLength(0);

    const undo = [...panel.querySelectorAll('button')].find((button) =>
      button.textContent!.startsWith('Undo delete'),
    )!;
    expect(undo.hidden).toBe(false);
    undo.focus();
    undo.click();
    expect(library.getLibraryEntries()).toHaveLength(1);
    expect(library.getLibraryEntries()[0]!.id).toBe(savedId);
    expect(undo.hidden).toBe(true);
    // Focus moves to the restored row before the Undo button is hidden.
    const restoredRow = panel.querySelector<HTMLElement>('.library-row')!;
    expect(restoredRow.dataset['id']).toBe(savedId);
    expect(document.activeElement).toBe(restoredRow.querySelector('.library-row__insert'));
  });

  it('keeps focus on the Insert button across consecutive keyboard inserts', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'First', body: 'a' });
    library.addLibraryEntry({ name: 'Second', body: 'b' });
    const { editor, insert } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);

    const insertBtn = panel.querySelector<HTMLButtonElement>(
      '.library-row__insert[aria-label="Insert formula, Second"]',
    )!;
    insertBtn.focus();
    insertBtn.click();
    expect(insert).toHaveBeenCalledTimes(1);
    // A use count moving does not rebuild the list: the same button stays
    // connected, focused, and ready for the next Enter.
    expect(insertBtn.isConnected).toBe(true);
    expect(document.activeElement).toBe(insertBtn);
    insertBtn.click();
    expect(insert).toHaveBeenCalledTimes(2);
    expect(insert).toHaveBeenLastCalledWith('b', { focus: false });
  });

  it('applies a deferred Recently used reorder when the panel is refreshed', async () => {
    const { library, view } = await freshModules();
    const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 2));
    library.addLibraryEntry({ name: 'First', body: 'a' });
    await tick(); // distinct timestamps, so "Recently used" has a definite order
    library.addLibraryEntry({ name: 'Second', body: 'b' });
    await tick();
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor);
    document.body.appendChild(panel.element);
    const names = () =>
      [...panel.element.querySelectorAll('.library-row__insert')].map((button) =>
        button.querySelector('.library-row__name')!.textContent,
      );
    expect(names()).toEqual(['Second', 'First']);
    panel.element.querySelector<HTMLButtonElement>('.library-row__insert[aria-label="Insert formula, First"]')!.click();
    expect(names()).toEqual(['Second', 'First']); // unchanged while in use
    panel.reorder();
    expect(names()).toEqual(['First', 'Second']);
  });

  it('keeps focus on the same entry when the list is rebuilt around it', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'First', body: 'a' });
    library.addLibraryEntry({ name: 'Second', body: 'b' });
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);

    const rows = panel.querySelectorAll<HTMLElement>('.library-row');
    const secondId = rows[1]!.dataset['id']!;
    rows[1]!.querySelector<HTMLButtonElement>('.library-row__edit')!.focus();
    library.addLibraryEntry({ name: 'Third', body: 'c' }); // a content change rebuilds
    const active = document.activeElement as HTMLElement;
    expect(active.classList.contains('library-row__edit')).toBe(true);
    expect(active.closest<HTMLElement>('.library-row')!.dataset['id']).toBe(secondId);
    expect(active.tabIndex).toBe(0); // and it is the list's Tab stop
  });

  it('returns focus to the row after Save changes', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'Old name', body: 'x' });
    const { editor, focus } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);

    panel.querySelector<HTMLButtonElement>('.library-row__edit')!.click();
    const form = panel.querySelector<HTMLFormElement>('.library-form')!;
    const name = form.querySelector<HTMLInputElement>('input')!;
    name.value = 'New name';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(panel.querySelector('.library-form')).toBeNull();
    expect(document.activeElement).toBe(panel.querySelector('.library-row__edit'));
    expect(focus).not.toHaveBeenCalled(); // the equation field is not the fallback
  });

  it('announces how many formulae match once typing in the filter pauses', async () => {
    const { library, view } = await freshModules();
    const status = document.createElement('div');
    status.id = 'sr-status';
    document.body.appendChild(status);
    library.addLibraryEntry({ name: 'Quadratic formula', body: 'x' });
    library.addLibraryEntry({ name: 'Std dev', body: 'y', keywords: 'variance; spread' });
    const { editor } = stubEditor();
    document.body.appendChild(view.buildLibraryPanel(editor).element);

    const filter = document.querySelector<HTMLInputElement>('#library-filter')!;
    filter.value = 'Quad';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(status.textContent).toBe('1 of 2 formulae'), {
      timeout: 2000,
    });
    filter.value = 'zzz';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(status.textContent).toBe('No formulae match'), {
      timeout: 2000,
    });
  });

  it('finds a name written with a typographic apostrophe from a typed straight one', async () => {
    const { library, view } = await freshModules();
    const status = document.createElement('div');
    status.id = 'sr-status';
    document.body.appendChild(status);
    library.addLibraryEntry({ name: 'Gauss’s law', body: 'x' });
    library.addLibraryEntry({ name: 'Mean', body: 'y' });
    const { editor } = stubEditor();
    document.body.appendChild(view.buildLibraryPanel(editor).element);

    const filter = document.querySelector<HTMLInputElement>('#library-filter')!;
    filter.value = "gauss's";
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(status.textContent).toBe('1 of 2 formulae'), {
      timeout: 2000,
    });
  });

  it('offers a category filter only once an entry has a category, combined with the search', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'Quadratic formula', body: 'x', category: 'Algebra' });
    library.addLibraryEntry({ name: 'Std dev', body: 'y', category: 'Statistics' });
    library.addLibraryEntry({ name: 'Mean', body: 'z', category: 'Statistics' });
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);

    const select = panel.querySelector<HTMLSelectElement>('#library-category')!;
    expect(select.hidden).toBe(false);
    expect(document.querySelector('label[for="library-category"]')!.textContent).toBe('Category');
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'All categories',
      'Algebra',
      'Statistics',
    ]);
    expect(panel.querySelectorAll('.library-row')).toHaveLength(3);

    select.value = 'statistics';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(panel.querySelectorAll('.library-row')).toHaveLength(2);

    const filter = panel.querySelector<HTMLInputElement>('#library-filter')!;
    filter.value = 'mean';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    expect(panel.querySelectorAll('.library-row')).toHaveLength(1);

    filter.value = 'quad';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    expect(panel.querySelectorAll('.library-row')).toHaveLength(0);
    expect(panel.querySelector('.palette__empty')!.textContent).toBe(
      'No formulae match',
    );

    select.value = '';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(panel.querySelectorAll('.library-row')).toHaveLength(1);
  });

  it('heads rows by category while every category shows, uncategorised last', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'Mean', body: 'z', category: 'Statistics' });
    library.addLibraryEntry({ name: 'Loose', body: 'w' });
    library.addLibraryEntry({ name: 'Quadratic formula', body: 'x', category: 'Algebra' });
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);

    const list = panel.querySelector('.library-panel__list')!;
    const sequence = () =>
      [...list.children].map((child) =>
        child.matches('.library-panel__group')
          ? `# ${child.textContent}`
          : child.querySelector('.library-row__name')!.textContent,
      );
    expect(sequence()).toEqual(['# Algebra', 'Quadratic formula', '# Statistics', 'Mean', '# No category', 'Loose']);

    // One category chosen: its rows alone, with no heading over them.
    const select = panel.querySelector<HTMLSelectElement>('#library-category')!;
    select.value = 'statistics';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(sequence()).toEqual(['Mean']);
  });

  it('opens empty with what fills it, Save as the one filled button, and two other ways in', async () => {
    const { view } = await freshModules();
    const { editor } = stubEditor();
    const save = document.createElement('button');
    save.className = 'btn btn--secondary';
    const panel = view.buildLibraryPanel(editor, { leading: save });
    document.body.appendChild(panel.status);
    document.body.appendChild(panel.element);
    expect(panel.status.textContent).toBe('No formulae yet');
    expect(panel.element.querySelector<HTMLElement>('.library-panel__intro')!.hidden).toBe(false);
    expect(save.classList.contains('btn--primary')).toBe(true);
    const ways = [...panel.element.querySelectorAll<HTMLButtonElement>('.library-panel__empty-view button')];
    expect(ways.map((b) => b.textContent)).toEqual(['Add starter formulae', 'Import formulae…']);
    expect(ways.every((b) => b.classList.contains('btn--secondary'))).toBe(true);

    ways[0]!.click();
    // Save keeps its rank once the list has entries.
    expect(save.classList.contains('btn--primary')).toBe(true);
    expect(panel.element.querySelector<HTMLElement>('.library-panel__intro')!.hidden).toBe(true);
  });

  it('offers the starter set only while the library is empty', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'Quadratic formula', body: 'x' });
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);
    const tools = () =>
      [...panel.querySelectorAll<HTMLButtonElement>('.library-panel__tools button')].filter((b) => !b.hidden);
    expect(tools().map((b) => b.textContent)).not.toContain('Add starter formulae');
  });

  it('keeps the category filter hidden while no entry has a category', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'Quadratic formula', body: 'x' });
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);
    expect(panel.querySelector<HTMLSelectElement>('#library-category')!.hidden).toBe(true);
  });

  it('filters by name and keywords', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'Quadratic formula', body: 'x' });
    library.addLibraryEntry({ name: 'Std dev', body: 'y', keywords: 'variance; spread' });
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);
    expect(panel.querySelectorAll('.library-row')).toHaveLength(2);

    const filter = panel.querySelector<HTMLInputElement>('#library-filter')!;
    filter.value = 'variance';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    const rows = panel.querySelectorAll('.library-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelector('.library-row__insert')!.getAttribute('aria-label')).toBe(
      'Insert formula, Std dev',
    );
  });

  it('exports the library as a Markdown document beside the JSON backup', async () => {
    const { library, view } = await freshModules();
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);
    const exportButton = (): HTMLButtonElement =>
      [...panel.querySelectorAll<HTMLButtonElement>('.library-panel__tools-actions button')].find(
        (button) => button.textContent === 'Export as Markdown',
      )!;
    // Nothing to export while the library is empty.
    expect(exportButton().hidden).toBe(true);

    library.addLibraryEntry({ name: 'Pythagoras', body: 'a^2+b^2=c^2', category: 'Geometry' });
    await flush();
    const button = exportButton();
    expect(button.hidden).toBe(false);
    // Next to the JSON export, which stays the backup format.
    expect(button.previousElementSibling?.textContent).toBe('Export as JSON');

    const blobs: Blob[] = [];
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: (blob: Blob) => {
        blobs.push(blob);
        return 'blob:radicand';
      },
      revokeObjectURL: () => {},
    });
    const downloads: string[] = [];
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloads.push(this.download);
      });
    button.click();
    click.mockRestore();

    expect(downloads).toEqual(['radicand-formulae.md']);
    expect(blobs[0]!.type).toBe('text/markdown');
    expect(await blobs[0]!.text()).toBe(
      '# Formulae\n\n## Geometry\n\n### Pythagoras\n\n$$\na^2+b^2=c^2\n$$\n',
    );
  });

  it('replace on import requires a second press and offers an export first', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'Existing', body: 'e' });
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);

    // Feed a real file through the hidden input's change path.
    const json = JSON.stringify({
      version: 1,
      entries: [{ id: 'n', name: 'New', body: 'n', uses: 0 }],
    });
    const fileInput = panel.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(fileInput.hidden).toBe(true);
    Object.defineProperty(fileInput, 'files', {
      value: [new File([json], 'library.json', { type: 'application/json' })],
      configurable: true,
    });
    fileInput.dispatchEvent(new Event('change'));
    await vi.waitFor(() => {
      if (!panel.querySelector('input[type="radio"]')) throw new Error('options not open');
    });

    const replace = [...panel.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
      (radio) => radio.value === 'replace',
    )!;
    replace.click();
    replace.dispatchEvent(new Event('change', { bubbles: true }));
    const exportFirst = [...panel.querySelectorAll('button')].find(
      (button) => button.textContent === 'Export my formulae first',
    )!;
    expect(exportFirst.hidden).toBe(false);

    const form = panel.querySelector<HTMLFormElement>('.library-form')!;
    const confirm = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(confirm.textContent).toBe('Import formulae');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    // First press only arms the confirmation, which counts what it removes…
    expect(library.getLibraryEntries().map((entry) => entry.name)).toEqual(['Existing']);
    expect(confirm.textContent).toBe('Replace 1 formula – press again');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    // …the second executes the replace.
    expect(library.getLibraryEntries().map((entry) => entry.name)).toEqual(['New']);
  });

  it('imports a formula without a trigger a custom shortcut or formula already uses, and says so', async () => {
    const { library, view } = await freshModules();
    const shortcuts = await import('./shortcuts');
    const status = document.createElement('div');
    status.id = 'sr-status';
    document.body.appendChild(status);
    shortcuts.addShortcut({ trigger: 'eps', latex: '\\varepsilon' });
    const mine = library.addLibraryEntry({ name: 'Mine', body: 'm', trigger: 'mine' });
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);

    const json = JSON.stringify({
      version: 1,
      entries: [
        { ...mine }, // a copy under keep-both
        { id: 'e', name: 'Epsilon', body: 'e', trigger: 'eps', uses: 0 },
        { id: 'f', name: 'Free', body: 'f', trigger: 'free', uses: 0 },
      ],
    });
    const fileInput = panel.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(fileInput, 'files', {
      value: [new File([json], 'library.json', { type: 'application/json' })],
      configurable: true,
    });
    fileInput.dispatchEvent(new Event('change'));
    await vi.waitFor(() => {
      if (!panel.querySelector('input[type="radio"]')) throw new Error('options not open');
    });
    const keepBoth = [...panel.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
      (radio) => radio.value === 'keep-both',
    )!;
    keepBoth.click();
    const form = panel.querySelector<HTMLFormElement>('.library-form')!;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    const triggers = library.getLibraryEntries().map((entry) => [entry.name, entry.trigger]);
    expect(triggers).toEqual([
      ['Mine', 'mine'],
      ['Mine (imported)', undefined],
      ['Epsilon', undefined],
      ['Free', 'free'],
    ]);
    await vi.waitFor(() =>
      expect(status.textContent).toBe(
        'Imported 3 formulae. 2 came in without their triggers, which were already in use.',
      ),
    );
  });

  it('calls a saved item a formula everywhere: no entry, expression or item', async () => {
    const { library, view } = await freshModules();
    library.addLibraryEntry({ name: 'Pythagoras', body: 'a^2+b^2=c^2' });
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);
    const forbidden = /\b(entr(y|ies)|expressions?|items?)\b/i;
    const surfaces = (): string[] => [
      panel.textContent ?? '',
      ...[...panel.querySelectorAll('[aria-label], [title]')].flatMap((el) => [
        el.getAttribute('aria-label') ?? '',
        el.getAttribute('title') ?? '',
      ]),
    ];
    const expectApproved = (): void => {
      for (const text of surfaces()) expect(text).not.toMatch(forbidden);
    };
    expectApproved(); // the list and its tools
    panel.querySelector<HTMLButtonElement>('.library-row__edit')!.click();
    expectApproved(); // the Edit form with its Delete button
    [...panel.querySelectorAll('button')].find((b) => b.textContent!.startsWith('Delete'))!.click();
    expectApproved(); // the armed Delete
    const filter = panel.querySelector<HTMLInputElement>('#library-filter')!;
    filter.value = 'zzz';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    expectApproved(); // the no-match state
  });

  // An empty library is stated once, by the tab's status line beside Save
  // to library; the list adds no paragraph of its own.
  it('says nothing in the list while the library is empty', async () => {
    const { view } = await freshModules();
    const { editor } = stubEditor();
    const panel = view.buildLibraryPanel(editor).element;
    document.body.appendChild(panel);
    expect(panel.querySelector<HTMLElement>('.palette__empty')!.hidden).toBe(true);
  });
});
