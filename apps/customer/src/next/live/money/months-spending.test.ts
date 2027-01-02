import { BANK_PARTNER_PAST } from '@intafaced/contracts/bank-partner-past-procedures';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dec, str, sumOf, ZERO } from '../../../data/decimal';
import type { Holding } from '../../plug';
import type { Statement } from '../../plug/money';
import type { Moved } from './moved';
import { createStrange, withoutThat, withSpendingOf, WITHOUT_SPENDING } from './months-spending';

const partial = <T extends object>(one: Partial<T>): T => one as T;
const [DEC, JAN, FEB] = [Date.UTC(2026, 11, 1), Date.UTC(2027, 0, 1), Date.UTC(2027, 1, 1)];
const day = (n: number) => JAN + n * 86_400_000;
const month = (over: Partial<Statement>): Statement => ({
  id: '2027-01',
  name: 'January 2027',
  from: JAN,
  to: day(3),
  running: true,
  start: '0',
  in: '0',
  out: '0',
  trading: '0',
  coins: '0',
  funding: '0',
  fees: '0',
  end: '0',
  ...over,
});
const own = (at: number, spending: string, other: string, fee: [string, 'trading' | 'spending'] | null = null) =>
  partial<Moved>({
    kind: 'own',
    at,
    legs: [
      { where: 'spending', asset: 'USDC', amount: dec(spending)! },
      { where: 'trading', asset: 'USDC', amount: dec(other)! },
    ],
    fee: fee && { where: fee[1], asset: 'USDC', amount: dec(fee[0])! },
  });
const inside = (assetId: string, ...of: [number, string, string][]) =>
  BANK_PARTNER_PAST.output.parse({
    held: true,
    moments: of.map(([at, came, left]) => ({ at: new Date(at).toISOString(), assets: [{ assetId, came, left }] })),
  });
const said = (...of: [number, string, string][]) => inside('USDC', ...of);
const lies = (amount: string, asset = 'USDC') => [partial<Holding>({ where: 'spending', asset, amount, value: amount })];
const LINES = ['start', 'in', 'out', 'apart', 'trading', 'coins', 'funding', 'fees', 'rounding', 'corrected'] as const;
const whole = (...of: Parameters<typeof withSpendingOf>) => {
  const all = withSpendingOf(...of);
  for (const one of all) expect(str(sumOf(LINES.map((line) => dec(one[line]) ?? ZERO)))).toBe(one.end);
  return all;
};
const payday = month({ start: '11115.18', out: '-950', fees: '-1', end: '10164.18', note: WITHOUT_SPENDING });

