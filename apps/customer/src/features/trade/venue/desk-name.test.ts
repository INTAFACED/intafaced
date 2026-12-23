import { expect, it } from 'vitest';
import { deskName, tellListed } from './desk-name';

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
