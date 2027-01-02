import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { VenueFill } from '../../../features/trade/venue-api';
import { walked } from '../trades-of';
import { activityOf, daysOf, rowsOf, sumsOf } from './activity';
import { hash, iso, none, passed, price } from './month.testkit';
import { movedOf } from './moved';

const START = Date.parse('2026-09-01T00:07:00Z');
const NOW = Date.parse('2026-12-24T12:00:00Z');
const COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'AVAX', 'LINK', 'kPEPE', 'HYPE', 'ARB'];
const cents = (value: number) => (value / 100).toString();
const row = (id: string, symbol: string, buys: boolean, size: number, at: number, more: Partial<VenueFill>): VenueFill => ({
  fillId: id,
  venueClientOrderId: `order-${id}`,
  symbol,
  side: buys ? 'buy' : 'sell',
  price: cents(1_000 + ((at / 1_000) % 977)),
  amount: cents(size),
  role: 'taker',
  venueFee: (((at / 1_000) % 83) / 1_000).toString(),
  builderFee: '0.01',
  feeAsset: 'USDC',
  realisedPnl: '0',
  filledAt: iso(at),
  ...more,
});
/** As many fills as the exchange lists: 5,000 trades in ten markets, each opened by one fill and closed by the next. */
const trips = Array.from({ length: 5_000 }, (_, i): VenueFill[] => {
  const [symbol, long, size, at] = [`${COINS[i % 10]}-PERP`, i % 3 !== 0, (i % 97) + 1, START + i * 1_900_000];
  const [made, origin] = [cents(((i * 37) % 4_001) - 2_000), (['user', 'stop', 'take_profit', 'liquidation'] as const)[i % 4]!];
  return [
    row(`in-${i}`, symbol, long, size, at, { positionBefore: '0', origin: 'user' }),
    row(`out-${i}`, symbol, !long, size, at + 900_000, { positionBefore: cents(long ? size : -size), realisedPnl: made, origin }),
  ];
})
  .flat()
  .reverse();
/** What else an account does: orders in parts, trades that turn, coins, fees in a coin, a fill that is missing and figures nobody can read. */
const mixed = Array.from({ length: 60 }, (_, i): VenueFill[] => {
  const at = START + i * 1_900_000;
  const order = { venueClientOrderId: `whole-${i}` };
  const odd = i % 7 === 0 ? { venueFee: 'unread' } : i % 11 === 0 ? { price: '' } : {};
  return [
    row(`a-${i}`, 'BTC-PERP', true, 100, at, { ...order, positionBefore: '0' }),
    row(`b-${i}`, 'BTC-PERP', true, 50, at + 1_000, { ...order, positionBefore: i % 5 === 0 ? '7' : '1' }),
    row(`c-${i}`, 'BTC-PERP', false, 250, at + 2_000, { positionBefore: '1.5', realisedPnl: '3.21', origin: 'stop', ...odd }),
    row(`d-${i}`, 'BTC-PERP', true, 100, at + 3_000, { positionBefore: '-1', feeAsset: i % 9 === 0 ? 'HYPE' : 'USDH', origin: 'adl' }),
    row(`e-${i}`, 'SOL-USDC', true, 300, at + 4_000, { feeAsset: i % 2 ? 'SOL' : 'USDC', realisedPnl: null }),
    row(`f-${i}`, 'SOL-USDC', false, 200, at + 5_000, { ...odd, venueClientOrderId: null, realisedPnl: null }),
  ];
})
  .flat()
  .reverse();
const funding = Array.from({ length: 200 }, (_, i) => ({
  paymentId: `paid-${i}`,
  symbol: `${COINS[i % 10]}-PERP`,
  asset: 'USDC',
  side: 'long' as const,
  size: '1',
  markPrice: null,
  rate: '0.0001',
  amount: cents((i % 41) - 20),
  periodAt: iso(Date.parse('2026-09-01T00:00:00Z') + i * 3_600_000),
}));

