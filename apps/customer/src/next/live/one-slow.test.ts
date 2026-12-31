// @vitest-environment happy-dom
/** One read that hangs once, while the desk is open: a stop that was just confirmed never looks unchecked for it, and nothing beside it gets old. */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { services, session } from './outage.testkit';

const ends: (() => void)[] = [];
beforeAll(async () => void (await import('./account')), 180_000);
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  vi.useFakeTimers({ now: Date.parse('2026-12-31T06:00:00Z') });
});
afterEach(() => {
  for (const end of ends.splice(0)) end();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** As our service does it: a part that is late comes back empty after a second, the others come, and the page asks for that one alone. */
function holds(part: string, times: { left: number }) {
  const answer = globalThis.fetch;
  const is = (address: string) => address.split('?')[0]!.endsWith(`/${part}`);
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input), 'https://test');
    if (times.left > 0 && url.pathname.endsWith('/together')) {
      const asked = url.searchParams.getAll('ask');
      if (!asked.some(is)) return answer(input, init);
      // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- this file runs on vi.useFakeTimers(): the second is the service's answer time, no real wait
      await new Promise((go) => setTimeout(go, 1_000));
      const said = (await (await answer(input, init)).json()) as { answers: unknown[] };
      return Response.json({ answers: said.answers.map((one, i) => (is(asked[i]!) ? null : one)) });
    }
    if (times.left === 0 || !is(url.pathname)) return answer(input, init);
    times.left -= 1;
    return new Promise((_, no) => init?.signal?.addEventListener('abort', () => no(init.signal!.reason), { once: true }));
  });
}

it.each(['orders/open', 'positions', 'account-summary'])(
  'keeps stops checked and the account of now while one read of %s hangs',
  async (part) => {
    const ours = services();
    ours.begin(false);
    const times = { left: 0 };
    holds(part, times);
    const { pageSession } = await import('../../features/session/page-session');
    const { keptHere } = await import('../../shared/kept-here');
    keptHere.set('venue-reads-through-us', '1');
    const { account, positions, orders } = await import('./account');
    const shown = { account, positions, orders };
    for (const one of Object.values(shown)) ends.push(one.watch(() => undefined));
    pageSession.commit(session());
    await vi.advanceTimersByTimeAsync(20_000);
    times.left = 1;
    let oldest = 0;
    for (let s = 0; s < 40; s += 1) {
      await vi.advanceTimersByTimeAsync(1_000);
      for (const [name, one] of Object.entries(shown)) {
        const now = one.read();
        expect(now.is, `${name} after ${s + 1} s`).toBe('known');
        if ('at' in now) oldest = Math.max(oldest, Date.now() - now.at!);
      }
      const now = positions.read();
      expect('value' in now && now.value[0]?.guardsRead, `stops after ${s + 1} s`).toBe('known');
    }
    expect(times.left).toBe(0);
    expect(oldest).toBeLessThan(10_000);
  },
  60_000,
);
