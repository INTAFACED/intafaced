/** What all open trades come to at their ends, and which of them a "close everything" may ask for again. */
import { expect, it } from 'vitest';
import type { Draft, Outcome, Position } from '../../plug.ts';
import { allEnds, leftOpen } from './all-ends.tsx';

const exit = (ahead: string | undefined, covers?: string) => ({
  orderId: '1',
  trigger: '1',
  result: '9',
  open: null,
  ahead,
  ...(covers ? { covers } : {}),
});
const trade = (market: string, more: Partial<Position> = {}): Position =>
  ({ market, side: 'long', stop: null, target: null, guardsRead: 'known', ...more }) as Position;

// Catches: a sum that leaves a trade out without saying so, so that somebody believes the most they can lose is less than it is.
it('adds up what the stops and targets make from now, and says which trades stay open', () => {
  const both = [trade('BTC', { stop: exit('-100.01'), target: exit('250') }), trade('ETH', { stop: exit('-20.02') })];
  expect(allEnds(both)).toEqual([
    { sum: '-120.03', words: 'at every stop loss' },
    { sum: '250', words: 'at one take profit, one stays open' },
  ]);
  // The same label applies to shorts.
  expect(allEnds([trade('ETH', { side: 'short', stop: exit('-20.02') })])[0]).toEqual({
    sum: '-20.02',
    words: 'at every stop loss',
  });
  expect(allEnds([trade('ETH', { side: 'short' })])[0]).toEqual({ sum: null, words: 'No stop loss' });
  // A stop for half of it, or none, leaves that trade open.
  expect(allEnds([...both, trade('SOL', { stop: exit('-5', '0.5') }), trade('XRP')])[0]).toEqual({
    sum: '-120.03',
    words: 'at 2 stop losses, 2 stay open',
  });
  expect(allEnds([trade('SOL'), trade('XRP')])).toEqual([
    { sum: null, words: 'No stop loss' },
    { sum: null, words: 'No take profit' },
  ]);
  // What wasn't read is never a sum of the rest.
  expect(allEnds([...both, trade('SOL', { guardsRead: 'unknown' })])[0]).toEqual({ sum: null, words: 'Stop losses not known' });
  expect(allEnds([...both, trade('SOL', { stop: exit(undefined) })])[0]).toEqual({ sum: null, words: 'Stop losses not known' });
});

// Catches: stale ('old') guard reads treated as known in allEnds, showing "No stop loss" or a partial stop/target sum over unverified exits.
it('fails closed on both unknown and old guard reads for stops and targets', () => {
  const both = [trade('BTC', { stop: exit('-100.01'), target: exit('250') }), trade('ETH', { stop: exit('-20.02') })];
  for (const guardsRead of ['unknown', 'old'] as const) {
    expect(allEnds([...both, trade('SOL', { guardsRead })])).toEqual([
      { sum: null, words: 'Stop losses not known' },
      { sum: null, words: 'Take profits not known' },
    ]);
    expect(allEnds([trade('SOL', { guardsRead }), trade('XRP', { guardsRead })])).toEqual([
      { sum: null, words: 'Stop losses not known' },
      { sum: null, words: 'Take profits not known' },
    ]);
  }
});

// Catches: a second "close" for a trade whose first answer was lost and may be on its way, which would close it twice or open the other side.
it('offers again only what surely stayed open', () => {
  const open = ['BTC', 'ETH', 'SOL', 'XRP'].map((x) => trade(x)),
    out: Outcome = {
      result: 'accepted',
      filled: '1',
      price: null,
      orders: [],
      protected: true,
      parts: [
        { market: 'BTC', words: '', state: 'done' },
        { market: 'ETH', words: '', state: 'refused' },
        { market: 'SOL', words: '', state: 'unanswered' },
      ],
    };
  // BTC is closed and only still in the list, SOL has no answer, XRP was left out by the review.
  const all: Draft = { do: 'close all' },
    but: Draft = { do: 'close all', except: ['XRP'] };
  expect(leftOpen(all, out, open, [], true)).toEqual({ do: 'close all', only: ['ETH', 'XRP'] });
  expect(leftOpen(but, out, open, [], true)).toEqual({ do: 'close all', only: ['ETH'] });
  expect(leftOpen({ do: 'close all', only: ['BTC', 'SOL'] }, out, open, [], true)).toBeNull();
  // Its stop closed it in the meantime.
  expect(leftOpen(but, out, [trade('SOL')], [], true)).toBeNull();
  // The answer came: it never got there, or it did.
  expect(leftOpen(but, out, open, [{ market: 'SOL', reached: false }], false)).toEqual({ do: 'close all', only: ['ETH', 'SOL'] });
  expect(leftOpen(but, out, open, [{ market: 'SOL', reached: true }], false)).toEqual({ do: 'close all', only: ['ETH'] });
  // A later refusal in the same market cannot reopen a part that was done.
  expect(leftOpen(but, out, open, [{ market: 'BTC', reached: false }], true)).toEqual({ do: 'close all', only: ['ETH'] });
  // Not one answer: nothing until all of them are here.
  const lost: Outcome = { result: 'unanswered', words: '' };
  expect(leftOpen(all, lost, open, [], true)).toBeNull();
  expect(leftOpen(but, lost, open, [{ market: 'SOL', reached: true }], false)).toEqual({ do: 'close all', only: ['BTC', 'ETH'] });
  // Catches: retrying unclosed legs of a partial close-all dropping `share` and closing 100%, or reapplying `share` to a partially filled leg and over-closing.
  expect(leftOpen({ do: 'close all', only: ['BTC', 'ETH'], share: '0.5' }, out, open, [], true)).toEqual({
    do: 'close all',
    only: ['ETH'],
    share: '0.5',
  });
  const halfFilled: Outcome = {
    result: 'accepted',
    filled: '1',
    price: null,
    orders: [],
    protected: true,
    parts: [
      { market: 'BTC', words: 'BTC long 0.2 closed', state: 'done' },
      { market: 'ETH', words: 'ETH short: only 0.5 of 1 closed. The rest is still open.', state: 'refused', filled: '0.5' },
    ],
  };
  expect(leftOpen({ do: 'close all', only: ['BTC', 'ETH'], share: '0.5' }, halfFilled, open, [], true)).toBeNull();
  // A market refused with zero filled (even if its message contains "only") is still offered to retry.
  const zeroFilled: Outcome = {
    result: 'accepted',
    filled: '0.2',
    price: null,
    orders: [],
    protected: true,
    parts: [
      { market: 'BTC', words: 'BTC long 0.2 closed', state: 'done' },
      { market: 'ETH', words: 'ETH only lets you cancel orders right now.', state: 'refused' },
    ],
  };
  expect(leftOpen({ do: 'close all', only: ['BTC', 'ETH'], share: '0.5' }, zeroFilled, open, [], true)).toEqual({
    do: 'close all',
    only: ['ETH'],
    share: '0.5',
  });
  // Unanswered partial close-all with no later non-reach proof must not re-offer the same share (would over-close if the first half filled).
  const lostPartial: Outcome = { result: 'unanswered', words: 'The answer never arrived.' };
  expect(leftOpen({ do: 'close all', only: ['BTC', 'ETH'], share: '0.5' }, lostPartial, open, [], false)).toBeNull();
  expect(
    leftOpen({ do: 'close all', only: ['BTC', 'ETH'], share: '0.5' }, lostPartial, open, [{ market: 'ETH', reached: false }], false),
  ).toEqual({
    do: 'close all',
    only: ['ETH'],
    share: '0.5',
  });
});