describe('Spending in a month', () => {
  // Catches: "Went out −$950.00" and "You have now $10,164.18" for somebody who moved $950 into their own Spending and has $10,315.18 on the same page.
  it('says only what was really paid went out, and ends with everything they have', () => {
    const [now] = whole({
      months: [payday],
      said: said([JAN, '0', '0'], [FEB, '950', '799']),
      at: [FEB, JAN],
      moved: [own(day(1), '950', '-951', ['1', 'trading'])],
      holdings: lies('151'),
    });
    expect(now).toEqual({ ...payday, out: '-799', end: '10315.18', note: undefined });
    expect(now).not.toHaveProperty('note');
  });

  // Catches: money on its way into Spending told as gone until the bank has seen it.
  it('loses nothing while the money is on its way', () => {
    const [now] = whole({
      months: [payday],
      said: said([JAN, '0', '0'], [FEB, '0', '0']),
      at: [FEB, JAN],
      moved: [own(day(1), '950', '-951', ['1', 'trading'])],
      holdings: lies('950'),
    });
    expect(now).toMatchObject({ in: '0', out: '0', fees: '-1', end: '11114.18' });
  });

  it('counts what somebody else paid in and what came back out into the own wallet, with its fee', () => {
    const [now] = whole({
      months: [month({ start: '100', in: '49', end: '149' })],
      said: said([JAN, '20', '0'], [FEB, '3020', '80']),
      at: [FEB, JAN],
      moved: [own(day(1), '-50', '49', ['1', 'spending']), own(day(-1), '20', '-20')],
      holdings: lies('2940'),
    });
    expect(now).toMatchObject({ start: '120', in: '3000', out: '-30', fees: '-1', end: '3089' });
  });

  // Catches: "Went out −$100.00" for what somebody moved from Spending to their other wallet, which is still theirs (#23213).
  it('tells what went to another wallet of theirs beside what went out, with its fee', () => {
    const crossed = partial<Moved>({
      kind: 'out',
      crosses: 'spending:1',
      at: day(1),
      legs: [{ where: 'spending', asset: 'USDC', amount: dec('-100')! }],
      fee: { where: 'spending', asset: 'USDC', amount: dec('1')! },
    });
    const all = { months: [month({ start: '500', end: '500' })], at: [FEB, JAN], moved: [crossed] };
    const [now] = whole({ ...all, said: said([JAN, '300', '0'], [FEB, '300', '100']), holdings: lies('200') });
    expect(now).toMatchObject({ start: '800', in: '0', out: '0', apart: '-99', fees: '-1', end: '700' });
    expect(now).not.toHaveProperty('rounding');
    // beside a transfer that the month had already, and $30 that really was paid
    const [both] = whole({
      ...all,
      months: [month({ start: '500', apart: '-20', end: '480' })],
      said: said([JAN, '300', '0'], [FEB, '300', '130']),
      holdings: lies('170'),
    });
    expect(both).toMatchObject({ in: '0', out: '-30', apart: '-119', fees: '-1', end: '650' });
  });

  // Catches: a month that is over ending on what lies in Spending today, or the next one beginning with something else.
  it('ends one month with what the next one begins with', () => {
    const over = month({
      id: '2026-12',
      from: DEC,
      to: JAN,
      running: false,
      start: '500',
      out: '-100',
      end: '400',
      note: `Early. ${WITHOUT_SPENDING}`,
    });
    const [now, then] = whole({
      months: [month({ start: '400', end: '400' }), over],
      said: said([DEC, '0', '0'], [JAN, '100', '30'], [FEB, '100', '45.5']),
      at: [FEB, JAN, DEC],
      moved: [own(DEC + 5, '100', '-100')],
      holdings: lies('54.5'),
    });
    expect(then).toMatchObject({ start: '500', in: '0', out: '-30', end: '470', note: 'Early.' });
    expect(now).toMatchObject({ start: '470', in: '0', out: '-15.5', end: '454.5' });
  });

  // Catches: "Spending isn’t included" beside figures that do include it, in a month that was kept with the words of an earlier version.
  it.each([
    'Spending isn’t in here. What you moved there is still yours, though it counts as gone out on this page.',
    'Spending isn’t in here: what you move there counts as gone out.',
  ])('takes the note off in the words it was kept with: %s', (words) => {
    expect(withoutThat(`Early. ${words}`)).toBe('Early.');
    expect(withoutThat(words)).toBeUndefined();
  });

  // Catches: "Went out +$951.00" in a month that was kept before the move into Spending stood in any list.
  it('leaves the months as they are kept where one of them never knew of a move', () => {
    const kept = month({ id: '2026-12', from: DEC, to: JAN, running: false, start: '500', end: '500' });
    const all = { months: [kept], said: said([DEC, '0', '0'], [JAN, '100', '0']), at: [JAN, DEC], holdings: lies('100') };
    expect(withSpendingOf({ ...all, moved: [own(DEC + 5, '100', '-100')] })).toBe(all.months);
  });

  it('leaves the months as they are kept where the past of Spending isn’t known in dollars', () => {
    const all = { months: [payday], at: [FEB, JAN], moved: [], holdings: lies('5') };
    expect(withSpendingOf({ ...all, said: inside('EUR', [JAN, '0', '0'], [FEB, '5', '0']) })).toBe(all.months);
    expect(withSpendingOf({ ...all, said: said([JAN, '0', '0']) })).toBe(all.months);
    expect(withSpendingOf({ ...all, said: said([JAN, '0', '0'], [FEB, '5', '0']), holdings: lies('5', 'EUR') })).toBe(all.months);
  });
});

describe('a sum in Spending that nothing explains yet', () => {
  afterEach(() => void vi.useRealTimers());
  const begins = () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const ask = vi.fn();
    const now = createStrange(ask);
    /** `read`: when the bank and the other lists were read, in seconds from the beginning. */
    const look = (came: string, gone: string, [bank, lists]: readonly [number, number], more: { waits?: boolean; whose?: string } = {}) => {
      const value = [month({ in: came, out: `-${gone}` })];
      const [bankAt, listsAt] = [1_000_000 + bank * 1_000, 1_000_000 + lists * 1_000];
      const stands = now({ whose: 'ann 2027-01', waits: false, ...more, value, came: dec(came)!, gone: dec(gone)!, bankAt, listsAt });
      return stands ? `still ${stands[0]!.in} ${stands[0]!.out}` : 'right';
    };
    const at = (seconds: number) => void vi.setSystemTime(1_000_000 + seconds * 1_000);
    return { ask, look, at };
  };

  // Catches: money from the person's own trading account told as "Came in", because the exchange's list was given out again from before.
  it('believes what came in only once the other places were read too, and what went out once the bank was', () => {
    const { ask, look, at } = begins();
    expect(look('1000', '0', [0, 0])).toBe('right');
    at(1);
    expect(look('1000', '5', [1, 0])).toBe('still 1000 -0');
    expect(ask).toHaveBeenCalledTimes(1);
    at(2);
    expect(look('1000', '5', [2, 0])).toBe('right');
    expect(look('1600', '5', [2, 0])).toBe('still 1000 -5');
    at(10);
    expect(look('1600', '5', [10, 10])).toBe('still 1000 -5');
    at(18);
    expect(look('1600', '5', [17, 17])).toBe('right');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  // Catches: a month that stands still for good because one list doesn't answer, and the month of one person shown to the next.
  it('waits a minute at most, and never with what another person had', () => {
    const { look, at } = begins();
    look('1000', '0', [0, 0]);
    at(1);
    expect(look('1000', '5', [1, 0])).toBe('still 1000 -0');
    expect(look('70', '7', [1, 0], { whose: 'ben 2027-01' })).toBe('right');
    expect(look('70', '9', [1, 0], { whose: 'ben 2027-01' })).toBe('still 70 -7');
    at(62);
    expect(look('70', '9', [1, 0], { whose: 'ben 2027-01' })).toBe('right');
  });
});
