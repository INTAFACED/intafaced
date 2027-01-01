import { expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { begins, heard } from '@intafaced/follow-sum';
import { asksFor, firstOf, keptLive, next, readLive, type Live } from './live.js';
import type { StandingReading } from './source.js';

const $ = parseAmount;
const opened = heard(
  begins($('0'), 1, $('100')),
  { side: 'buy', price: $('100'), size: $('2'), before: $('0'), atMs: 2, theirMoney: $('1000'), came: $('0') },
  1,
);
const live: Live = {
  sinceMs: 1,
  readMs: 2,
  n: 1,
  theirMoney: $('1000'),
  emptySinceMs: null,
  coins: new Map([['ETH', { ...opened, want: $('0.5'), meant: $('0.7') }]]),
  prices: new Map([['ETH', $('100')]]),
  known: new Map([['a', 2]]),
  gaveUp: new Map([['BTC', 2]]),
  moved: [
    { atMs: 1, amount: $('5') },
    { atMs: 2, amount: null },
  ],
  movesUntilMs: 2,
  unexplained: new Map([['SOL', 2]]),
};

it('reads back all it wrote down', () => {
  expect(readLive(JSON.parse(JSON.stringify(keptLive(live))))).toEqual(live);
});

it('reads what an earlier version wrote down: what it did not know counts as nothing lost', () => {
  const kept = keptLive(live);
  const old = { ...kept, coins: kept.coins.map(([coin, one]) => [coin, { ...Object(one), meant: undefined }]) };
  expect(readLive(JSON.parse(JSON.stringify(old))).coins.get('ETH')).toMatchObject({ want: $('0.5'), meant: $('0') });
});

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 11, 31, 8);
/** Someone who opens, gets money in every minute, and adds an hour and a half later. `reads`: how often somebody looks at them. */
function anHourAndAHalf(reads: number, moved: (n: number) => string | null) {
  const moves = Array.from({ length: 90 }, (_, n) => ({ atMs: T0 + (n + 1) * MINUTE, dollars: moved(n), futures: '0' }));
  const fill = (id: string, before: string, atMs: number) => ({
    id,
    coin: 'BTC',
    side: 'buy' as const,
    price: '100',
    size: '1',
    before,
    fee: null,
    atMs,
  });
  const fills = [fill('a', '0', T0 + 500), fill('b', '1', T0 + 90 * MINUTE + 30_000)];
  let live = firstOf({ atMs: T0, kept: 'together', dollars: '1000', futures: '1000', open: [] } as StandingReading);
  let [furthest, came] = [0, null as unknown];
  for (let atMs = T0 + reads; atMs <= T0 + 92 * MINUTE; atMs += reads) {
    const size = String(fills.filter((one) => one.atMs <= atMs).length);
    const { fromMs, movesFromMs } = asksFor(live);
    furthest = Math.max(furthest, atMs - movesFromMs);
    const told = next(
      live,
      {
        atMs,
        kept: 'together',
        dollars: '1000',
        futures: '1000',
        open: size === '0' ? [] : [{ coin: 'BTC', size, price: '100' }],
      } as StandingReading,
      {
        fills: fills.filter((one) => one.atMs >= fromMs && one.atMs <= atMs),
        // The exchange tells each of them half a minute late.
        moves: moves.filter((one) => one.atMs >= movesFromMs && one.atMs <= atMs - 30_000),
      },
    );
    if ('waits' in told) throw new Error('nothing is missing here');
    live = readLive(JSON.parse(JSON.stringify(keptLive(told.live))));
    const one = live.coins.get('BTC');
    came = one?.grew?.came ?? came;
    // Decided the moment it was heard, as somebody who follows does it.
    if (one?.grew) {
      const part = { money: 1n, worth: 1n };
      live = { ...live, coins: new Map([['BTC', { ...one, part, adds: { ...part, atMs: one.atMs }, grew: null, want: $('1') }]]) };
    }
    expect(live.moved.length).toBeLessThanOrEqual(1);
  }
  return { furthest, came };
}
// Catches: a list of everything that came in since they opened, read anew every second, for hours, and longer each time.
it('knows what came in since they opened without asking for it again', () => {
  const { furthest, came } = anHourAndAHalf(5_000, () => '10');
  expect(came).toBe($('900'));
  expect(furthest).toBeLessThanOrEqual(MINUTE + 5_000);
});
it('takes more than all they had where one of them has no amount', () => {
  expect(anHourAndAHalf(5_000, (n) => (n === 3 ? null : '10')).came).toBe($('1000'));
});