function history(fills: readonly VenueFill[], only?: Parameters<typeof rowsOf>[4]) {
  const moved = movedOf({ ...none, fills, funding, passed: [passed('in', 'USDC', '30', 3, hash('b'))] });
  const told = walked(fills, funding);
  const trades = told.ended.map((one) => one.trade);
  const orders = new Map(fills.flatMap((one) => (one.venueClientOrderId ? [[one.fillId, one.venueClientOrderId]] : [])));
  return { moved, told, trades, rows: rowsOf(moved, price, trades, orders, only) };
}
/**
 * Every figure to its last digit, wherever a field stands in its row. Why a fee isn't known names a day of the person's own clock. Which close was
 * forced came later than these digests (#20330) and is no figure: it is asked for by itself, so that they still stand for the code before.
 * So did the fee of buying what was sold (#22574), which is in none of a line's other figures: `activity.test.ts` asks for it.
 */
const digest = (of: unknown): string =>
  createHash('sha256')
    .update(
      JSON.stringify(of, (key, value: unknown) =>
        key === 'liquidation' || key === 'buying'
          ? undefined
          : key === 'uncounted'
            ? value !== null
            : typeof value === 'bigint'
              ? `${value}n`
              : value && typeof value === 'object' && !Array.isArray(value)
                ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
                : value,
      ),
    )
    .digest('hex')
    .slice(0, 16);

describe('the history of an account with as many trades as the exchange lists', () => {
  // Catches: a figure, an order of the lines or a trade that changes when this is made quicker. The digests are those of the code before (#20012).
  it.each([
    {
      name: '10,000 fills',
      fills: trips,
      only: undefined,
      is: { moved: 'e54c8e7806918e4d', told: '088bf20e2bdc11ac', rows: 'a2b97be78c577900', all: '27468eb741dcb7da' },
    },
    {
      name: 'everything else',
      fills: mixed,
      only: undefined,
      is: { moved: 'be36b6f90788d422', told: '0159aaca960d7efc', rows: '80ca888d254eca8c', all: '62fb63a4983f9d98' },
    },
    {
      name: 'a copied account',
      fills: mixed,
      only: ['trading'] as const,
      is: { moved: 'be36b6f90788d422', told: '0159aaca960d7efc', rows: 'd374451081375a5c', all: 'a481934dba9a7a22' },
    },
  ])('says the same to the last digit: $name', ({ fills, only, is }) => {
    const { moved, told, rows } = history(fills, only);
    const all = activityOf(rows, {}, rows.length, [], NOW);
    expect({ moved: digest(moved), told: digest(told), rows: digest(rows), all: digest(all) }).toEqual(is);
    const forced = fills.filter((one) => one.origin === 'liquidation' && one.symbol.endsWith('-PERP')).map((one) => one.fillId);
    for (const list of [moved, rows]) expect(list.flatMap((one) => (one.liquidation ? [one.id] : [])).sort()).toEqual([...forced].sort());
  });

  // Catches: a line counted on the day beside its own, because days that lie side by side are no longer worked out for each line.
  it.each(['day', 'week', 'month'] as const)('puts each line in its own %s', (by) => {
    const { rows, trades } = history(trips);
    const begin = (at: number) => {
      const day = new Date(at);
      if (by === 'month') day.setDate(1);
      if (by === 'week') day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
      return day.setHours(0, 0, 0, 0);
    };
    const days = daysOf(rows, trades, START, NOW, by);
    for (const { at, closed, funding: paid, fees, booked, won, lost } of days) {
      const sums = sumsOf(rows.filter((one) => begin(one.at) === at));
      expect({ closed, paid, fees, booked }).toEqual({ closed: sums.closed, paid: sums.funding, fees: sums.fees, booked: sums.earned });
      const results = trades.filter((one) => begin(one.closedAt) === at).map((one) => Number(one.result));
      expect([won, lost]).toEqual([results.filter((one) => one > 0).length, results.filter((one) => one < 0).length]);
    }
    expect(days.reduce((sum, one) => sum + one.won + one.lost, 0)).toBeGreaterThan(4_900);
  });

  // Catches: the page with everything and the list beside it each putting the orders together and adding them up for themselves.
  it('puts orders together once for all who ask in one reading', () => {
    const { rows } = history(mixed);
    const [page, list] = [activityOf(rows, {}, 100, [], NOW), activityOf(rows, {}, 200, ['a gap'], NOW)];
    const whole = page.lines.find((one) => one.parts);
    expect(whole?.parts).toHaveLength(2);
    expect(list.lines.find((one) => one.id === whole!.id)!.parts).toBe(whole!.parts);
    expect(list.sums).toBe(page.sums);
  });
});
