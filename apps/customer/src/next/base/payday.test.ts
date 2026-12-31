import { expect, it } from 'vitest';
import type { PastPay } from '../plug/payday.ts';
import { earned, enoughForMonth, replayPay, type Budget } from './payday.ts';

const at = (day: string) => Date.parse(day + 'T00:00:00Z');
const plan: Budget = { fee: '1', startingCash: '5', rent: '100', day: 31, amount: '50', rule: 'percent' };
const trade = (day: string, result: string) => ({ market: 'BTC', openedAt: at(day) - 100, closedAt: at(day), result });
const past: PastPay = {
  from: at('2026-01-02'),
  trades: [trade('2026-01-03', '200'), trade('2026-01-10', '-150'), trade('2026-01-17', '150'), trade('2026-01-24', '20')],
  open: [],
  withdrawals: [],
  fills: [],
};
it('pays only the new high after losses and charges rent on the last day of February', () => {
  const r = replayPay(past, at('2026-03-01'), plan);
  expect(r.periods.slice(0, 4).map((p) => p.pay)).toEqual(['100', '0', '0', '10']);
  expect(r.worst?.closed).toEqual([past.trades[1]]);
  expect(r.missed).toEqual({ at: at('2026-01-31'), without: '-95', withPay: '15' });
  expect(r.after).toEqual({ at: at('2026-02-28'), without: '-195', withPay: '-85' });
});
it('leaves room for the fee and rounds down to the actual withdrawal step', () => {
  expect(earned('10000000000000000.1234569', '10000000000000000', { fee: '1', rule: 'dollars', amount: '8' })).toBe('0');
  expect(earned('10000000000000001.1234569', '10000000000000000', { fee: '1', rule: 'dollars', amount: '8' })).toBe('0.123456');
  expect(earned('40', '0', { fee: '1', rule: 'dollars', amount: '8' })).toBe('8');
});
it('shows which withdrawal overlapped an open trade and holds that Friday only', () => {
  const r = replayPay(
    {
      ...past,
      trades: [past.trades[0]!, { ...trade('2026-01-12', '0'), openedAt: at('2026-01-07') }],
      withdrawals: [{ at: at('2026-01-08'), asset: 'USDC', amount: '23' }],
    },
    at('2026-01-19'),
    plan,
  );
  expect(r.withdrawals[0]?.markets).toEqual(['BTC']);
  expect(r.periods.map((p) => p.pay)).toEqual(['0', '100', '0']);
  expect(r.paid).toBe('100');
});
it('excludes incomplete history, today and a close exactly at payday from that payday', () => {
  const r = replayPay(
    {
      ...past,
      from: at('2026-01-03') + 1,
      trades: [
        past.trades[0]!,
        trade('2026-01-09', '8'),
        { ...trade('2026-01-16', '50'), openedAt: at('2026-01-16') + 1, closedAt: at('2026-01-16') + 2 },
      ],
    },
    at('2026-01-16'),
    plan,
  );
  expect(r.periods.map((p) => p.pay)).toEqual(['0', '4']);
  expect(r.start).toBe(at('2026-01-04'));
});

it('compares one bill at the end of a short history without inventing a due date or a payday', () => {
  const short = { ...past, from: at('2026-12-04'), trades: [trade('2026-12-05', '-16265.268191'), trade('2026-12-13', '-15287.731809')] };
  const rent = { ...plan, day: 1, rent: '800', startingCash: '0' };
  const now = at('2026-12-31');
  expect(replayPay(short, now, rent)).toMatchObject({
    days: 27,
    net: '-31553',
    paydays: 0,
    charges: [],
    ifDueNow: { without: '-800', withPay: '-800' },
  });
  expect(replayPay(short, now, { ...rent, startingCash: '800' }).ifDueNow?.withPay).toBe('0');
  expect(replayPay(short, now, { ...rent, day: 20 }).ifDueNow).toBeNull();
  const gain = { ...short, trades: [trade('2026-12-05', '1600'), trade('2026-12-30', '200')] };
  expect(replayPay(gain, now, rent)).toMatchObject({ paydays: 1, net: '1800', ifDueNow: { withPay: '0', without: '-800' } });
});

it('gives a lower bound for a month, rounding up and leaving room for the fee', () => {
  const bill = { ...plan, rent: '800', amount: '25' };
  expect(enoughForMonth(bill)).toBe('3200');
  expect(enoughForMonth({ ...bill, amount: '100' })).toBe('801');
  expect(enoughForMonth({ ...bill, amount: '30' })).toBe('2666.67');
  expect(enoughForMonth({ ...bill, rule: 'dollars' })).toBeNull();
});
