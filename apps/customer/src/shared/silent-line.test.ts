import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

interface Call {
  readonly url: string;
  readonly method: string;
  readonly signal: AbortSignal | undefined;
  readonly answer: () => void;
}
let calls: Call[] = [];
/** A line on which nothing comes back until a test lets one answer through. */
const line = vi.fn(
  (url: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init?.signal ?? undefined;
      calls.push({ url: String(url), method: init?.method ?? 'GET', signal, answer: () => resolve(new Response('{}')) });
      signal?.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
    }),
);
let api: ReturnType<(typeof import('./api'))['createApiClient']>;
let standsAside: (typeof import('./silent-line'))['standsAside'];
let onLineBack: (typeof import('./silent-line'))['onLineBack'];
const poll = (path: string) => {
  const { signal } = new AbortController();
  standsAside(signal);
  return api.rest(path, z.unknown(), { signal });
};
const to = (path: string) => calls.filter(({ url }) => url.endsWith(path));
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  // each line begins as in a page that was just opened
  vi.resetModules();
  ({ standsAside, onLineBack } = await import('./silent-line'));
  api = (await import('./api')).createApiClient({ fetch: line });
  vi.useFakeTimers();
  calls = [];
  vi.stubGlobal('fetch', line);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a line that lets nothing through', () => {
  // Catches: reads that go on joining the connection attempt that waits longest, so the desk stays old for a minute after the line is back (#22831).
  it('lets no read go out, asks with one small question at a time, and says at once when that is answered', async () => {
    const first = poll('/first');
    await pass(13_500);
    expect(await first).toMatchObject({ ok: false, reason: 'unreachable' });
    // at once: a price that nobody can read any more must not look live while it waits
    expect(await poll('/meanwhile')).toMatchObject({ ok: false, reason: 'unreachable' });
    await pass(14_000);
    expect(to('/meanwhile')).toHaveLength(0);
    const knocks = to('/manifest.webmanifest');
    expect(knocks.length).toBeGreaterThan(1);
    expect(knocks.every(({ signal }) => !signal?.aborted)).toBe(true);
    const back = vi.fn();
    onLineBack(back);
    knocks.at(-1)!.answer();
    await pass(0);
    expect(back).toHaveBeenCalledTimes(1);
    const after = poll('/after');
    to('/after')[0]!.answer();
    expect(await after).toMatchObject({ ok: true });
  });

  it('never has more than five of them out, so that one connection is left for an order', async () => {
    const stop = setInterval(() => void poll('/again'), 2_000);
    await pass(300_000);
    clearInterval(stop);
    const out = to('/manifest.webmanifest').filter(({ signal }) => !signal?.aborted);
    expect(out.length).toBeGreaterThan(3);
    expect(out.length).toBeLessThanOrEqual(5);
  });

  // Catches: what is read for an order refused sooner than it was before, or lost although the line came back in time.
  it('keeps every other read for as long as its caller waits, and sends it with the first answer', async () => {
    void poll('/first');
    await pass(8_500);
    const before = api.rest('/before', z.unknown());
    await pass(5_000);
    const [meanwhile, tooLong] = [api.rest('/meanwhile', z.unknown()), api.rest('/too-long', z.unknown(), { timeoutMs: 3_000 })];
    await pass(4_000);
    expect(await tooLong).toMatchObject({ ok: false, reason: 'unreachable' });
    expect([to('/before').length, to('/before')[0]!.signal?.aborted, to('/meanwhile').length]).toEqual([1, true, 0]);
    to('/manifest.webmanifest')[0]!.answer();
    await pass(0);
    expect([to('/before').length, to('/meanwhile').length, to('/too-long').length]).toEqual([2, 1, 0]);
    to('/before')[1]!.answer();
    to('/meanwhile')[0]!.answer();
    expect([await before, await meanwhile]).toMatchObject([{ ok: true }, { ok: true }]);
  });

  // Catches: an order held back until the line is there again, ended by the silence, or sent a second time when it ends.
  it('never holds, ends or repeats what writes', async () => {
    void poll('/first');
    await pass(8_500);
    const write = { method: 'POST', body: {}, timeoutMs: 60_000 } as const;
    void api.rest('/out', z.unknown(), write);
    await pass(5_000);
    void api.rest('/orders', z.unknown(), write);
    await pass(5_000);
    expect([to('/out').length, to('/orders').length]).toEqual([1, 1]);
    to('/manifest.webmanifest')[0]!.answer();
    await pass(5_000);
    expect([...to('/out'), ...to('/orders')].map(({ signal }) => signal?.aborted)).toEqual([false, false]);
  });

  // Catches: a service that is only slow being asked more often, or losing the answer that was on its way.
  it('neither ends nor repeats a read of a slow service while the line answers', async () => {
    const slow = poll('/slow');
    await pass(9_500);
    to('/manifest.webmanifest')[0]!.answer();
    await pass(5_000);
    expect(to('/slow')).toHaveLength(1);
    expect(to('/slow')[0]!.signal?.aborted).toBe(false);
    to('/slow')[0]!.answer();
    expect(await slow).toMatchObject({ ok: true });
  });
});
