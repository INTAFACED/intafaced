import { describe, expect, it } from 'vitest';
import { liquidationPriceOf } from '@intafaced/venue-contracts';
import { parseAmount } from '../../../../shared/money';
import { moneyOf, replay, withOrder, type PastDays, type ReplayAccount, type ReplayHeld } from './account-replay';

const $ = parseAmount;
const FIVE_PERCENT = [{ maintenanceRate: $('0.05'), maintenanceDeduction: 0n }];

/** A market that stands at 100, with a day on which it dips and comes back wherever `dip` names a lower price. */
function days(count: number, dip: (day: number) => string | null = () => null, close = '100'): PastDays {
  const at = Array.from({ length: count }, (_, day) => $(dip(day) ?? close));
  return { high: at.map(() => $(close)), low: at, close: at.map(() => $(close)) };
}
const every = (n: number, price: string) => (day: number) => (day > 0 && day % n === 0 ? price : null);

const held = (over: Partial<ReplayHeld> = {}): ReplayHeld => ({
  symbol: 'A',
  size: $('10'),
  mark: $('100'),
  own: null,
  stops: [],
  tiers: FIVE_PERCENT,
  ...over,
});
const count = (account: ReplayAccount, past: Record<string, PastDays>, money = moneyOf(account)) =>
  replay({ account, money, days: new Map(Object.entries(past)) });

describe('how long an account would have lasted', () => {
  // 10 at 100 on 200 of money is closed by force below 84.21: 200 + 10 × (84.21 − 100) = 5% × 842.1.
  it('counts the day by which half of the starts had lost a tenth of the money', () => {
    const dips = days(361, every(120, '80'));
    expect(count({ shared: $('200'), held: [held()] }, { A: dips })).toEqual({ lasts: { is: 'day', days: 60 }, leftOut: [], starts: 360 });
    expect(count({ shared: $('300'), held: [held()] }, { A: dips }).lasts).toEqual({ is: 'over', days: 90 });
  });

  it('says 60 → 20 for one more order that small dips are enough for', () => {
    const past = { A: days(361, (day) => every(120, '80')(day) ?? every(40, '92')(day)) };
    const now: ReplayAccount = { shared: $('200'), held: [held()] };
    const buy = { symbol: 'A', side: 'buy', amount: $('10'), reduceOnly: false, mark: $('100'), tiers: FIVE_PERCENT } as const;
    const after = withOrder(now, { ...buy, marginMode: 'cross', leverageBps: 100_000 });
    expect(count(now, past).lasts).toEqual({ is: 'day', days: 60 });
    expect(count(after, past, moneyOf(now)).lasts).toEqual({ is: 'day', days: 20 });
    expect(count(now, past)).toEqual(count(now, past));
  });

  it.each([
    ['long', '7', '400'],
    ['short', '-7', '900'],
    ['long in the second tier', '30', '500'],
    ['short in the second tier', '-30', '1500'],
  ])('closes a %s by force exactly at the price of the app’s margin tiers', (_, size, shared) => {
    const tiers = [
      { maintenanceRate: $('0.02'), maintenanceDeduction: 0n },
      { maintenanceRate: $('0.05'), maintenanceDeduction: $('60') },
    ];
    const step = $('0.01');
    const position = held({ size: $(size), tiers });
    const price = liquidationPriceOf({ tiers, size: $(size), cash: $(shared) - $(size) * 100n, step })!;
    const long = position.size > 0n;
    const touching = (to: bigint) => {
      const past = days(361);
      const at = (list: readonly bigint[]) => list.map((x, day) => (day % 40 === 0 ? to : x));
      return { A: long ? { ...past, low: at(past.low) } : { ...past, high: at(past.high) } };
    };
    const account = { shared: $(shared), held: [position] };
    const past = long ? step : -step;
    expect(count(account, touching(price - 2n * past)).lasts).toEqual({ is: 'day', days: 20 });
    expect(count(account, touching(price + 2n * past)).lasts).toEqual({ is: 'over', days: 90 });
  });

  it('moves all coins together, so a hedge survives what one side alone does not', () => {
    const dips = days(361, every(40, '60'));
    const short = held({ symbol: 'B', size: $('-10') });
    expect(count({ shared: $('200'), held: [held(), short] }, { A: dips, B: dips }).lasts).toEqual({ is: 'over', days: 90 });
    expect(count({ shared: $('200'), held: [held()] }, { A: dips }).lasts).toEqual({ is: 'day', days: 20 });
  });

  it('lets a stop on the way act first, and one behind the forced close not at all', () => {
    const dips = days(361, every(40, '60'));
    const stop = (price: string, size = '10') => [{ price: $(price), size: $(size) }];
    const shared = (stops: ReplayHeld['stops']) => count({ shared: $('200'), held: [held({ stops })] }, { A: dips }).lasts;
    const alone = (stops: ReplayHeld['stops']) => count({ shared: 0n, held: [held({ own: $('200'), stops })] }, { A: dips }).lasts;
    for (const lasts of [shared, alone]) {
      expect(lasts(stop('95'))).toEqual({ is: 'over', days: 90 });
      expect(lasts(stop('80'))).toEqual({ is: 'day', days: 20 });
      expect(lasts(stop('95', '1'))).toEqual({ is: 'day', days: 20 });
    }
  });

  it('ends a run at a tenth of the money, also when several smaller forced closes add up to it', () => {
    const past = { A: days(361, every(40, '60')), B: days(361, every(120, '60')) };
    const small = (symbol: string) => held({ symbol, size: $('1'), own: $('6') });
    expect(count({ shared: $('94'), held: [small('A')] }, past).lasts).toEqual({ is: 'over', days: 90 });
    expect(count({ shared: $('88'), held: [small('A'), small('B')] }, past).lasts).toEqual({ is: 'day', days: 60 });
  });

  it('names a coin with under 60 days and leaves it out, and has no number when that is over a tenth of the value', () => {
    const past = { A: days(361, every(120, '80')), NEW: days(59) };
    const young = (size: string) => ({ shared: $('200'), held: [held(), held({ symbol: 'NEW', size: $(size) })] });
    expect(count(young('1'), past)).toMatchObject({ lasts: { is: 'day' }, leftOut: ['NEW'] });
    expect(count(young('1.2'), past)).toEqual({ lasts: { is: 'too_few_days' }, leftOut: ['NEW'], starts: 0 });
    expect(count({ shared: $('200'), held: [held()] }, { A: days(60) }).lasts).toEqual({ is: 'over', days: 45 });
  });
});

