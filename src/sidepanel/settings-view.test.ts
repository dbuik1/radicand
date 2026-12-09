// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import { createSettingsView } from './settings-view';
import { applyAppearance } from './appearance';
import { getSettings, updateSettings, DEFAULT_SETTINGS, onSettingsChange } from './settings';
import { INTERFACE_PARTS } from './interface-parts';
import { hiddenParts, isPartShown, setPart, showEveryPart } from './part-visibility';

function selectById(root: HTMLElement, id: string): HTMLSelectElement {
  const el = root.querySelector<HTMLSelectElement>(`#${id}`);
  if (!el) throw new Error(`missing #${id}`);
  return el;
}

function change(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Check a radio by id, as a click would. */
function choose(root: HTMLElement, id: string): void {
  const radio = root.querySelector<HTMLInputElement>(`[id="${id}"]`)!;
  radio.checked = true;
  radio.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('settings view', () => {
  let view: HTMLElement;

  beforeEach(async () => {
    await showEveryPart();
    document.body.innerHTML = '';
    view = createSettingsView();
    document.body.appendChild(view);
    // Register the listener that normally lives in main.ts boot() to simulate the real app.
    onSettingsChange((next) => applyAppearance(next));
  });

  it('renders labelled controls for every setting', () => {
    for (const id of ['set-ruleset', 'set-verbosity']) {
      selectById(view, id); // throws when the control is missing
      const label = view.querySelector(`label[for="${id}"]`);
      expect(label?.textContent?.length).toBeGreaterThan(0);
    }
    // The short choices are radio groups named by their visible labels.
    for (const [id, name, count] of [
      ['set-copy-format', 'Main copy format', 2],
      ['set-theme', 'Theme', 4],
      ['set-fontsize', 'Text size', 5],
    ] as const) {
      const group = view.querySelector<HTMLElement>(`#${id}`)!;
      expect(group.getAttribute('role')).toBe('radiogroup');
      expect(document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent).toBe(name);
      const radios = group.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${id}"]`);
      expect(radios).toHaveLength(count);
      expect([...radios].filter((radio) => radio.checked)).toHaveLength(1);
    }
  });

  it('offers the LaTeX delimiters in the Copy group, None first', () => {
    const select = selectById(view, 'set-latex-wrap');
    expect(select.closest('[data-group]')?.getAttribute('data-group')).toBe('copy');
    expect(view.querySelector('label[for="set-latex-wrap"]')?.textContent).toBe('Wrap copied LaTeX in');
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      'None',
      '$ … $',
      '\\( … \\)',
      '$$ … $$',
      '\\[ … \\]',
    ]);
    expect(select.value).toBe('none');

    change(select, 'bracket');
    expect(getSettings().latexWrap).toBe('bracket');
    void updateSettings({ latexWrap: 'dollar' });
    expect(select.value).toBe('dollar');
    void updateSettings({ latexWrap: 'none' });
  });

  it('offers the toolbar icon surface as one labelled select', () => {
    const select = selectById(view, 'set-surface');
    expect(view.querySelector('label[for="set-surface"]')?.textContent).toBe('Toolbar icon opens');
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['panel', 'window', 'tab']);
    expect(select.value).toBe('panel');

    change(select, 'window');
    expect(getSettings().defaultSurface).toBe('window');
    void updateSettings({ defaultSurface: 'tab' });
    expect(select.value).toBe('tab');
    void updateSettings({ defaultSurface: 'panel' });
  });

  it('hosts the equation-size slider and number input under Appearance', () => {
    const number = view.querySelector<HTMLInputElement>('#eq-size-number');
    const range = view.querySelector<HTMLInputElement>('.eq-size__range');
    expect(number).toBeTruthy();
    expect(range).toBeTruthy();
    expect(view.querySelector('label[for="eq-size-number"]')?.textContent).toBe('Equation size');
    expect(number!.closest('details')?.querySelector('summary')?.textContent).toBe('Appearance');

    number!.value = '150';
    number!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(getSettings().equationScale).toBe(1.5);
    expect(range!.value).toBe('150');
  });

  it('is a plain form: the workspace mode supplies the heading and Close', () => {
    expect(view.tagName).toBe('DIV');
    expect(view.querySelector('h1, h2, h3, button.mode__close')).toBeNull();
    expect(view.textContent).not.toContain('Keyboard shortcuts');
  });

  it('folds the form into groups, Copy and Appearance open at first', () => {
    const groups = [...view.querySelectorAll<HTMLDetailsElement>(':scope > details.settings__group')];
    expect(groups.map((g) => g.querySelector('summary')?.textContent)).toEqual([
      'Copy',
      'Appearance',
      'Speech',
      'Typing',
      'Window',
      'Interface',
    ]);
    expect(groups.filter((g) => g.open).map((g) => g.dataset.group)).toEqual(['copy', 'appearance']);
    // Each group's controls are a group named by its summary, as a
    // fieldset's are by its legend.
    for (const g of groups) {
      const fields = g.querySelector('.settings__fields')!;
      expect(fields.getAttribute('role')).toBe('group');
      expect(fields.getAttribute('aria-labelledby')).toBe(g.querySelector('summary')!.id);
    }
  });

  it('remembers which groups are open', async () => {
    const speech = view.querySelector<HTMLDetailsElement>('details[data-group="speech"]')!;
    const copy = view.querySelector<HTMLDetailsElement>('details[data-group="copy"]')!;
    speech.open = true;
    speech.dispatchEvent(new Event('toggle'));
    copy.open = false;
    copy.dispatchEvent(new Event('toggle'));
    expect(getSettings().settingsGroupsOpen).toEqual({ speech: true, copy: false });

    const again = createSettingsView();
    const open = [...again.querySelectorAll<HTMLDetailsElement>('details[open]')].map((g) => g.dataset.group);
    expect(open).toEqual(['appearance', 'speech']);
    await updateSettings({ settingsGroupsOpen: {} });
  });

  it('leaves a native control to speak its own change', async () => {
    const status = document.createElement('div');
    status.id = 'sr-status';
    document.body.appendChild(status);
    choose(view, 'set-theme-dark');
    change(selectById(view, 'set-verbosity'), 'terse');
    const slash = view.querySelector<HTMLInputElement>('#set-slash-fraction')!;
    slash.checked = false;
    slash.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(status.textContent).toBe('');
    await updateSettings({ theme: 'system', speechVerbosity: 'medium', slashFraction: true });
  });

  it('persists and live-applies a theme change', () => {
    choose(view, 'set-theme-high-contrast');
    expect(getSettings().theme).toBe('high-contrast');
    expect(document.documentElement.dataset.theme).toBe('high-contrast');
  });

  it('maps the font-size choice to a numeric scale (root 18px × multiplier)', () => {
    choose(view, `set-fontsize-${24 / 18}`);
    expect(getSettings().fontScale).toBe(24 / 18);
  });

  it('syncs its controls when settings change elsewhere', async () => {
    await updateSettings({ theme: 'dark' });
    expect(view.querySelector<HTMLInputElement>('input[name="set-theme"]:checked')?.value).toBe('dark');
  });

  it('renders the auto-fit checkbox, defaulting to the setting value', () => {
    const input = view.querySelector<HTMLInputElement>('#set-auto-fit');
    const label = view.querySelector('label[for="set-auto-fit"]');
    expect(input).toBeTruthy();
    expect(input?.type).toBe('checkbox');
    expect(input?.checked).toBe(DEFAULT_SETTINGS.autoFit);
    expect(label?.textContent?.length).toBeGreaterThan(0);
  });

  it('toggles autoFit and syncs when changed elsewhere', async () => {
    const input = view.querySelector<HTMLInputElement>('#set-auto-fit')!;
    input.checked = false;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(getSettings().autoFit).toBe(false);

    await updateSettings({ autoFit: true });
    expect(input.checked).toBe(true);
  });

  it('offers one checkbox per piece of interface, labelled', () => {
    for (const spec of INTERFACE_PARTS) {
      const input = view.querySelector<HTMLInputElement>(`#set-part-${spec.part}`);
      const label = view.querySelector(`label[for="set-part-${spec.part}"]`);
      const hint = view.querySelector(`#set-part-${spec.part}-hint`);
      expect(input?.type).toBe('checkbox');
      expect(input?.checked).toBe(true);
      expect(label?.textContent).toBe(spec.label);
      // A hint is there only where it adds a fact the label does not carry.
      expect(hint?.textContent ?? undefined).toBe(spec.hint);
      expect(input?.getAttribute('aria-describedby')).toBe(
        spec.hint ? `set-part-${spec.part}-hint` : null,
      );
      // The checkbox and its heading share one row, like every other
      // checkbox in the form, rather than the heading dropping below it.
      expect(input?.parentElement?.classList.contains('field__row')).toBe(true);
      expect(label?.closest('.field__row')).toBe(input?.parentElement);
    }
  });

  it('switches a piece off and back on from its checkbox', async () => {
    const input = view.querySelector<HTMLInputElement>('#set-part-speak')!;
    input.checked = false;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve();
    expect(isPartShown('speak')).toBe(false);

    input.checked = true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve();
    expect(isPartShown('speak')).toBe(true);
  });

  it('syncs the checkboxes when a piece is switched off elsewhere', async () => {
    await setPart('copy', false);
    expect(view.querySelector<HTMLInputElement>('#set-part-copy')!.checked).toBe(false);
    await showEveryPart();
    expect(view.querySelector<HTMLInputElement>('#set-part-copy')!.checked).toBe(true);
  });

  it('offers "Show every piece" only while something is hidden, keeping its focus', async () => {
    const restore = view.querySelector<HTMLButtonElement>('#set-parts-restore')!;
    const inert = (): string | null => restore.getAttribute('aria-disabled');
    expect(inert()).toBe('true');
    expect(restore.disabled).toBe(false);

    await setPart('source', false);
    expect(inert()).toBe('false');

    restore.focus();
    restore.click();
    await Promise.resolve();
    expect(hiddenParts()).toEqual([]);
    expect(inert()).toBe('true');
    // A disabled button would drop focus to the page, where Escape no
    // longer closes Settings.
    expect(restore.disabled).toBe(false);
    expect(document.activeElement).toBe(restore);
  });

  it('does not offer the equation field: it is always on screen', () => {
    expect(view.querySelector('#set-part-field')).toBeNull();
    expect(view.querySelector('#equation-editor')).toBeNull();
  });
});
