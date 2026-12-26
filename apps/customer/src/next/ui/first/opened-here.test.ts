import { expect, it } from 'vitest';
import { openedHere, ownFirst } from './opened-here.ts';

const COPIED = 1_000;
const trade = (market: string, openedAt: number | null) => ({ market, openedAt, sentHere: true as const });

// Catches: the first trade somebody made on a copied account folded away under the larger ones that came with it.
it('puts the trades somebody opened on a copy first, the newest at the top, and leaves the others as they were', () => {
  const all = [trade('SOL', null), trade('ETH', 400), trade('BTC', 1_200), trade('ZEC', COPIED), trade('XRP', 1_500)];
  expect(ownFirst(all, COPIED).map((p) => p.market)).toEqual(['XRP', 'BTC', 'SOL', 'ETH', 'ZEC']);
  // Without a copy every trade is theirs, and the order stays the one of size.
  expect(ownFirst(all, null).map((p) => p.market)).toEqual(['SOL', 'ETH', 'BTC', 'ZEC', 'XRP']);
});

// Catches: "By you" on a trade that an order opened which came along with the copied account and filled a day later.
it('never calls a trade their own that an order of the copied account opened', () => {
  const theirs = { market: 'HYPE', openedAt: 1_800 };
  expect(openedHere(theirs, COPIED)).toBe(false);
  expect(ownFirst([theirs, trade('SOL', 1_200)], COPIED).map((p) => p.market)).toEqual(['SOL', 'HYPE']);
});

it('never calls a trade their own while nobody can read when it was opened', () => {
  expect(openedHere(trade('SOL', null), COPIED)).toBe(false);
});
