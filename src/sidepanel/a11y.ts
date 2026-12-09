/**
 * Accessibility helpers: a centralised live-region announcer. Every
 * non-focus-stealing status message in the extension goes through here
 * (WCAG 2.2 SC 4.1.3).
 *
 * The live regions themselves live in index.html so they are present in the
 * accessibility tree before any script runs.
 */

type Politeness = 'polite' | 'assertive';

const REGION_IDS: Record<Politeness, string> = {
  polite: 'sr-status',
  assertive: 'sr-alert',
};

/**
 * Announce a change of state to assistive technology without moving focus:
 * "Bold on", a list count, a setting echo. Always polite. A result the user
 * acted for, and every error, goes through {@link report} instead, so it is
 * shown as well as spoken.
 */
export function announce(message: string): void {
  speak(message, 'polite');
}

/**
 * Interrupt with a form error that is already shown beside its field. The
 * result line stays out of it, so the message is not on screen twice.
 */
export function announceFieldError(message: string): void {
  speak(message, 'assertive');
}

/**
 * Write to a live region. The region is cleared first so that the *same*
 * string twice in a row is still spoken (some screen readers suppress
 * identical consecutive values).
 */
function speak(message: string, politeness: Politeness): void {
  const region = document.getElementById(REGION_IDS[politeness]);
  if (!region) return;

  region.textContent = '';
  // Defer to the next frame so the cleared value is committed first.
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}

/** What happened: a step that completed, or one that failed. */
export type ResultKind = 'done' | 'error';

let showResult: ((message: string, kind: ResultKind) => void) | null = null;
let hideResult: (() => void) | null = null;

/**
 * Register the on-screen place where results appear (the result line under
 * the actions), and how to empty it. Absent where that line is not mounted.
 */
export function setResultDisplay(
  show: (message: string, kind: ResultKind) => void,
  hide?: () => void,
): void {
  showResult = show;
  hideResult = hide ?? null;
}

/**
 * Empty the on-screen result line. Called when the user moves to another
 * view or form, where a result about the last one would read as news about
 * the new one. What the live region said is not taken back.
 */
export function clearResult(): void {
  hideResult?.();
}

/**
 * Report the result of a committing step – a save, an import, a copy – to
 * everyone: spoken through the live region and shown on screen. A result
 * that only a screen reader hears leaves a sighted user unsure it happened.
 */
export function report(message: string, kind: ResultKind = 'done'): void {
  speak(message, kind === 'error' ? 'assertive' : 'polite');
  showResult?.(message, kind);
}
