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
  ({ standsAside } = await import('./silent-line'));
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
  it('holds the reads back, asks with one small question at a time, and lets them go with its answer', async () => {
    const first = poll('/first');
    await pass(13_500);
    expect(await first).toMatchObject({ ok: false, reason: 'unreachable' });
    const held = poll('/held');
    await pass(14_000);
    expect(to('/held')).toHaveLength(0);
    const knocks = to('/manifest.webmanifest');
    expect(knocks.length).toBeGreaterThan(1);
    expect(knocks.every(({ signal }) => !signal?.aborted)).toBe(true);
    knocks.at(-1)!.answer();
    await pass(0);
    expect(to('/held')).toHaveLength(1);
    // it has its whole time from there
    await pass(5_000);
    to('/held')[0]!.answer();
    expect(await held).toMatchObject({ ok: true });
  });

  it('never has more than five of them out, so that one connection is left for an order', async () => {
    const stop = setInterval(() => void poll('/again'), 2_000);
    await pass(300_000);
    clearInterval(stop);
    expect(to('/manifest.webmanifest')).toHaveLength(5);
  });

  // Catches: an order, or what is read for one, waiting for the line or ended by it.
  it('leaves every other call alone', async () => {
    void poll('/first');
    await pass(8_500);
    void api.rest('/checked', z.unknown());
    await pass(5_000);
    expect(to('/checked')[0]!.signal?.aborted).toBe(false);
    void api.rest('/orders', z.unknown(), { method: 'POST', body: {} });
    void api.rest('/late', z.unknown());
    await pass(0);
    expect([to('/orders').length, to('/late').length]).toEqual([1, 1]);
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