describe('the account with one more order', () => {
  const order = { symbol: 'A', reduceOnly: false, mark: $('100'), tiers: FIVE_PERCENT, marginMode: 'cross', leverageBps: 50_000 } as const;
  const alone: ReplayAccount = { shared: $('900'), held: [held({ own: $('200'), stops: [{ price: $('90'), size: $('10') }] })] };

  it.each([
    ['adds to it', 'buy', '5', false, '15', '300', '800'],
    ['makes it smaller', 'sell', '4', false, '6', '120', '980'],
    ['turns it round', 'sell', '14', false, '-4', '80', '1020'],
    ['never turns it when the order may only reduce', 'sell', '14', true, null, null, '1100'],
  ] as const)('%s, and no money appears or goes', (_, side, amount, reduceOnly, size, own, shared) => {
    const after = withOrder(alone, { ...order, side, amount: $(amount), reduceOnly, marginMode: 'isolated' });
    expect(moneyOf(after)).toBe(moneyOf(alone));
    expect(after.shared).toBe($(shared));
    expect(after.held.map((h) => [h.size, h.own])).toEqual(size === null ? [] : [[$(size), $(own)]]);
    expect(after.held[0]?.stops ?? []).toHaveLength(size !== null && !size.startsWith('-') ? 1 : 0);
  });

  it('opens on the shared money without setting any apart', () => {
    const after = withOrder({ shared: $('900'), held: [] }, { ...order, side: 'sell', amount: $('3') });
    expect(after).toMatchObject({ shared: $('900'), held: [{ size: $('-3'), own: null, stops: [] }] });
  });
});
