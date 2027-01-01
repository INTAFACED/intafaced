import { beforeEach, expect, it, vi } from 'vitest';
import type { Draft, OverTime, Reviewed } from '../../plug';
import { reviewLine } from '../../base/exits';
import { exchange } from './exchange.testkit';
import { afterClosing, besideStop, type Pieces } from './still-trades';

beforeEach(() => {
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
  return () => vi.unstubAllGlobals();
});
const BTC = 'BTC-PERP';
const open: Draft = {
  do: 'open',
  market: BTC,
  side: 'long',
  size: { in: 'base', amount: '0.4' },
  kind: 'market',
  stop: 'none',
  target: 'none',
};
const close = (share = '1'): Draft => ({ do: 'close', market: BTC, share, kind: 'market' });
const stop: Draft = { do: 'protect', market: BTC, stop: '48000', target: 'none' };
const all: Draft = { do: 'close all' };
const buys: OverTime = { id: '7', market: BTC, side: 'buy', size: '0.5', filled: '0.1825', closesOnly: false, ends: null, startsAt: null };

/** A long of 0.4 BTC, and the exchange works these off beside it. TEST figures. */
async function beside(pieces: Pieces) {
  const x = exchange();
  const tab = x.tab({ overTime: { shown: () => pieces, now: async () => pieces } });
  const said = async (draft: Draft): Promise<Reviewed> => {
    const now = await tab.review(draft);
    if ('refused' in now) throw new Error(now.words);
    return now;
  };
  await tab.send(await said(open));
  const about = async (draft: Draft) => {
    const now = await said(draft);
    const { preview, words } = now;
    const told = preview.problems.map((one) => one.words).join(' ');
    // What stands beside the figures is read in the full words too.
    for (const one of preview.problems) {
      expect(words).toContain(one.words);
      expect(reviewLine(now), 'said once on a screen that shows the warning too').not.toContain(one.words);
    }
    return told;
  };
  return { x, tab, said, about };
}

// Catches: a close that reads as the end of it while the exchange goes on buying, and another size than what is left.
it('says what still trades after a close, with what is left of it', async () => {
  const { about } = await beside([buys, { ...buys, id: '8', market: 'ETH-PERP', side: 'sell', size: '3', filled: '1' }]);
  expect(await about(close())).toBe('A TWAP still buys up to 0.3175 BTC, and can open a new long after this close.');
  expect(await about(close('0.5'))).toBe('A TWAP still buys up to 0.3175 BTC, and can add to your long.');
  const everything = await about(all);
  expect(everything).toContain('up to 0.3175 BTC, and can open a new long');
  expect(everything, 'a market where nothing is open yet').toContain('sells up to 2 ETH, and can open a new short');
});

// Catches: a TWAP nobody knows the progress of, left out of the warning or said with less than it can still trade.
it('counts all of it where nobody knows what has traded', async () => {
  const { about } = await beside([{ ...buys, filled: null }]);
  expect(await about(close())).toBe('A TWAP still buys up to 0.5 BTC, and can open a new long after this close.');
});

// Catches: a stop that is read as enough for a trade that is still growing, or a warning where nothing can be left without one.
it('says that a stop is for what is open now while more is bought', async () => {
  const grows = await beside([buys]);
  expect(await grows.about(stop)).toBe(
    'A TWAP still buys up to 0.3175 BTC, and can add to your long. This stop loss is for the 0.4 BTC open now.',
  );
  const less = await beside([{ ...buys, side: 'sell' }]);
  expect(await less.about(stop)).toBe('');
  expect(await less.about(close('0.5'))).toContain('can turn your long into a short');
});

it('says where they couldn’t be read, and nothing where there are none', async () => {
  const unread = await beside(null);
  for (const draft of [close(), stop, all])
    expect(await unread.about(draft)).toContain('TWAP orders couldn’t be read. One may still trade');
  const none = await beside([]);
  for (const draft of [close(), stop, all]) expect(await none.about(draft)).toBe('');
});

// Catches: a close or a stop that no longer goes out because something else still trades, or because that couldn't be read.
it('never stands in the way of a close or a stop', async () => {
  for (const pieces of [[buys], null]) {
    const { x, tab, said } = await beside(pieces);
    expect(await tab.send(await said(stop))).toMatchObject({ result: 'accepted' });
    expect(await tab.send(await said(close()))).toMatchObject({ result: 'accepted', filled: '0.4' });
    expect(x.took.at(-1)).toMatchObject({ market: BTC, side: 'sell', to: '0' });
  }
});

// Catches: each sell fits, yet together they can leave a short with no stop, even after only part of the long is closed.
it('compares all that can sell with what will still be open', async () => {
  const sell = { ...buys, side: 'sell', filled: '0.2' } as const;
  const pair = await beside([sell, { ...sell, id: '8' }]);
  expect(await pair.about(stop)).toContain(
    '2 TWAPs can sell up to 0.6 BTC together and can turn your long into a short. That one has no stop.',
  );
  expect(await pair.about(close())).toContain('sell up to 0.6 BTC together and can open a new short');
  const half = await beside([sell, { ...sell, id: '8' }].map((one) => ({ ...one, filled: '0.35' })));
  expect(await half.about(stop)).toBe('');
  expect(await half.about(close('0.5'))).toContain('sell up to 0.3 BTC together and can turn your long into a short');
});

