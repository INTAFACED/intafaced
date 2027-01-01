// @vitest-environment happy-dom
import { PLATFORM_PARTS, type PlatformPartStatus } from '@intafaced/contracts/platform-status';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { Status, verdictOf } from './status.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const AT = '2027-01-02T00:00:00.000Z';
const parts = (over: Partial<Record<PlatformPartStatus['part'], Partial<PlatformPartStatus>>> = {}): PlatformPartStatus[] =>
  PLATFORM_PARTS.map((part) => ({ part, state: 'works', why: null, checkedAt: AT, since: null, ...over[part] }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function open(answer: () => Promise<Response>) {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  vi.stubGlobal('fetch', vi.fn(answer));
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  await act(async () => root.render(<Status />));
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
  return {
    text: () => box.textContent,
    later: async (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms))),
    leave: () => act(async () => root.unmount()),
  };
}
const says = (of: PlatformPartStatus[]) => async () => Response.json({ asOf: AT, everyMs: 30_000, parts: of });

// Catches: "Everything works" while a part is broken or nobody measured it.
it('says that everything works only when each part was measured and does', () => {
  expect(verdictOf(parts())).toBe('Everything works');
  expect(verdictOf([])).not.toBe('Everything works');
  expect(verdictOf(parts({ alerts: { state: 'unknown' } }))).toBe('We can’t tell about everything');
  expect(verdictOf(parts({ trading: { state: 'partly', why: 'new_orders_stopped' } }))).toBe('Trading has a problem');
  const away = { state: 'down', why: 'away' } as const;
  expect(verdictOf(parts({ trading: away, moves: away }))).toBe('Some things don’t work right now');
  expect(verdictOf(parts({ account: away, trading: away, moves: away, alerts: away }))).toBe('Nothing works right now');
});

// Catches: "Nothing works" while a part of it does, so that somebody doesn't try the way out that is still open.
it('says that nothing works only when all four are down', () => {
  const away = { state: 'down', why: 'away' } as const,
    old = { state: 'partly', why: 'exchange_old' } as const;
  expect(verdictOf(parts({ account: away, trading: old, moves: old, alerts: old }))).toBe('Some things don’t work right now');
  expect(verdictOf(parts({ account: away, trading: away, moves: { state: 'partly', why: 'network_away' }, alerts: away }))).toBe(
    'Some things don’t work right now',
  );
  expect(verdictOf(parts({ account: away, trading: away, moves: away, alerts: { state: 'unknown' } }))).toBe(
    'Some things don’t work right now',
  );
});

// Catches: the row about trading promising that money can leave while the row under it says that it can't.
it('leaves it to the row about money whether money can leave', async () => {
  const page = await open(says(parts({ trading: { state: 'partly', why: 'new_orders_stopped' }, moves: { state: 'down', why: 'away' } })));
  expect(page.text()).toMatch(/We stopped new orders\. You can still close and cancel\./);
  expect(page.text()).toMatch(/No money can be sent through us right now/);
  expect(page.text()).not.toMatch(/take money out/);
  await page.leave();
});

it('names what is wrong, what it means for them and since when', async () => {
  const page = await open(says(parts({ moves: { state: 'down', why: 'exchange_away', since: AT } })));
  expect(page.text()).toMatch(/Deposits and withdrawals have a problem/);
  expect(page.text()).toMatch(/Doesn’t work.*Don’t send anything again\..*Since/);
  await page.leave();
});

// Catches: a page that goes on saying "Everything works" after our servers stopped answering, or that takes another answer for a good one.
it('takes its words back once nobody answers any more', async () => {
  let well = true;
  const page = await open(async () => (well ? says(parts())() : new Response('<html>', { status: 502 })));
  expect(page.text()).toMatch(/Everything works/);
  well = false;
  await page.later(15_000);
  expect(page.text()).toMatch(/Everything works/);
  await page.later(60_000);
  expect(page.text()).toMatch(/INTAFACED doesn’t answer/);
  expect(page.text()).not.toMatch(/Works/);
  well = true;
  await page.later(15_000);
  expect(page.text()).toMatch(/Everything works/);
  await page.leave();
});
