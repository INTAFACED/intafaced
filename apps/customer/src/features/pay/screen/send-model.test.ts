import { describe, expect, it } from 'vitest';
import { sourcesFrom, type SpaceRow } from './send-model';

const space = (over: Partial<SpaceRow>): SpaceRow => ({
  id: 's1',
  assetId: 'USDT',
  kind: 'primary',
  name: 'Main',
  lockedUntil: null,
  balance: '10',
  ...over,
});


describe('sourcesFrom', () => {
  const now = Date.parse('2026-10-14T00:00:00Z');
  it('names the partner bank that holds a space, and none for the ledger’s (J-pay-01 #3)', () => {
    const rows = sourcesFrom([space({ id: 'p', heldAt: { label: 'TEST partner bank' } }), space({ id: 'l', assetId: 'BTC' })], now);
    expect(rows.map((row) => [row.id, row.heldAt])).toEqual([
      ['p', 'TEST partner bank'],
      ['l', null],
    ]);
  });
  it('lists stablecoins first, even before another asset’s main space (J-pay-01 #3)', () => {
    const rows = sourcesFrom(
      [
        space({ id: 'btc', assetId: 'BTC', balance: '0.01' }),
        space({ id: 'usd', assetId: 'USD' }),
        space({ id: 'usdc', assetId: 'USDC', kind: 'named', name: 'Rent' }),
        space({ id: 'usdt', assetId: 'USDT' }),
        space({ id: 'aave', assetId: 'AAVE' }),
      ],
      now,
    );
    expect(rows.map((row) => row.id)).toEqual(['usdt', 'usdc', 'usd', 'aave', 'btc']);
  });
});



