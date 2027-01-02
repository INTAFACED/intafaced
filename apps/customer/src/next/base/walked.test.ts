import { expect, it } from 'vitest';
import { afterSays, alsoWaits, goesLines, seenLines, walkedOf, type WalkReads } from './walked.ts';
import type { Draft, Known, Order, Position } from '../plug.ts';
import type { Leaving } from '../plug/waits.ts';

const cash = (amount: string, plus = false): string => `${plus && !amount.startsWith('-') ? '+' : ''}${amount}`;
const known = <T>(value: T, at: number): Known<T> => ({ is: 'known', value, at });
const leaving = (at: number, is: 'go' | 'not yet' = 'go'): Known<Leaving> =>
  known(
    {
      words: '',
      stays: {},
      walk: { is, words: is === 'go' ? 'You can go' : 'Not yet', line: 'BTC has no stop loss.', fix: null },
    } as never,
    at,
  );
const reads = (over: Partial<WalkReads> = {}): WalkReads => ({
  leaving: leaving(20),
  positions: known([] as readonly Position[], 20),
  orders: known([] as readonly Order[], 20),
  dangers: known([], 20),
  account: undefined,
  spend: null,
  ...over,
});

// Catches: "You can go" from a reading of before the press, or while one of the three is silent.
it('says yes only from what was read after the press', () => {
  expect(walkedOf(reads(), 10, false, cash)).toMatchObject({ is: 'go', line: 'No trade is open.' });
  for (const over of [
    { leaving: leaving(5) },
    { positions: known([] as readonly Position[], 5) },
    { orders: known([] as readonly Order[], 10) },
    { orders: { is: 'loading' } as const },
    { leaving: undefined },
  ]) {
    expect(walkedOf(reads(over), 10, false, cash).is).toBe('reading');
    expect(walkedOf(reads(over), 10, true, cash).is).toBe('cant tell');
  }
  expect(walkedOf(reads({ positions: { is: 'old', value: [], at: 20 } }), 0, false, cash).is).toBe('cant tell');
  expect(walkedOf(reads({ leaving: leaving(20, 'not yet') }), 10, false, cash)).toMatchObject({
    is: 'not yet',
    line: 'BTC has no stop loss.',
  });
});

// Catches: "You can go" without a word on the money, as if there were nothing to spend, because it couldn't be read.
it('says what can be spent, or that it could not be read', () => {
  const line = (spend: WalkReads['spend']) => walkedOf(reads({ spend }), 10, false, cash).line;
  expect(line({ is: 'now', sum: '240' } as never)).toBe('No trade is open. You can spend 240.');
  expect(line({ is: 'reading' } as never)).toBe('No trade is open. Reading what you can spend.');
  expect(line({ is: 'unknown', why: '' } as never)).toBe('No trade is open. What you can spend can’t be read right now.');
  expect(line(null)).toBe('No trade is open.');
});

const asked = { do: 'leave', orders: ['a', 'b'], stops: [{ market: 'BTC-PERP', stop: '47500' }] } as Extract<Draft, { do: 'leave' }>;
const v = {
  guards: [{ market: 'BTC-PERP', side: 'long', stop: '47500', was: null, makes: '-250' }],
  cancels: ['a', 'b'].map((id) => ({ id, market: 'ETH-PERP', side: 'buy' as const, size: '1', price: '2800' })),
} as const;
it('takes each line out and puts it back, and never the last one', () => {
  const seen = seenLines();
  const all = goesLines(asked, asked, v, seen);
  expect(all.map(({ key, on }) => [key, on])).toEqual([
    ['BTC-PERP', true],
    ['a', true],
    ['b', true],
  ]);
  const without = all[1]!.to!;
  expect(without).toEqual({ ...asked, orders: ['b'] });
  // The line that was taken out keeps its words, although this review doesn't know it any more.
  const then = goesLines(asked, without, { ...v, cancels: v.cancels.slice(1) }, seen);
  expect(then.map(({ key, on }) => [key, on])).toEqual([
    ['BTC-PERP', true],
    ['a', false],
    ['b', true],
  ]);
  expect(then[1]!.to).toEqual(asked);
  const one = { ...asked, orders: ['b'], stops: [] };
  expect(goesLines(asked, one, { cancels: v.cancels.slice(1) }, seen).find(({ key }) => key === 'b')!.to).toBeNull();
  // An order that is gone by itself has no line any more.
  expect(goesLines(asked, asked, { ...v, cancels: v.cancels.slice(1) }, seenLines()).map(({ key }) => key)).toEqual(['BTC-PERP', 'b']);
});
it('promises the yes only for all of what the check looked at', () => {
  const ready = { orders: ['a', 'b'], stops: asked.stops, after: { is: 'go', line: '' } } as const;
  expect(afterSays(asked, asked, ready)).toMatchObject({ go: true });
  expect(afterSays(asked, { ...asked, orders: ['b'] }, ready)).toMatchObject({ go: false });
  expect(afterSays(asked, asked, { ...ready, orders: ['a', 'c'] })).toBeNull();
  expect(afterSays(asked, asked, null)).toBeNull();
});
it('offers to cancel what waits only beside a close of everything', () => {
  const orders = [
    { market: 'ETH-PERP', role: 'entry', closesOnly: false },
    { market: 'BTC-PERP', role: 'entry', closesOnly: false },
    { market: 'SOL-PERP', role: 'stop', closesOnly: true },
  ] as const;
  const open = [{ market: 'BTC-PERP' }];
  expect(alsoWaits({ do: 'close all' }, open, orders)).toBe(1);
  expect(alsoWaits({ do: 'close all', share: '0.5' }, open, orders)).toBeNull();
  expect(alsoWaits({ do: 'close all', only: ['BTC-PERP'] }, open, orders)).toBeNull();
  expect(alsoWaits({ do: 'close all' }, open, null)).toBeNull();
});
