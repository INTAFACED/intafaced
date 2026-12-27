import { describe, expect, it } from 'vitest';
import type { Draft, OrderRecord, Plug, UsualKept } from '../plug.ts';
import type { End, Move } from '../plug/money.ts';
import { still } from './known.ts';
import { keptAfter, largerSent, smallerNext } from './smaller-next.ts';
import { sentBeside } from './use-smaller-next.ts';

const order = (from: number, worth: string, did: OrderRecord['did'] = 'opened') => ({ from, did, size: worth, price: '1' }) as OrderRecord;
const move = (startedAt: number, amount: string, from: End['where'], to: End['where'], over: Partial<Move> = {}) =>
  ({
    startedAt,
    endedAt: startedAt,
    amount,
    arrives: amount,
    asset: 'USDC',
    state: 'arrived',
    from: { where: from },
    to: { where: to },
    ...over,
  }) as Move;
const out = (at: number, amount: string, over?: Partial<Move>) => move(at, amount, 'trading', 'wallet', over);
const back = (at: number, amount: string, over?: Partial<Move>) => move(at, amount, 'wallet', 'trading', over);
const habit = [order(5, '1000'), order(4, '900'), order(3, '5000')];
const told = (orders: OrderRecord[], moves: Move[], equity: string, was: UsualKept | null = null) =>
  smallerNext(keptAfter(was, orders, moves, 'USDC'), moves, equity, 'USDC');

