import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Known } from '../../plug';
import type { Before } from '../../plug/copy';
import { beforeOf, type AskBefore } from './before';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

type Said = Awaited<NonNullable<ReturnType<AskBefore>>>;
type Told = NonNullable<Extract<Said, { ok: true }>['data']['before']>;
const told = (more: Partial<Told>): Said => ({
  ok: true,
  data: { before: { state: 'here', lent: false, from: null, closed: [], fills: [], ...more } },
});
const GONE: Said = { ok: true, data: { before: null } };
const LOST: Said = { ok: false, reason: 'unreachable', message: '' };
/** The last answer again and again. */
function asks(...answers: Said[]) {
  const ask = vi.fn<AskBefore>(async () => (answers.length > 1 ? answers.shift()! : answers[0]!));
  return { ask, live: beforeOf('1-1', ask) };
}
const is = (known: Known<Before>) => known.is;

// Catches: a past that costs the exchange many questions, asked for on every opening of the desk and again on every look at History.
it('is asked for only while somebody watches, and once it is there never again', async () => {
  const { ask, live } = asks(told({ state: 'coming' }), told({ state: 'coming' }), told({ from: '2026-12-01T00:00:00.000Z' }));
  await pass(10_000);
  expect(ask).not.toHaveBeenCalled();
  const stop = live.watch(() => undefined);
  await pass(100);
  expect(is(live.read())).toBe('loading');
  stop();
  await pass(60_000);
  expect(ask).toHaveBeenCalledTimes(1);
  live.watch(() => undefined);
  await pass(5_000);
  expect(live.read()).toMatchObject({ is: 'known', value: { from: Date.parse('2026-12-01T00:00:00.000Z') } });
  live.watch(() => undefined);
  await pass(120_000);
  expect(ask).toHaveBeenCalledTimes(3);
});

// Catches: "no closed trades" where the exchange, our server or the clock only kept us from knowing.
it('says why it isn’t known, and goes on asking unless that reading is gone', async () => {
  const { ask, live } = asks(LOST, told({ state: 'missing' }), told({ state: 'too_often' }), GONE);
  live.watch(() => undefined);
  const why: string[] = [];
  for (const ms of [100, 5_000, 61_000, 61_000]) {
    await pass(ms);
    const known = live.read();
    why.push(known.is === 'unknown' ? known.why : known.is);
  }
  expect(why).toEqual([
    'This can’t be read right now. We keep asking.',
    'Hyperliquid didn’t tell what this account did before. We ask again in a minute.',
    'Many people want to see what an account did before. We ask again in a minute.',
    'This account was read too long ago to ask what it did before. Leave it and open it again.',
  ]);
  await pass(300_000);
  expect(ask).toHaveBeenCalledTimes(4);
});

const at = '2026-12-27T04:00:00.000Z';
const fill = { id: '1:sell', symbol: 'ETH-PERP', side: 'sell' as const, size: '1', price: '3000', fee: '1', made: '4', at };
const over = (closedAt: string) => ({ symbol: 'ETH-PERP', side: 'long' as const, result: '3', closedAt });
const older = (known: Known<Before>) => known.is === 'known' && known.value.older;

// Catches: somebody's last trade held back for minutes until their whole history is read, or taken away again when the rest doesn't come.
it('shows the newest page at once, says that older ones are coming, and keeps it whatever becomes of them', async () => {
  const page = { from: '2026-12-27T03:00:00.000Z', closed: [over(at)], fills: [fill] };
  const { live } = asks(
    told({ state: 'coming' }),
    told({ state: 'coming', ...page }),
    told({ state: 'coming', ...page }),
    LOST,
    told({ state: 'too_often' }),
    told({ state: 'missing', ...page }),
    told({ closed: [over(at), over('2026-12-20T00:00:00.000Z')], fills: [fill] }),
  );
  let changes = 0;
  live.watch(() => void (changes += 1));
  await pass(100);
  expect(is(live.read())).toBe('loading');
  await pass(700);
  const first = live.read();
  expect(first).toMatchObject({ is: 'known', value: { older: 'coming', from: Date.parse(page.from), closed: [{ result: '3' }] } });
  const name = first.is === 'known' ? first.value.closed[0]!.id : '';
  changes = 0;
  for (const ms of [700, 700, 5_000]) await pass(ms);
  // The same page again, no answer, and an answer that says "later": what is on the screen stays, as the same thing.
  expect(live.read()).toBe(first);
  expect(changes).toBe(0);
  // The older ones didn't come. That is said, the page stays, and they are asked for again.
  await pass(61_000);
  expect(live.read()).toMatchObject({ is: 'known', value: { older: 'missing', from: Date.parse(page.from), closed: [{ id: name }] } });
  await pass(61_000);
  expect(live.read()).toMatchObject({ is: 'known', value: { from: null, closed: [{ id: name }, {}] } });
  expect(older(live.read())).toBeUndefined();
});

// Catches: "reading older ones" for ever after our service has forgotten the reading, or "no trade closed" where only nobody read it.
it('doesn’t promise older ones that nobody reads any more', async () => {
  for (const closed of [[over(at)], []]) {
    const { live } = asks(told({ state: 'coming', from: at, closed, fills: [fill] }), GONE);
    live.watch(() => undefined);
    await pass(100);
    expect(older(live.read())).toBe('coming');
    await pass(1_000);
    expect(is(live.read())).toBe(closed.length ? 'known' : 'unknown');
    expect(older(live.read())).toBeFalsy();
  }
});
