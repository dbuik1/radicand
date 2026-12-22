// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import type { EntryListStore } from './entry-list-view';
import type { StoredEntry } from './entry-store';

/**
 * The shared list view behind the Library and Shortcuts tabs, over a fake
 * store: what it shows when the store cannot be changed, when the Undo
 * window ends, where focus goes when the focused row leaves, and what the
 * Export button writes.
 */
interface Item extends StoredEntry {
  name: string;
}

let nextId = 0;
const item = (name: string): Item =>
  ({ id: `id-${++nextId}`, name, created: nextId, uses: 0 }) as unknown as Item;

function fakeStore(initial: Item[]) {
  let entries: readonly Item[] = initial;
  const listeners = new Set<(entries: readonly Item[], kind: 'content' | 'usage') => void>();
  const state = { readOnly: false, problem: null as string | null };
  const emit = (kind: 'content' | 'usage' = 'content'): void => {
    for (const listener of listeners) listener(entries, kind);
  };
  const store: EntryListStore<Item> = {
    get: () => entries,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isReadOnly: () => state.readOnly,
    loadProblem: () => state.problem,
    delete: (id) => {
      entries = entries.filter((entry) => entry.id !== id);
      emit();
      return true;
    },
    restore: (entry) => {
      entries = [...entries, entry];
      emit();
      return true;
    },
    exportJson: () => JSON.stringify({ entries: entries.map(({ name }) => ({ name })) }),
    parseFile: (text) => {
      const parsed = JSON.parse(text) as { entries?: { name: string }[] };
      return parsed.entries?.map(({ name }) => item(name)) ?? null;
    },
    hasSeeded: () => false,
    removeSeeded: () => 0,
  };
  const set = (next: readonly Item[]): void => {
    entries = next;
    emit();
  };
  return { store, state, set, emit };
}

async function mount(initial: Item[], setUp?: (fake: ReturnType<typeof fakeStore>) => void) {
  vi.resetModules();
  vi.stubGlobal('chrome', undefined);
  document.body.innerHTML = '<div id="sr-status"></div><div id="sr-alert"></div>';
  const { createEntryListView } = await import('./entry-list-view');
  const fake = fakeStore(initial);
  setUp?.(fake);
  const starterAdd = vi.fn(() => 0);
  const starterMissing = vi.fn(() => 1);
  const view = createEntryListView<Item>({
    id: 'things',
    noun: { one: 'formula', many: 'formulae' },
    store: fake.store,
    exportFileName: 'things.json',
    displayName: (entry) => entry.name,
    spokenName: (entry) => entry.name,
    row: (entry) => {
      const name = document.createElement('span');
      name.textContent = entry.name;
      return { content: [name], label: entry.name, search: entry.name.toLowerCase(), previews: [] };
    },
    insert: vi.fn(),
    order: (entries) => [...entries],
    editForm: (_entry, hooks) => {
      const form = document.createElement('form');
      form.append(document.createElement('input'), hooks.deleteButton);
      return form;
    },
    starter: { addLabel: 'Add starter formulae', removeLabel: 'Remove starter formulae', add: starterAdd, missing: starterMissing, alreadyAdded: 'Already there' },
    planImport: () => ({ parts: [], run: () => ({ result: { added: 0, removed: 0, skipped: 0 } as never, skipped: 0, note: '' }) }),
    onEscape: vi.fn(),
  });
  document.body.appendChild(view.element);
  const root = view.element;
  const buttonNamed = (text: string): HTMLButtonElement | undefined =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === text);
  const insertButton = (name: string): HTMLButtonElement =>
    root.querySelector<HTMLButtonElement>(`.library-row__insert[aria-label="${name}"]`)!;
  const announced = async (): Promise<string> => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    return document.getElementById('sr-status')!.textContent ?? '';
  };
  return { view, root, fake, buttonNamed, insertButton, announced, starterAdd, starterMissing };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('entry list view: a store that cannot be changed', () => {
  it('says the list could not be read and disables Edit, Import and the starter set', async () => {
    const problem = 'Your formulae couldn’t be loaded. Close Radicand and open it again.';
    const { root, buttonNamed } = await mount([item('Kept')], (fake) => {
      fake.state.problem = problem;
    });
    const message = root.querySelector<HTMLElement>('.palette__empty')!;
    expect(message.hidden).toBe(false);
    expect(message.textContent).toBe(problem);
    const edits = [...root.querySelectorAll<HTMLButtonElement>('.library-row__edit')];
    expect(edits).toHaveLength(1);
    expect(edits.every((edit) => edit.disabled)).toBe(true);
    expect(buttonNamed('Import formulae…')!.disabled).toBe(true);
    expect(buttonNamed('Add starter formulae')!.disabled).toBe(true);
  });

  it('says a newer version owns the list, still inserts, and disables Edit and Import', async () => {
    const { root, buttonNamed, insertButton } = await mount([item('Kept')], (fake) => {
      fake.state.readOnly = true;
    });
    const message = root.querySelector<HTMLElement>('.palette__empty')!;
    expect(message.hidden).toBe(false);
    expect(message.textContent).toMatch(/newer version of Radicand.*You can still insert them\.$/);
    expect(insertButton('Kept').disabled).toBe(false);
    expect(root.querySelector<HTMLButtonElement>('.library-row__edit')!.disabled).toBe(true);
    expect(buttonNamed('Import formulae…')!.disabled).toBe(true);
    expect(buttonNamed('Add starter formulae')!.disabled).toBe(true);
  });
});

