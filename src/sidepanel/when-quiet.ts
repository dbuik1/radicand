/**
 * Background work that must not run while the user is typing.
 *
 * Some start-up work (the speech engine, the symbol search index) is one
 * main-thread task too long to split, and a key pressed during it paints
 * only when it ends. `requestIdleCallback` alone is not enough: the browser
 * is idle between two keystrokes. Each job here waits for
 * {@link QUIET_MS} with no key, pointer, wheel or input event in the
 * document, then for an idle period; activity in between starts the wait
 * again. Jobs run one per quiet spell, in order.
 */

/** How long the panel must go without input before a job starts. */
export const QUIET_MS = 2000;

const ACTIVITY = ['keydown', 'pointerdown', 'input', 'wheel'] as const;

export function whenQuiet(jobs: readonly (() => void)[], quietMs = QUIET_MS): void {
  const queue = [...jobs];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastActivity = performance.now();

  const stop = (): void => {
    clearTimeout(timer);
    for (const type of ACTIVITY) document.removeEventListener(type, onActivity, true);
  };
  const arm = (): void => {
    clearTimeout(timer);
    timer = setTimeout(waitForIdle, Math.max(0, quietMs - (performance.now() - lastActivity)));
  };
  const runNext = (): void => {
    if (performance.now() - lastActivity < quietMs) return arm();
    queue.shift()?.();
    if (queue.length === 0) return stop();
    lastActivity = performance.now();
    arm();
  };
  function waitForIdle(): void {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(runNext, { timeout: 1000 });
    else runNext();
  }
  function onActivity(): void {
    lastActivity = performance.now();
    arm();
  }

  if (queue.length === 0) return;
  for (const type of ACTIVITY) {
    document.addEventListener(type, onActivity, { capture: true, passive: true });
  }
  arm();
}
