import { expect, it } from 'vitest';
import { setShownZone } from '../../../shared/time';
import { deskName, namesIn, serviceWords, tellListed } from './desk-name';

it('reads a share by its name, and keeps the code where a coin and a share would read the same on an order', () => {
  expect(deskName('xyz:NVDA-PERP')).toBe('NVDA-PERP');
  tellListed([
    { symbol: 'STX-PERP', baseAsset: 'STX' },
    { symbol: 'xyz:STX-PERP', baseAsset: 'xyz:STX' },
    { symbol: 'STX/USDC', baseAsset: 'STX' },
    { symbol: 'xyz:NVDA-PERP', baseAsset: 'xyz:NVDA' },
  ]);
  expect(['xyz:STX-PERP', 'xyz:STX', 'STX-PERP', 'xyz:NVDA-PERP', 'xyz:NVDA'].map(deskName)).toEqual([
    'xyz:STX-PERP',
    'xyz:STX',
    'STX-PERP',
    'NVDA-PERP',
    'NVDA',
  ]);
});

it('names a listed market inside a sentence of the service, and leaves a time or anything unlisted as it was written', () => {
  tellListed([{ symbol: 'xyz:TSLA-PERP', baseAsset: 'xyz:TSLA' }]);
  expect(namesIn('xyz:TSLA-PERP was delisted on INTAFACED at 2026-12-01T05:30:00.000Z; 2 xyz:TSLA held, abc:DEF is not ours')).toBe(
    'TSLA-PERP was delisted on INTAFACED at 2026-12-01T05:30:00.000Z; 2 TSLA held, abc:DEF is not ours',
  );
});

// Catches: a refusal that shows the service's own time, with its T and Z (#16909); a time in a sentence is only text to every type.
it('writes the time in a listing refusal as the app writes it, in the zone the person chose', () => {
  setShownZone('UTC');
  try {
    const sentence = 'ABC-PERP was delisted on INTAFACED at 2020-12-22T21:49:38.823Z; only closing orders are routed';
    expect(serviceWords(sentence, 'trade.venue_market_delisted')).toBe(
      'ABC-PERP was delisted on INTAFACED at 22 Dec 2020, 21:49 UTC; only closing orders are routed',
    );
  } finally {
    setShownZone('device');
  }
});
