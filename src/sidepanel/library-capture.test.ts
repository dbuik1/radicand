// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { EditorController } from './editor';

/**
 * "Save to library" against a stub editor and host: it captures the
 * selection when there is one and the whole equation otherwise, and it
 * refuses, saying why, when there is nothing to save or the formulae
 * cannot be changed.
 */
function stubEditor(options: { latex: string; selected?: string; empty?: boolean }) {
  const selection = { ranges: [[0, 1]] };
  const getValue = vi.fn((range: unknown, format: string) =>
    range === selection && format === 'latex' ? (options.selected ?? '') : '',
  );
  const editor = {
    isEmpty: () => options.empty ?? false,
    getLatex: () => options.latex,
    focus: vi.fn(),
    element: {
      selectionIsCollapsed: options.selected === undefined,
      selection,
      getValue,
    },
  } as unknown as EditorController;
  return editor;
}

function stubHost() {
  const body = document.createElement('div');
  const titles: string[] = [];
  const host = {
    show: vi.fn((title: string) => {
      titles.push(title);
      document.body.appendChild(body);
      return body;
    }),
    hide: vi.fn(),
  };
  return { host, body, titles };
}

async function freshCapture(store: { readOnly?: boolean; loadProblem?: string | null } = {}) {
  vi.resetModules();
  vi.stubGlobal('chrome', undefined);
  vi.doMock('./library', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./library')>()),
    isLibraryReadOnly: () => store.readOnly ?? false,
    libraryLoadProblem: () => store.loadProblem ?? null,
  }));
  const a11y = await import('./a11y');
  const reported: string[] = [];
  a11y.setResultDisplay((message, kind) => reported.push(`${kind}: ${message}`));
  const capture = await import('./library-capture');
  const library = await import('./library');
  return { ...capture, library, reported };
}

const latexField = (root: HTMLElement): HTMLTextAreaElement =>
  root.querySelector<HTMLTextAreaElement>('textarea')!;

describe('save to library', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock('./library');
    document.body.innerHTML = '<div id="sr-status"></div><div id="sr-alert"></div>';
  });

  it('saves the selection when there is one', async () => {
    const { createLibraryCapture, library } = await freshCapture();
    const { host, body, titles } = stubHost();
    const editor = stubEditor({ latex: 'x=\\frac{a}{b}+c', selected: '\\frac{a}{b}' });
    createLibraryCapture(editor, host).open();

    expect(titles).toEqual(['Save selection to library']);
    expect(latexField(body).value).toBe('\\frac{a}{b}');
    body.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    // The Name field starts empty, showing the name an empty one saves as.
    expect(body.querySelector<HTMLInputElement>('input')!.placeholder).toBe('Formula 1');
    expect(library.getLibraryEntries()).toMatchObject([
      { name: 'Formula 1', body: '\\frac{a}{b}' },
    ]);
    expect(host.hide).toHaveBeenCalled();
  });

  it('saves the whole equation when nothing is selected', async () => {
    const { createLibraryCapture } = await freshCapture();
    const { host, body, titles } = stubHost();
    const editor = stubEditor({ latex: 'x=\\frac{a}{b}+c' });
    createLibraryCapture(editor, host).open();

    expect(titles).toEqual(['Save to library']);
    expect(latexField(body).value).toBe('x=\\frac{a}{b}+c');
  });

  it('refuses an empty equation, saying so', async () => {
    const { createLibraryCapture } = await freshCapture();
    const { host } = stubHost();
    createLibraryCapture(stubEditor({ latex: '', empty: true }), host).open();

    expect(host.show).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(document.getElementById('sr-alert')!.textContent).toBe(
        'Nothing to save. The equation is empty.',
      ),
    );
  });

  it('refuses when the formulae could not be loaded, naming the problem', async () => {
    const loadProblem = 'Your formulae couldn’t be loaded. Close Radicand and open it again.';
    const { createLibraryCapture, reported } = await freshCapture({ loadProblem });
    const { host } = stubHost();
    createLibraryCapture(stubEditor({ latex: 'x' }), host).open();

    expect(host.show).not.toHaveBeenCalled();
    expect(reported).toEqual([`error: ${loadProblem}`]);
  });

  it('refuses when a newer version saved the formulae', async () => {
    const { createLibraryCapture, reported } = await freshCapture({ readOnly: true });
    const { host } = stubHost();
    createLibraryCapture(stubEditor({ latex: 'x' }), host).open();

    expect(host.show).not.toHaveBeenCalled();
    expect(reported).toEqual([
      'error: Your formulae were saved by a newer version of Radicand, so they can’t be changed here.',
    ]);
  });
});
