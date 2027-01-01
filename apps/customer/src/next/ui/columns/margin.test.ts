import { expect, test } from 'vitest';
import { undoAfter, type Did } from '../../base/command/did.ts';
import type { Draft, Market, Outcome, Plug, Position } from '../../plug.ts';
import { marginDone } from './margin.ts';

// Catches: a receipt that says what was reviewed where less came out, and an "undo" that puts back more than came out (#20725). TEST figures.
test('of the most of a margin the receipt and the undo say what really came out', () => {
  const draft: Draft = { do: 'margin', market: 'ETH-PERP', change: 'take', amount: '49.54', most: true },
    out: Outcome = { result: 'accepted', filled: '0', price: null, orders: [], protected: true, took: '49.49' },
    back = (amount: string): NonNullable<Did['undo']> => ({
      words: 'the margin you took out of ETH',
      do: { to: 'review', draft: { do: 'margin', market: 'ETH-PERP', change: 'add', amount } },
    }),
    done = (of: Draft, by: Outcome) => marginDone(of, { base: 'ETH' } as Market, { side: 'long', margin: '100' } as Position, by)!.words,
    undo = (of: Draft, by: Outcome) => undoAfter({} as Plug, of, by, back('49.54')).undo;
  expect(done(draft, out)).toBe('$49.49 came out of your ETH long.');
  expect(undo(draft, out)).toEqual(back('49.49'));
  const { took: _, ...exact } = out;
  const typed: Draft = { do: 'margin', market: 'ETH-PERP', change: 'take', amount: '49.54' };
  expect([done(typed, exact), undo(typed, exact)]).toEqual(['$49.54 came out of your ETH long.', back('49.54')]);
});
