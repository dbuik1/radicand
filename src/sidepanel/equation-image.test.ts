// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createImageCopyControl } from './equation-image';
import { setResultDisplay } from './a11y';
import type { EditorController } from './editor';

// The spoken text comes from the speech engine, which these tests leave out.
vi.mock('./speech', () => ({ spokenText: () => Promise.resolve('x') }));

function editorHolding(latex: string): EditorController {
  return {
    element: {} as never,
    getValue: (format) => (format === 'mathml' ? `<math>${latex}</math>` : latex),
    getLatex: () => latex,
    getSpokenText: () => latex,
    setLatex: () => {},
    insert: () => {},
    insertEntry: () => false,
    isEmpty: () => latex.trim() === '',
    focus: () => {},
    onChange: () => () => {},
    setAutoBoxEnabled: () => {},
  };
}

describe('Copy as image', () => {
  const results: [string, string][] = [];
  beforeEach(() => {
    document.body.innerHTML = '';
    results.length = 0;
    setResultDisplay((message, kind) => results.push([message, kind]));
  });

  it('is a slim secondary button, as Copy beside it is, named for its action', () => {
    const row = createImageCopyControl(editorHolding('x'));
    const button = row.querySelector('button')!;
    expect(button.type).toBe('button');
    expect(button.textContent).toBe('Copy as image');
    expect(button.className).toBe('btn btn--secondary btn--slim');
  });

  it('reports an empty equation without touching the clipboard', async () => {
    const write = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, clipboard: { write } });
    const row = createImageCopyControl(editorHolding(''));
    document.body.appendChild(row);
    row.querySelector('button')!.click();
    await Promise.resolve();
    expect(write).not.toHaveBeenCalled();
    expect(results).toEqual([['Nothing to copy. The equation is empty.', 'error']]);
    vi.unstubAllGlobals();
  });

  it('reports a clipboard that refuses the write and keeps focus on the button', async () => {
    const refused = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
    vi.stubGlobal('navigator', { ...navigator, clipboard: { write: vi.fn().mockRejectedValue(refused) } });
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(readonly items: Record<string, Promise<Blob>>) {
          // The pending image is not drawn in this environment.
          for (const value of Object.values(items)) value.catch(() => {});
        }
      },
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const row = createImageCopyControl(editorHolding('x'));
    document.body.appendChild(row);
    const button = row.querySelector('button')!;
    button.click();
    await vi.waitFor(() => expect(results).toHaveLength(1));
    expect(results[0]).toEqual([
      'Copy needs the panel to be focused – click in the panel and try again',
      'error',
    ]);
    expect(document.activeElement).toBe(button);
    vi.unstubAllGlobals();
  });
});
