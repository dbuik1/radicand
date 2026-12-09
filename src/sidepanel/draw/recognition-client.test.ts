import { describe, it, expect, vi, afterEach } from 'vitest';
import type { RecognitionRequest } from './recognition-protocol';
import type { Stroke } from './recogniser';

/** A worker stand-in that holds each ranking until the test answers it. */
class FakeWorker {
  static last: FakeWorker;
  posted: RecognitionRequest[] = [];
  private listeners = new Map<string, ((event: unknown) => void)[]>();
  constructor() {
    FakeWorker.last = this;
  }
  addEventListener(type: string, fn: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  postMessage(request: RecognitionRequest): void {
    this.posted.push(request);
  }
  answer(id: number, label: string): void {
    for (const fn of this.listeners.get('message') ?? []) {
      fn({ data: { type: 'result', id, recognition: { label } } });
    }
  }
}

const stroke = (x: number): Stroke => [[x, 0], [x, 1]] as unknown as Stroke;
const recognitions = () => FakeWorker.last.posted.filter((r) => r.type === 'recognise');

describe('worker recogniser', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('ranks only the newest drawing after the one in the worker', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { loadWorkerRecogniser } = await import('./recognition-client');
    const recogniser = (await loadWorkerRecogniser())!;

    const first = recogniser.recognise([stroke(1)]);
    const second = recogniser.recognise([stroke(1), stroke(2)]);
    const third = recogniser.recognise([stroke(1), stroke(2), stroke(3)]);
    expect(recognitions()).toHaveLength(1);

    const [inWorker] = recognitions() as { id: number }[];
    FakeWorker.last.answer(inWorker!.id, 'one');
    expect(await first).toEqual({ label: 'one' });
    await vi.waitFor(() => expect(recognitions()).toHaveLength(2));

    const newest = recognitions()[1] as { id: number; strokes: Stroke[] };
    expect(newest.strokes).toHaveLength(3);
    FakeWorker.last.answer(newest.id, 'three');
    expect(await second).toEqual({ label: 'three' });
    expect(await third).toEqual({ label: 'three' });
  });
});
