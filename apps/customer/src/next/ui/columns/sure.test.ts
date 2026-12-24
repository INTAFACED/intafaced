/** The words over a stop and a target, before the press and after it, and what Home says of an order whose page went away. */
import { expect, it } from 'vitest';
import type { Live, Plug } from '../../plug.ts';
import { costOf } from './kit.tsx';
import { hear } from './left.ts';
import { guarded } from './sure.tsx';
import { needs } from './trail.ts';

// Catches: "Hold to set the target" and "Your target stands" for a target that was taken away.
it('never says of a stop or a target that was taken away that it stands', () => {
  const says = (stop: string, target: string) => Object.values(guarded({ do: 'protect', market: 'SOL-PERP', stop, target }));
  expect(says('keep', 'none')).toEqual(['Take the target away', 'The target is gone']);
  expect(says('none', 'keep')).toEqual(['Take the stop away', 'The stop is gone']);
  expect(says('none', 'none')).toEqual(['Take the stop and the target away', 'The stop and the target are gone']);
  expect(says('keep', '70')).toEqual(['Set the target', 'Your target stands']);
  expect(says('entry', 'keep')).toEqual(['Set the stop', 'Your stop stands']);
  expect(says('50', '70')).toEqual(['Set the stop and the target', 'Your stop and the target stand']);
  expect(says('50', 'none')).toEqual(['Change the stop and the target', 'Your stop and the target are changed']);
});

// Catches: a close that never left, or whose answer was lost, and a Home that says nothing needs you.
it('says on Home what became of an order, until somebody read it', () => {
  const is = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
  const one = { market: 'SOL-PERP', at: Date.now(), reached: false, words: 'Your close of SOL was not sent.' };
  const plug = {
    markets: is([]),
    dangers: is([]),
    positions: is([]),
    holds: is([{ market: 'BTC-PERP', since: 1, words: 'It has no answer yet.' }]),
    became: is([one, { ...one, at: Date.now() - 2 * 86_400_000 }]),
  } as Partial<Plug> as Plug;
  const says = () => needs(plug).map((x) => [x.words, x.page]);
  expect(needs(plug).map(costOf)).toEqual(['We are asking the exchange', 'See what became of it']);
  const waits = ['BTC: no answer yet', { k: 'lost', market: 'BTC-PERP', since: 1, words: 'It has no answer yet.' }];
  expect(says()).toEqual([waits, ['SOL: it didn’t go through', { k: 'lost', market: 'SOL-PERP', since: one.at, words: '' }]]);
  hear([one]);
  expect(says()).toEqual([waits]);
});
