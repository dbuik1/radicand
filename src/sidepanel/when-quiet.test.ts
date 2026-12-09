// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { QUIET_MS, whenQuiet } from './when-quiet';

describe('whenQuiet', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const typeFor = async (ms: number): Promise<void> => {
    for (let elapsed = 0; elapsed < ms; elapsed += 300) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }));
      await vi.advanceTimersByTimeAsync(300);
    }
  };

  it('holds its jobs while keys keep arriving', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const job = vi.fn();
    whenQuiet([job]);
    await typeFor(6000);
    expect(job).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(QUIET_MS + 50);
    expect(job).toHaveBeenCalledTimes(1);
  });

  it('runs one job per pause, in order', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const order: string[] = [];
    whenQuiet([() => order.push('first'), () => order.push('second')]);
    await vi.advanceTimersByTimeAsync(QUIET_MS + 50);
    expect(order).toEqual(['first']);
    await typeFor(1500);
    expect(order).toEqual(['first']);
    await vi.advanceTimersByTimeAsync(QUIET_MS + 50);
    expect(order).toEqual(['first', 'second']);
  });
});
