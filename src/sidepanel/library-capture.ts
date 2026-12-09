/**
 * "Save to library": the capture affordance in the Library tab,
 * plus the panel-wide Alt+S shortcut (installed like Alt+C in output.ts).
 * Captures the selection when there is one – saving a sub-expression is
 * how a library of parts gets built – otherwise the whole equation, and
 * opens the shared form in the workspace's Save to library mode (the host
 * supplies the mode's title and body; see workspace.ts), the captured maths
 * rendered above an empty Name field. The fast path is genuinely two keys
 * and a name: Alt+S, type the name, Enter – LaTeX, trigger and keywords
 * wait behind a "More options" disclosure. A name left empty saves as the
 * next free "Formula N", which the empty field shows.
 */
import type { EditorController } from './editor';
import { report } from './a11y';
import { createLibraryForm } from './library-form';
import { spokenName } from './name-maths';
import { addLibraryEntry, getLibraryEntries, isLibraryReadOnly, libraryLoadProblem } from './library';

export interface LibraryCapture {
  /** The "Save to library" button, for the equation actions row. */
  button: HTMLButtonElement;
  /** Open the capture form; `opener` is where Close returns focus to. */
  open: (opener?: HTMLElement | null) => void;
}

/** Where the form is shown: the workspace's Save to library mode. */
export interface LibraryCaptureHost {
  /** Show the mode under `title` and return the element to render into. */
  show: (title: string, opener?: HTMLElement | null) => HTMLElement;
  /** Leave the mode (the form is done); focus is the caller's to place. */
  hide: () => void;
}

/** The first "Formula N" no saved formula is called, counting on from the library's size. */
function untitledName(): string {
  const taken = new Set(getLibraryEntries().map((entry) => entry.name));
  let n = taken.size + 1;
  while (taken.has(`Formula ${n}`)) n++;
  return `Formula ${n}`;
}

export function createLibraryCapture(
  editor: EditorController,
  host: LibraryCaptureHost,
): LibraryCapture {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn--secondary';
  button.textContent = 'Save to library';

  const close = (): void => {
    host.hide();
    editor.focus();
  };

  const open = (opener: HTMLElement | null = null): void => {
    if (editor.isEmpty()) {
      report('Nothing to save. The equation is empty.', 'error');
      return;
    }
    const problem = libraryLoadProblem();
    if (problem !== null) {
      report(problem, 'error');
      return;
    }
    if (isLibraryReadOnly()) {
      report(
        'Your formulae were saved by a newer version of Radicand, so they can’t be changed here.',
        'error',
      );
      return;
    }
    const mf = editor.element;
    const hasSelection = !mf.selectionIsCollapsed;
    const body = hasSelection ? mf.getValue(mf.selection, 'latex') : editor.getLatex();
    const body_ = host.show(hasSelection ? 'Save selection to library' : 'Save to library', opener);
    body_.replaceChildren(
      createLibraryForm({
        initial: { body },
        fallbackName: untitledName(),
        submitLabel: 'Save',
        moreOptions: true,
        onSubmit: (fields) => {
          const entry = addLibraryEntry(fields);
          report(`Saved "${spokenName(entry.name)}" to your library`);
        },
        onClose: close,
      }),
    );
  };

  button.addEventListener('click', () => open(button));
  return { button, open };
}

/**
 * Install the panel-wide Alt+S shortcut. Matched on the physical key
 * (`code`), like Alt+C: Option+S on a Mac produces a different character
 * as `key` under many layouts. Returns an unsubscribe function.
 */
export function installLibrarySaveShortcut(open: () => void): () => void {
  const onKeydown = (event: KeyboardEvent): void => {
    if (
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      event.code === 'KeyS'
    ) {
      event.preventDefault();
      open();
    }
  };
  document.addEventListener('keydown', onKeydown);
  return () => document.removeEventListener('keydown', onKeydown);
}
