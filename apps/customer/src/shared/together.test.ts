import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApiClient } from './api';
import { mayWait, untilBeat } from './together';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const partsOf = (url: string) => new URL(url, 'https://intafaced.test').searchParams.getAll('ask');

function page(
  door: (url: string) => Response | Promise<Response> = (url) =>
    json({ answers: partsOf(url).map((part) => ({ status: 200, body: { part } })) }),
) {
  const asked: string[] = [];
  let token = 'TEST-1';
  const api = createApiClient({
    token: () => token,
    fetch: async (url, init) => {
      asked.push(`${(init?.headers as Record<string, string>).authorization} ${String(url)}`);
      return String(url).startsWith('/api/v1/together') ? door(String(url)) : json({ part: String(url) });
    },
  });
  /** A read that came back by itself, unless somebody waits for it. */
  const read = (path: string, waits = true) => {
    const { signal } = new AbortController();
    if (waits) mayWait(signal);
    return api.rest(path, z.object({ part: z.string() }), { signal });
  };
  return { api, read, asked, as: (next: string) => (token = next) };
}

describe('what comes back by itself goes out together', () => {
  it('each read gets its own answer out of one question', async () => {
    const { read, asked } = page();
    const all = Promise.all([read('/venue/positions'), read('/venue/balances'), read('/venue/positions')]);
    await vi.runAllTimersAsync();
    expect((await all).map((one) => one.ok && one.data.part)).toEqual([
      '/api/v1/venue/positions',
      '/api/v1/venue/balances',
      '/api/v1/venue/positions',
    ]);
    expect(asked).toHaveLength(1);
  });

  it('what somebody waits for goes alone and at once, and so does a read of another service', async () => {
    const { api, read, asked } = page();
    void read('/venue/positions', false);
    const { signal } = new AbortController();
    mayWait(signal);
    void api.plain('notify', '/alerts', z.unknown(), { signal });
    await vi.advanceTimersByTimeAsync(0);
    expect(asked.map((one) => one.split(' ').at(-1))).toEqual(['/api/v1/venue/positions', '/api/notify/alerts']);
  });

  // Catches: the reads of the person before, waiting for company, that leave with the next person's sign-in.
  it('two sign-ins never share a question', async () => {
    const { read, asked, as } = page();
    void read('/venue/positions');
    void read('/venue/balances');
    as('TEST-2');
    void read('/venue/positions');
    void read('/venue/fills');
    await vi.runAllTimersAsync();
    expect(asked.map((one) => [one.split(' ')[1], partsOf(one.split(' ').at(-1)!).length])).toEqual([
      ['TEST-1', 2],
      ['TEST-2', 2],
    ]);
  });

  it("a refused part is refused alone, and one that wasn't ready is asked for alone", async () => {
    const { read, asked } = page(() => json({ answers: [{ status: 403, body: { code: 'TEST.not_yours', message: 'No' } }, null] }));
    const all = Promise.all([read('/venue/positions'), read('/venue/balances')]);
    await vi.runAllTimersAsync();
    expect(await all).toMatchObject([
      { ok: false, reason: 'forbidden', code: 'TEST.not_yours' },
      { ok: true, data: { part: '/api/v1/venue/balances' } },
    ]);
    expect(asked).toHaveLength(2);
  });

  it('an older service without this door is asked one by one, and a silent one says so for each read', async () => {
    const older = page(() => json({ code: 'NotFound' }, 404));
    const all = Promise.all([older.read('/venue/positions'), older.read('/venue/balances')]);
    await vi.runAllTimersAsync();
    expect((await all).every((one) => one.ok)).toBe(true);
    void older.read('/venue/positions');
    void older.read('/venue/balances');
    await vi.advanceTimersByTimeAsync(0);
    expect(older.asked).toHaveLength(5);

    const silent = page(() => Promise.reject(new TypeError('TEST: away')));
    const none = Promise.all([silent.read('/venue/positions'), silent.read('/venue/balances')]);
    await vi.runAllTimersAsync();
    expect(await none).toMatchObject([
      { ok: false, reason: 'unreachable' },
      { ok: false, reason: 'unreachable' },
    ]);
    expect(silent.asked).toHaveLength(1);
  });

  it('a read of every two seconds stays one of every two seconds, whenever its answer came', () => {
    expect([80, 700, 990].map((answered) => answered + untilBeat(2_000, answered))).toEqual([2_000, 2_000, 2_000]);
    expect(untilBeat(2_000, 1_900)).toBe(2_100);
    expect(untilBeat(150, 80)).toBe(150);
  });
});
