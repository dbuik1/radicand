// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { validateLatex } from 'mathlive';

async function freshForm() {
  vi.resetModules();
  vi.stubGlobal('chrome', undefined);
  return import('./library-form');
}

/**
 * The Save/Edit form's inline errors speak to the person typing: they name
 * the user's fix, never a parser code.
 */
describe('library form body errors', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('turns every parser problem into a sentence with no machine token', async () => {
    const { latexProblemText } = await freshForm();
    const machineToken = /\b[a-z]+-[a-z]+(-[a-z]+)*\b/;
    for (const body of ['\\foo', '{a', '\\begin{matrix}a', '$a', '\\left(a']) {
      const problems = validateLatex(body);
      expect(problems.length, body).toBeGreaterThan(0);
      const text = latexProblemText(problems);
      expect(text, body).not.toMatch(machineToken);
      expect(text, body).toMatch(/^[A-Z\\$]/);
    }
    expect(latexProblemText(validateLatex('\\foo'))).toContain('\\foo');
    expect(latexProblemText(validateLatex('\\begin{matrix}a'))).toContain('matrix');
  });

  it('shows the fix under the LaTeX field, in the field label\'s words', async () => {
    const { createLibraryForm } = await freshForm();
    const form = createLibraryForm({
      initial: { name: 'x', body: '\\foo' },
      submitLabel: 'Save formula',
      onSubmit: () => {},
      onClose: () => {},
    });
    document.body.appendChild(form);
    const body = form.querySelector<HTMLTextAreaElement>('textarea')!;
    const error = (): string =>
      document.getElementById(body.getAttribute('aria-describedby')!)!.textContent ?? '';
    expect(body.getAttribute('aria-invalid')).toBe('true');
    expect(error()).toBe('\\foo is not a LaTeX command.');
    body.value = '';
    body.dispatchEvent(new Event('input'));
    expect(error()).toBe('Enter the LaTeX for this formula.');
    body.value = 'x^2';
    body.dispatchEvent(new Event('input'));
    expect(error()).toBe('');
    expect(body.getAttribute('aria-invalid')).toBe('false');
  });
});

describe('library form layout', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('leads the quick form with its preview, the LaTeX box behind More options', async () => {
    const { createLibraryForm } = await freshForm();
    const form = createLibraryForm({
      initial: { name: 'x', body: 'x^2' },
      submitLabel: 'Save formula',
      moreOptions: true,
      onSubmit: () => {},
      onClose: () => {},
    });
    document.body.appendChild(form);
    const preview = form.querySelector('.library-form__preview')!;
    expect(preview.closest('details.library-form__more')).toBeNull();
    expect(form.firstElementChild).toBe(preview);
    expect(form.querySelector('details.library-form__more textarea')).not.toBeNull();
  });

  it('renders maths in the name under the Name field, and only then', async () => {
    const { createLibraryForm } = await freshForm();
    const form = createLibraryForm({
      initial: { name: 'Plain', body: 'x^2' },
      submitLabel: 'Save formula',
      onSubmit: () => {},
      onClose: () => {},
    });
    document.body.appendChild(form);
    const name = form.querySelector<HTMLInputElement>('input')!;
    const namePreview = form.querySelector<HTMLElement>('.library-form__name-preview')!;
    expect(namePreview.hidden).toBe(true);
    name.value = 'Area $\\pi r^2$';
    name.dispatchEvent(new Event('input'));
    expect(namePreview.hidden).toBe(false);
    expect(namePreview.querySelector('.name-maths')).not.toBeNull();
  });
});

describe('library form category', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  const field = (form: HTMLElement): HTMLInputElement =>
    [...form.querySelectorAll<HTMLElement>('.library-form__field')]
      .find((wrap) => wrap.querySelector('label')!.textContent === 'Category (optional)')!
      .querySelector('input')!;

  it('trims the category and saves an empty one as none', async () => {
    const { createLibraryForm } = await freshForm();
    const onSubmit = vi.fn();
    const form = createLibraryForm({
      initial: { name: 'x', body: 'x^2' },
      submitLabel: 'Save formula',
      onSubmit,
      onClose: () => {},
    });
    document.body.appendChild(form);
    const category = field(form);
    category.value = '  Algebra ';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ category: 'Algebra' });

    category.value = '   ';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(onSubmit.mock.calls[1]![0]).not.toHaveProperty('category');
  });

  it("suggests the categories already in use and starts from the entry's own", async () => {
    vi.resetModules();
    vi.stubGlobal('chrome', undefined);
    const library = await import('./library');
    const { createLibraryForm } = await import('./library-form');
    library.addLibraryEntry({ name: 'a', body: 'x', category: 'Statistics' });
    library.addLibraryEntry({ name: 'b', body: 'y', category: 'Algebra' });
    const form = createLibraryForm({
      initial: { name: 'x', body: 'x^2', category: 'Algebra' },
      submitLabel: 'Save formula',
      onSubmit: () => {},
      onClose: () => {},
    });
    document.body.appendChild(form);
    const category = field(form);
    expect(category.value).toBe('Algebra');
    const list = document.getElementById(category.getAttribute('list')!)!;
    expect([...list.querySelectorAll('option')].map((o) => o.value)).toEqual(['Algebra', 'Statistics']);
  });
});

