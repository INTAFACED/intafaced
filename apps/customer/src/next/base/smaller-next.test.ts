import { describe, expect, it } from 'vitest';
import type { OrderRecord } from '../plug.ts';
import type { End, Move } from '../plug/money.ts';
import { smallerNext } from './smaller-next.ts';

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
const told = (orders: OrderRecord[], moves: Move[], equity: string) => smallerNext(orders, moves, equity, 'USDC');

describe('the next order after money left trading', () => {
  // Catches: a suggestion above the share that stayed, or one worked out on money that never left. It is an amount somebody sends with one press.
  it('is the usual size less the share that left, in whole dollars, and never rounded up', () => {
    expect(told(habit, [out(10, '500')], '500')).toEqual({ usual: '1000', less: '500', next: '500' });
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

  // Catches: somebody held to a smaller size after their money came back or after three orders, or a smaller order taken for their usual one.
  it('ends after three orders or when the money is back, and counts only what really came back', () => {
    const since = [order(13, '1'), order(12, '1'), order(11, '1')];
    expect(told([...since.slice(1), ...habit], [out(10, '500')], '500')).toEqual({ usual: '1000', less: '500', next: '500' });
    expect(told([...since, ...habit], [out(10, '500')], '500')).toBeNull();
    expect(told(habit, [out(10, '500'), back(11, '250')], '750')).toEqual({ usual: '1000', less: '250', next: '750' });
    expect(told(habit, [out(10, '500'), back(11, '500')], '1000')).toBeNull();
    expect(told(habit, [out(10, '500'), back(11, '500', { state: 'moving' })], '500')?.next).toBe('500');
    expect(told(habit, [out(10, '500'), back(11, '500', { elsewhere: true })], '500')?.next).toBe('500');
  });

  // Catches: money that came back for one withdrawal taken off the next one as well, so its suggestion ends an order too early.
  it('counts money that came back once, for what left shortly before it', () => {
    const twice = [out(10, '5000'), back(12, '4999'), out(13, '3000')];
    const orders = [order(11, '800'), ...habit];
    expect(told(orders, twice, '7000')).toEqual({ usual: '1000', less: '3001', next: '699' });
    expect(told([order(15, '1'), order(14, '1'), ...orders], twice, '7000')).toEqual({ usual: '900', less: '3000', next: '630' });
    expect(told([order(16, '1'), order(15, '1'), order(14, '1'), ...orders], twice, '7000')).toBeNull();
    // three orders after a withdrawal, what comes in is new money: more is in trading than when they were placed
    const late = [order(13, '1'), order(12, '1'), order(11, '1'), ...habit];
    expect(told(late, [out(10, '500'), back(14, '500'), out(15, '300')], '700')).toBeNull();
    expect(told(late, [out(10, '500'), back(14, '100'), out(15, '300')], '300')?.less).toBe('200');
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