// Catches: a reduce-only order opening a position in the sum, or an opposite buy netted against sells that can fill first.
it('allows reductions first, capped at the open size, and never nets other directions or markets', async () => {
  const one = { ...buys, filled: '0.3' },
    two = { ...one, id: '8' };
  const short = { side: 'short', size: '0.4' } as const;
  const words = (rows: OverTime[]) =>
    besideStop(rows, BTC, short)
      .map((x) => x.words)
      .join(' ');
  const reduce = { ...two, closesOnly: true, size: '2' };
  expect(words([one, two, { ...one, id: '9', filled: '0.5' }, { ...one, id: '10', market: 'other:BTC-PERP' }])).toBe('');
  expect(words([reduce, { ...reduce, id: '9' }])).toBe('');
  expect(afterClosing([reduce], BTC, null)).toEqual([]);
  expect(afterClosing([reduce, one], BTC, null).map((x) => x.words)).toEqual([
    'A TWAP still buys up to 0.2 BTC, and can open a new long after this close.',
  ]);
  expect(besideStop(undefined, BTC, short)).toEqual([]);
  expect(words([reduce, one])).toContain('buy up to 0.6 BTC');
  expect(words([one, reduce])).toContain('turn your short into a long');
  expect(words([one, { ...two, filled: '0.299999999999999999' }])).toContain('0.400000000000000001 BTC');
  const waiting = { ...two, startsAt: { above: false, price: '45000' }, filled: null };
  const mixed = words([one, waiting, { ...one, id: '9', side: 'sell' }]);
  for (const part of ['up to 0.7 BTC', 'below 45,000', 'turn your short into a long', 'add to your short']) expect(mixed).toContain(part);
});

// Catches: the fill reaches one read first. Equal figures from different reads don't prove that the position ends flat.
it('keeps a stop and a partial close honest whichever read catches up first', async () => {
  const { forReview } = await import('./over-time');
  const x = exchange();
  const sells = (filled: string) => [
    { ...buys, side: 'sell' as const, size: '0.25', filled },
    { ...buys, side: 'sell' as const, id: '8', size: '0.2', filled: '0' },
  ];
  let rows = sells('0');
  const shown = () => forReview({ is: 'known', at: Date.now(), value: rows });
  const now = vi.fn(async () => shown());
  const tab = x.tab({ overTime: { shown, now } });
  const review = async (draft: Draft) => {
    const result = await tab.review(draft);
    if ('refused' in result) throw new Error(result.words);
    return result;
  };
  await tab.send(await review(open));
  const split = 'position and TWAP fills were read separately';
  expect((await review(stop)).words).toContain('0.45 BTC together and can turn');
  rows = sells('0.05');
  const resting: Draft = { do: 'close', market: BTC, share: '1', price: '60000', kind: 'limit' };
  for (const draft of [stop, resting]) {
    const result = await review(draft);
    expect(result.words).toContain(split);
    expect(result.words).toContain('0.4 BTC together');
    expect(result.words).not.toContain('can turn');
    expect(result.words).toContain('We can’t tell whether a fill could leave you short');
    for (const preview of [tab.preview(draft), tab.previewAt(draft, BTC, '50000'), result.preview])
      expect(preview.problems).toContainEqual(expect.objectContaining({ weight: 'warns', words: expect.stringContaining(split) }));
  }
  x.place({ symbol: BTC, side: 'sell', type: 'market', price: '45000', amount: '0.05', timeInForce: 'IOC' });
  expect(x.held(BTC)).toBe('0.35');
  expect((await review(stop)).words).toContain('0.4 BTC together and can turn');
  // Position first this time. Don't claim that the previous fill figure still holds.
  x.place({ symbol: BTC, side: 'sell', type: 'market', price: '45000', amount: '0.05', timeInForce: 'IOC' });
  expect((await review(stop)).words).toContain('if both figures still hold');
  rows = sells('0.1');
  expect((await review(stop)).words).toContain('0.35 BTC together and can turn');
  rows = rows.map((one) => ({ ...one, size: '0.125', filled: '0.05' }));
  expect((await review(close('0.5'))).words).toContain(split);
  now.mockClear();
  expect((await review({ do: 'close all', share: '0.5' })).words).toContain(split);
  expect(now).toHaveBeenCalledTimes(1);
  expect(forReview({ is: 'old', at: 0, value: rows })).toBeNull();
  expect(
    besideStop(forReview({ is: 'known', at: 0, value: rows.map((one) => ({ ...one, closesOnly: true })) }), BTC, {
      side: 'long',
      size: '0.3',
    }),
  ).toEqual([]);
  x.state.reads = false;
  expect((await review(close('0.5'))).words).toContain(split);
  x.state.reads = true;
  for (const draft of [stop, close('0.5'), all]) {
    now.mockRejectedValueOnce(new Error('offline'));
    expect((await review(draft)).words).toContain('TWAP orders couldn’t be read');
  }
});
