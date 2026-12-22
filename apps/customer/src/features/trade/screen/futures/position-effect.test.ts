import { describe, expect, it } from 'vitest';
import { futuresVenueCopy } from './venue-copy';
import { orderWords, positionEffect, type PositionRead } from './position-effect';

const { t } = futuresVenueCopy.forLocale('en');
const short3: PositionRead = { side: 'short', size: '3' };
const long3: PositionRead = { side: 'long', size: '3.0' };
const said = (side: 'buy' | 'sell', size: string, held: PositionRead, reduceOnly = false) => {
  const words = orderWords(t, positionEffect({ side, size, reduceOnly }, held), side, 'ETH-PERP');
  return [words.does, words.confirm];
};

// Catches: a review that says "open long" for an order that only makes a short smaller; the title is a string, so no type sees that it is untrue.
describe('what an order does to the position held', () => {
  it.each([
    ['buy', '1', 'none', ['open long', 'Open long']],
    ['sell', '1', { side: 'long', size: '0' }, ['open short', 'Open short']],
    ['buy', '1', long3, ['add to your long', 'Add to long']],
    ['sell', '9', short3, ['add to your short', 'Add to short']],
    ['buy', '0.01', short3, ['make your short smaller', 'Make short smaller']],
    ['sell', '2.999', long3, ['make your long smaller', 'Make long smaller']],
    ['buy', '3.000', short3, ['close your short', 'Close short']],
    ['buy', '3.001', short3, ['close your short and open a long', 'Turn to long']],
    ['sell', '4', long3, ['close your long and open a short', 'Turn to short']],
  ] as const)('%s %s while holding %j', (side, size, held, words) => {
    expect(said(side, size, held)).toEqual(words);
  });

  // Catches: a reduce-only order named as opening or turning a position, which it cannot do; every effect is one string union, so types accept the wrong one.
  it('a reduce-only order never says it opens or turns, and one with nothing to reduce says only buy or sell', () => {
    expect(said('buy', '9', short3, true)).toEqual(['close your short', 'Close short']);
    expect(said('buy', '1', short3, true)).toEqual(['make your short smaller', 'Make short smaller']);
    expect(said('buy', '1', 'none', true)).toEqual(['buy ETH-PERP', 'Buy']);
    expect(said('sell', '1', short3, true)).toEqual(['sell ETH-PERP', 'Sell']);
  });

  // Catches: positions still loading read as no position, so the review says it opens; both are empty lists to the types.
  it('while the positions are not read, it claims nothing about them', () => {
    expect(said('buy', '1', 'unread')).toEqual(['buy ETH-PERP', 'Buy']);
  });
});
