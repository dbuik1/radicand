// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { EditorController } from './editor';

/**
 * A shared library file is untrusted input: its LaTeX reaches `innerHTML`
 * through MathLive's markup renderer, and the panel's CSP allows inline
 * styles. Whatever the file holds, a rendered preview must not be able to
 * pin a box over the panel or carry an event-handler attribute.
 */
const HOSTILE = [
  String.raw`\bbox[border:1px solid red;position:fixed;inset:0]{x}`,
  String.raw`\bbox[red;position:fixed;inset:0]{x}`,
  String.raw`\bbox[red,border:1px solid red;position:fixed;inset:0]{x}`,
  String.raw`\enclose{box}[border:1px solid red;position:fixed;inset:0]{x}`,
  String.raw`\enclose{box}[mathbackground:red;position:fixed;inset:0]{x}`,
  String.raw`\enclose{box}[mathbackground="red;position:fixed;inset:0"]{x}`,
  String.raw`\enclose{box" onclick="alert(1)}{y}`,
  String.raw`\enclose{box}[shadow=1px 1px onmouseover=alert(1)]{x}`,
  String.raw`\colorbox{red;position:fixed;inset:0}{x}`,
  String.raw`\fcolorbox{red;position:fixed;inset:0}{blue}{x}`,
  String.raw`\color{red;position:fixed;inset:0}{x}`,
  String.raw`\fontfamily{x;position:fixed;inset:0}{y}`,
  String.raw`\htmlData{x='}{y}`,
  String.raw`\class{a" onclick="alert(1)}{y}`,
  String.raw`\cssId{a" onclick="alert(1)}{y}`,
];

function stubEditor(): EditorController {
  return {
    insert: vi.fn(),
    focus: vi.fn(),
    element: { selectionIsCollapsed: true, selection: {}, getValue: () => '', focus: vi.fn() },
    isEmpty: () => false,
    getLatex: () => '',
    getSpokenText: () => '',
  } as unknown as EditorController;
}

/** Every way a rendered element could escape its row or run script. */
function escapes(root: Element): string[] {
  const found: string[] = [];
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const attr of el.getAttributeNames()) {
      if (/^on/i.test(attr)) found.push(`<${el.tagName.toLowerCase()} ${attr}>`);
    }
    const position = (el as HTMLElement).style?.getPropertyValue('position').trim().toLowerCase();
    if (position === 'fixed' || position === 'sticky') {
      found.push(`<${el.tagName.toLowerCase()} style="${el.getAttribute('style')}">`);
    }
  }
  return found;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('imported LaTeX in rendered previews', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('cannot add a fixed box or an event handler to the Library tab', async () => {
    vi.resetModules();
    vi.stubGlobal('chrome', undefined);
    // Without an observer the rows draw their previews at once.
    vi.stubGlobal('IntersectionObserver', undefined);
    const library = await import('./library');
    const view = await import('./library-view');

    const file = JSON.stringify({
      version: 1,
      entries: HOSTILE.map((body, index) => ({
        id: `hostile-${index}`,
        name: `Entry ${index} $${body}$`,
        body,
      })),
    });
    const parsed = library.parseLibraryFile(file);
    expect(parsed).toHaveLength(HOSTILE.length);
    expect(library.importLibraryEntries(parsed!, 'skip').added).toBe(HOSTILE.length);

    const panel = view.buildLibraryPanel(stubEditor()).element;
    document.body.appendChild(panel);
    await flush();

    const previews = panel.querySelectorAll('.library-row__preview');
    expect(previews).toHaveLength(HOSTILE.length);
    // The \bbox rows really were drawn, not dropped as unrenderable.
    expect(panel.querySelector('.library-row__preview .ML__box')).not.toBeNull();
    expect(panel.querySelectorAll('.name-maths')).toHaveLength(HOSTILE.length);
    expect(escapes(panel)).toEqual([]);

    // The Edit form draws its own preview of the body.
    panel.querySelector<HTMLButtonElement>('.library-row__edit')!.click();
    await flush();
    expect(panel.querySelector('.library-form')).not.toBeNull();
    expect(escapes(panel)).toEqual([]);
  });
});
