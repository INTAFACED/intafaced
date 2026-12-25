// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReplayAsk, Replayed } from './account-replay';
import { replayInWorker, resetReplayWorker, type ReplayWorkerRequest, type ReplayWorkerResponse } from './account-replay-run';

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent<ReplayWorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  readonly posted: ReplayWorkerRequest[] = [];
  terminated = false;

  constructor(_url: URL, _options?: WorkerOptions) {
    FakeWorker.instances.push(this);
  }

  postMessage(data: ReplayWorkerRequest): void {
    this.posted.push(data);
  }

  terminate(): void {
    this.terminated = true;
  }

  reply(response: ReplayWorkerResponse): void {
    this.onmessage?.({ data: response } as MessageEvent<ReplayWorkerResponse>);
  }

  crash(message = 'worker exploded'): void {
    this.onerror?.({ message } as ErrorEvent);
  }
}

const ask = (money: bigint): ReplayAsk => ({
  account: { shared: money, held: [] },
  money,
  days: new Map(),
});

const replayed = (days: number): Replayed => ({ lasts: { is: 'day', days }, leftOut: [], starts: 400 });

beforeEach(() => {
  FakeWorker.instances = [];
  vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => {
  resetReplayWorker();
  vi.unstubAllGlobals();
});

describe('persistent replay worker pool', () => {
  it('reuses a single Worker across concurrent and sequential calls and matches responses by request id', async () => {
    const controller = new AbortController();
    const p1 = replayInWorker(ask(100n), controller.signal);
    const p2 = replayInWorker(ask(200n), controller.signal);
    expect(FakeWorker.instances).toHaveLength(1);
    const worker = FakeWorker.instances[0]!;
    expect(worker.posted).toHaveLength(2);
    const [req1, req2] = worker.posted as [ReplayWorkerRequest, ReplayWorkerRequest];
    expect(req1.id).not.toBe(req2.id);

    // Reply out of order: each caller gets its own response.
    worker.reply({ id: req2.id, result: replayed(20) });
    worker.reply({ id: req1.id, result: replayed(10) });
    expect(await Promise.all([p1, p2])).toEqual([replayed(10), replayed(20)]);
    expect(worker.terminated).toBe(false);

    // Subsequent call reuses the same live worker.
    const p3 = replayInWorker(ask(300n), controller.signal);
    expect(FakeWorker.instances).toHaveLength(1);
    const req3 = worker.posted[2]!;
    worker.reply({ id: req3.id, result: replayed(30) });
    expect(await p3).toEqual(replayed(30));
  });

  it('aborts only the cancelled request, ignores its late reply, and keeps the worker alive', async () => {
    const a = new AbortController();
    const b = new AbortController();
    const pA = replayInWorker(ask(1n), a.signal);
    const pB = replayInWorker(ask(2n), b.signal);
    const worker = FakeWorker.instances[0]!;
    const [reqA, reqB] = worker.posted as [ReplayWorkerRequest, ReplayWorkerRequest];

    a.abort(new Error('cancelled'));
    await expect(pA).rejects.toThrow('cancelled');
    expect(worker.terminated).toBe(false);

    // Late reply for aborted request is ignored; sibling request resolves normally.
    worker.reply({ id: reqA.id, result: replayed(1) });
    worker.reply({ id: reqB.id, result: replayed(2) });
    expect(await pB).toEqual(replayed(2));
  });

  it('recovers cleanly after a worker error by terminating, rejecting pending callers, and spawning a fresh worker', async () => {
    const c = new AbortController();
    const p1 = replayInWorker(ask(1n), c.signal);
    const p2 = replayInWorker(ask(2n), c.signal);
    const first = FakeWorker.instances[0]!;
    first.crash('oom');
    await expect(p1).rejects.toThrow('oom');
    await expect(p2).rejects.toThrow('oom');
    expect(first.terminated).toBe(true);

    // Next request spawns a fresh worker and resolves.
    const p3 = replayInWorker(ask(3n), c.signal);
    expect(FakeWorker.instances).toHaveLength(2);
    const second = FakeWorker.instances[1]!;
    second.reply({ id: second.posted[0]!.id, result: replayed(99) });
    expect(await p3).toEqual(replayed(99));
  });

  it('rejects a per-request error response without killing the shared worker', async () => {
    const c = new AbortController();
    const pBad = replayInWorker(ask(1n), c.signal);
    const pGood = replayInWorker(ask(2n), c.signal);
    const worker = FakeWorker.instances[0]!;
    const [reqBad, reqGood] = worker.posted as [ReplayWorkerRequest, ReplayWorkerRequest];
    worker.reply({ id: reqBad.id, error: 'bad input' });
    worker.reply({ id: reqGood.id, result: replayed(55) });
    await expect(pBad).rejects.toThrow('bad input');
    expect(await pGood).toEqual(replayed(55));
    expect(worker.terminated).toBe(false);
  });
});
