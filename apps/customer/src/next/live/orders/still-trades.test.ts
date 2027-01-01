import { beforeEach, expect, it, vi } from 'vitest';
import type { Draft, OverTime, Reviewed } from '../../plug';
import { reviewLine } from '../../base/exits';
import { exchange } from './exchange.testkit';
import type { Pieces } from './still-trades';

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
