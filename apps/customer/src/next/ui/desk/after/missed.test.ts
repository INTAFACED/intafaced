import { expect, it } from 'vitest';
import { missed, type Seen } from './missed';

const NONE: Seen = {
  from: 0,
  to: 3_600_000,
  trades: [],
  past: [],
  events: [],
  fills: [],
  orders: [],
  positions: [],
  away: null,
  funding: null,
};

// Catches: "nothing happened" over a night whose trades and fills nobody could read.
it('says what couldn’t be read, above everything but a forced close', () => {
  expect(missed(NONE)).toEqual([]);
  expect(missed({ ...NONE, unread: ['trades', 'fills'] }).map((x) => x.words)).toEqual([
    'Your trades and fills can’t be read right now, so this isn’t all',
  ]);
});