describe('library form trigger', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('accepts a typed backslash and saves the trigger without it', async () => {
    const { createLibraryForm } = await freshForm();
    const onSubmit = vi.fn();
    const form = createLibraryForm({
      initial: { name: 'Pythagoras', body: 'a^2+b^2=c^2' },
      submitLabel: 'Save formula',
      onSubmit,
      onClose: () => {},
    });
    document.body.appendChild(form);
    const trigger = [...form.querySelectorAll<HTMLElement>('.library-form__field')]
      .find((wrap) => wrap.querySelector('label')!.textContent === 'Trigger (optional)')!
      .querySelector('input')!;
    trigger.value = ' \\pyth ';
    trigger.dispatchEvent(new Event('input'));
    expect(trigger.getAttribute('aria-invalid')).toBe('false');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ trigger: 'pyth' });
  });
});

describe('library form errors while typing', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('holds a new problem until the field is left, and drops it once fixed', async () => {
    const { createLibraryForm } = await freshForm();
    const form = createLibraryForm({
      initial: { name: 'x', body: 'x^2' },
      submitLabel: 'Save formula',
      onSubmit: () => {},
      onClose: () => {},
    });
    document.body.appendChild(form);
    expect(form.querySelectorAll('.field__error[role], .field__error[aria-live]')).toHaveLength(0);
    const body = form.querySelector('textarea')!;
    const error = form.querySelector<HTMLElement>(`#${body.id} ~ .field__error`)!;
    expect(body.getAttribute('aria-describedby')).toBe(error.id);

    body.value = '\\foo';
    body.dispatchEvent(new Event('input'));
    expect(error.textContent).toBe('');
    expect(body.getAttribute('aria-invalid')).toBe('false');
    body.dispatchEvent(new Event('change'));
    expect(error.textContent).toBe('\\foo is not a LaTeX command.');
    expect(body.getAttribute('aria-invalid')).toBe('true');
    body.value = 'x';
    body.dispatchEvent(new Event('input'));
    expect(error.textContent).toBe('');
  });
});

describe('library form Insert empty slot', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  async function mountForm() {
    const { createLibraryForm } = await freshForm();
    const onSubmit = vi.fn();
    const form = createLibraryForm({
      initial: { name: 'Fraction', body: '\\frac{a}{b}' },
      submitLabel: 'Save formula',
      onSubmit,
      onClose: () => {},
    });
    document.body.appendChild(form);
    const body = form.querySelector('textarea')!;
    const blankOut = [...form.querySelectorAll('button')].find(
      (b) => b.textContent === 'Insert empty slot',
    )!;
    const error = (): string =>
      document.getElementById(body.getAttribute('aria-describedby')!)!.textContent ?? '';
    return { form, body, blankOut, error, onSubmit };
  }

  it('turns the selected LaTeX into a slot, which is saved', async () => {
    const { form, body, blankOut, onSubmit } = await mountForm();
    body.setSelectionRange(6, 7); // the "a"
    blankOut.click();
    expect(body.value).toBe('\\frac{\\placeholder{}}{b}');
    expect(document.activeElement).toBe(body);
    expect(body.selectionStart).toBe('\\frac{\\placeholder{}'.length);
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ body: '\\frac{\\placeholder{}}{b}' });
  });

  it('asks for a selection first, then clears that once the LaTeX is edited', async () => {
    const { body, blankOut, error } = await mountForm();
    body.setSelectionRange(3, 3);
    blankOut.click();
    expect(body.value).toBe('\\frac{a}{b}');
    expect(error()).toBe('Select part of the LaTeX first.');
    expect(document.activeElement).toBe(body);
    body.value = '\\frac{a}{c}';
    body.dispatchEvent(new Event('input'));
    expect(error()).toBe('');
  });
});

describe('previewLatex', () => {
  it('draws an empty slot as the square the field shows', async () => {
    const { previewLatex } = await import('./library-form');
    expect(previewLatex('\\sqrt{\\placeholder{}}')).toBe('\\sqrt{\\class{preview-slot}{□}}');
  });

  it('shows sample letters in a type style whose whole argument is a slot', async () => {
    const { previewLatex } = await import('./library-form');
    // Text and Bold differ on screen, not two identical squares.
    expect(previewLatex('\\text{\\placeholder{}}')).toBe('\\text{Aa}');
    expect(previewLatex('\\mathbf{\\placeholder{}}')).toBe('\\mathbf{Aa}');
    expect(previewLatex('\\mathbb{\\placeholder{}}')).toBe('\\mathbb{A}');
    expect(previewLatex('\\mathbf{x+\\placeholder{}}')).toBe('\\mathbf{x+\\class{preview-slot}{□}}');
  });
});