describe('the next order after money left trading', () => {
  // Catches: a suggestion above the share that stayed, or one worked out on money that never left. It is an amount somebody sends with one press.
  it('is the usual size less the share that left, in whole dollars, and never rounded up', () => {
    expect(told(habit, [out(10, '500')], '500')).toEqual({ usual: '1000', less: '500', whole: true, next: '500' });
    expect(told(habit, [out(10, '500')], '499.99')?.next).toBe('499');
    expect(told(habit, [out(10, '33.33')], '1066.67')?.next).toBe('969');
    // the lower of two middle ones, of the last ten
    const many = Array.from({ length: 12 }, (_, i) => order(9 - i / 100, i < 10 ? String(100 * (i + 1)) : '1'));
    expect(told(many, [out(10, '100')], '100')?.usual).toBe('500');
    // what closes, and a coin, says nothing about it
    expect(told([order(9, '7', 'closed'), order(8, '7', 'bought'), ...habit], [out(10, '500')], '500')?.usual).toBe('1000');
    for (const state of ['came back', 'stopped', 'needs you'] as const) expect(told(habit, [out(10, '500', { state })], '1000')).toBeNull();
    for (const state of ['moving', 'asking'] as const) expect(told(habit, [out(10, '500', { state })], '500')?.next).toBe('500');
    expect(told(habit, [out(10, '500', { asset: 'HYPE' })], '1000')).toBeNull();
  });

  // Catches: the suggestion gone while the money is still away, or a size that was already made smaller taken for the usual one and made smaller again.
  it('lasts for as long as the money is away, also when the exchange no longer lists the orders before it', () => {
    const kept = keptAfter(null, habit, [out(10, '500')], 'USDC');
    const smaller = Array.from({ length: 12 }, (_, i) => order(30 - i, '500'));
    for (const orders of [[...smaller, ...habit], smaller, []]) {
      expect(told(orders, [out(10, '500')], '500', kept)).toEqual({ usual: '1000', less: '500', whole: true, next: '500' });
      expect(told(orders, [out(10, '500'), out(31, '250')], '250', kept)).toEqual({ usual: '1000', less: '750', whole: true, next: '250' });
      expect(told(orders, [out(10, '500'), back(31, '250')], '750', kept)?.next).toBe('750');
    }
    expect(keptAfter(kept, smaller, [out(10, '500')], 'USDC')).toBe(kept);
    // nothing was kept and the week doesn't show it: nobody guesses
    expect(told(smaller, [out(10, '500')], '500')).toBeNull();
    expect(told(habit, [out(10, '500')], '500', { asset: 'USDC', since: 1, usual: 'NaN', larger: 0 })?.usual).toBe('1000');
  });

  // Catches: somebody held to a smaller size after their money came back, or money that came back for one withdrawal taken off the next one as well.
  it('ends when the money is back, less the fees, and three orders later their size is their own again', () => {
    const [left, home] = [out(10, '500'), back(20, '499')];
    const kept = keptAfter(null, habit, [left], 'USDC');
    expect(told(habit, [left, home], '999', kept)).toBeNull();
    // out again at once: the size from before all of it still counts, and only what is away now
    const again = [left, home, out(23, '300')];
    expect(told([order(22, '700'), ...habit], again, '700', kept)).toEqual({ usual: '1000', less: '301', whole: false, next: '699' });
    const since = [order(22, '700'), order(21.5, '700'), order(21, '700'), ...habit];
    expect(keptAfter(kept, since, [left, home], 'USDC')).toBeNull();
    expect(told(since, again, '700', kept)).toEqual({ usual: '700', less: '300', whole: true, next: '490' });
    expect(told(habit, [left, back(20, '500', { state: 'moving' })], '500', kept)?.next).toBe('500');
    expect(told(habit, [left, back(20, '500', { elsewhere: true })], '500', kept)?.next).toBe('500');
    // new money that came in just before is no part of the habit
    expect(told(habit, [back(9, '500'), out(10, '300')], '1200')).toBeNull();
    // it never left after all
    expect(told([order(13, '1'), order(12, '1'), order(11, '1'), ...habit], [], '1000', kept)).toBeNull();
  });

  // Catches: somebody asked again and again after they have said three times that they want more.
  it('ends once a larger size went out three times, until money leaves again', () => {
    const moves = [out(10, '500')];
    let kept = keptAfter(null, habit, moves, 'USDC')!;
    for (const at of [11, 12]) kept = largerSent(kept, at);
    expect(told(habit, moves, '500', kept)?.next).toBe('500');
    kept = largerSent(kept, 13);
    expect(told(habit, moves, '500', kept)).toBeNull();
    expect(keptAfter(kept, habit, moves, 'USDC')).toBe(kept);
    expect(told(habit, [...moves, out(14, '250')], '250', kept)).toEqual({ usual: '1000', less: '250', whole: true, next: '500' });
  });

  // Catches: an order at the smaller size, or a trade that closes, taken for a no to it.
  it('counts only an order that opens for more than the smaller size', () => {
    let kept: UsualKept | null = { asset: 'USDC', since: 1, usual: '1000', larger: 0 };
    const usualSize = () => ({
      ...still<UsualKept | null>({ is: 'known', value: kept, at: 1 }),
      set: (to: UsualKept | null) => void (kept = to),
    });
    const sent = (draft: object, worth: string | null = null) => {
      sentBeside({ usualSize: usualSize() } as Partial<Plug> as Plug, '500', draft as Draft, worth);
      return kept?.larger;
    };
    const quote = (amount: string) => ({ do: 'open', size: { in: 'quote', amount } });
    expect(sent(quote('500'), '501')).toBe(0);
    expect(sent({ do: 'close' }, '900')).toBe(0);
    expect(sent({ do: 'open', size: { in: 'free', amount: '0.1' } }, '499.9')).toBe(0);
    expect(sent(quote('501'))).toBe(1);
    expect(sent({ do: 'open', size: { in: 'free', amount: '1' } }, '900')).toBe(2);
    expect(sent(quote('700'))).toBe(0);
    expect(kept.usual).toBeNull();
    expect(sent(quote('700'))).toBe(0);
  });

  it('says nothing with too few orders to call one usual, with next to nothing gone, or with nothing left', () => {
    expect(told(habit.slice(1), [out(10, '500')], '500')).toBeNull();
    expect(told(habit, [out(2, '500')], '500')).toBeNull();
    expect(told(habit, [out(10, '9.99')], '990.01')).toBeNull();
    expect(told(habit, [out(10, '10')], '990')?.next).toBe('990');
    expect(told(habit, [out(10, '500')], '0')).toBeNull();
    expect(told(habit, [], '1000')).toBeNull();
  });
});