describe('entry list view: Undo delete', () => {
  async function deleteFirst() {
    const mounted = await mount([item('Alpha'), item('Beta')]);
    const { view, root, buttonNamed } = mounted;
    view.openEdit(mounted.fake.store.get()[0]!, root.querySelector('.library-row__edit')!);
    buttonNamed('Delete Alpha')!.click();
    buttonNamed('Delete Alpha – press again')!.click();
    const undo = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.startsWith('Undo delete'),
    )!;
    expect(undo.textContent).toBe('Undo delete of Alpha');
    expect(undo.hidden).toBe(false);
    return { ...mounted, undo };
  }

  it('ends the Undo window on any other change to the list', async () => {
    const { fake, undo } = await deleteFirst();
    fake.set([...fake.store.get(), item('Gamma')]);
    expect(undo.hidden).toBe(true);
    // Pressing it now would bring back an entry from before the change.
    undo.click();
    expect(fake.store.get().map((entry) => entry.name)).toEqual(['Beta', 'Gamma']);
  });

  it('keeps the Undo window open across a use count changing', async () => {
    const { fake, undo } = await deleteFirst();
    fake.emit('usage');
    expect(undo.hidden).toBe(false);
    undo.click();
    expect(fake.store.get().map((entry) => entry.name)).toEqual(['Beta', 'Alpha']);
  });
});

describe('entry list view: focus when the focused row leaves', () => {
  it('moves to the first row left when the focused entry is deleted elsewhere', async () => {
    const { fake, insertButton } = await mount([item('Alpha'), item('Beta')]);
    insertButton('Beta').focus();
    expect(document.activeElement).toBe(insertButton('Beta'));
    fake.set(fake.store.get().filter((entry) => entry.name !== 'Beta'));
    expect(document.activeElement).toBe(insertButton('Alpha'));
  });

  it('moves to the filter when the focused row is the last one to go', async () => {
    const { root, fake, insertButton } = await mount([item('Alpha'), item('Beta')]);
    insertButton('Alpha').focus();
    fake.set(fake.store.get().filter((entry) => entry.name === 'Beta'));
    insertButton('Beta').focus();
    // Filtered out by another change: no row is left on screen.
    const filter = root.querySelector<HTMLInputElement>('#things-filter')!;
    filter.value = 'zzz';
    filter.dispatchEvent(new Event('input'));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(filter);
  });
});

describe('entry list view: Export', () => {
  it('downloads the store’s JSON under the configured name and reports it', async () => {
    const { root, fake, buttonNamed, announced } = await mount([item('Alpha'), item('Beta')]);
    const blobs: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return 'blob:things';
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clicks: { download: string; href: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push({ download: this.download, href: this.getAttribute('href') ?? '' });
    });

    // Behind the closed "Import and export" disclosure, which a click opens.
    const tools = root.querySelector<HTMLDetailsElement>('.library-panel__tools')!;
    expect(tools.open).toBe(false);
    buttonNamed('Export formulae')!.click();

    expect(clicks).toEqual([{ download: 'things.json', href: 'blob:things' }]);
    expect(revoke).toHaveBeenCalledWith('blob:things');
    expect(blobs).toHaveLength(1);
    const text = await blobs[0]!.text();
    expect(fake.store.parseFile(text)?.map((entry) => entry.name)).toEqual(['Alpha', 'Beta']);
    expect(await announced()).toBe('Exported 2 formulae to things.json');
  });
});

describe('entry list view: the starter set', () => {
  it('reports what the starter set added with the view’s own plural', async () => {
    const { buttonNamed, announced, starterAdd } = await mount([]);
    starterAdd.mockReturnValueOnce(1).mockReturnValueOnce(3).mockReturnValueOnce(0);
    buttonNamed('Add starter formulae')!.click();
    expect(await announced()).toBe('Added 1 formula');
    buttonNamed('Add starter formulae')!.click();
    expect(await announced()).toBe('Added 3 formulae');
    buttonNamed('Add starter formulae')!.click();
    expect(await announced()).toBe('Already there');
  });

  it('opens Import and export while the list is empty', async () => {
    const { root, fake } = await mount([]);
    const tools = root.querySelector<HTMLDetailsElement>('.library-panel__tools')!;
    expect(tools.open).toBe(true);
    fake.set([item('Alpha')]);
    expect(tools.open).toBe(false);
  });

  it('offers the set only while some of it is missing', async () => {
    const { buttonNamed, fake, starterMissing } = await mount([item('Alpha')]);
    expect(buttonNamed('Add starter formulae')!.hidden).toBe(false);
    starterMissing.mockReturnValue(0);
    fake.set([item('Alpha'), item('Beta')]);
    expect(buttonNamed('Add starter formulae')!.hidden).toBe(true);
  });

  it('counts the list in the filter’s label, not the status line', async () => {
    const { view, fake } = await mount([item('Alpha')]);
    expect(view.filter.labels?.[0]?.textContent).toBe('Filter 1 formula');
    expect(view.status.textContent).toBe('');
    fake.set([]);
    expect(view.status.textContent).toBe('No formulae yet');
  });
});
