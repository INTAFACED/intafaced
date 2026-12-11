import { describe, expect, it } from 'vitest';
import type { MarketRow } from '../../data';
import { readImportCsv } from './csv';




describe('readImportCsv', () => {

  it('adds listed venue markets in every shape the venue lists', () => {
    const venue = [{ symbol: 'BTC-PERP' }, { symbol: 'xyz:TSLA-PERP' }, { symbol: 'PURR-USDC@5' }] as MarketRow[];
    const result = readImportCsv('symbol\nBTC-PERP\nxyz:TSLA-PERP\nPURR-USDC@5\nBTC PERP\n', venue, new Set());
    expect(result.accepted).toEqual(['BTC-PERP', 'xyz:TSLA-PERP', 'PURR-USDC@5']);
    expect(result.refused).toEqual([{ line: 5, value: 'BTC PERP', reason: 'not a symbol' }]);
  });

});
