import { describe, expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { spaceTotals } from './holdings';

describe('named spaces added to the account quantity', () => {
  const holding = { assetId: asAssetId('USDT'), available: '500', held: '54.62', quantity: '554.62' };
  it('adds named spaces to the account quantity from the returned figures only', () => {
    const totals = spaceTotals(
      [
        { assetId: asAssetId('USDT'), balance: '400', kind: 'named' },
        { assetId: asAssetId('USDT'), balance: '70', kind: 'named' },
        { assetId: asAssetId('USDT'), balance: '554.62', kind: 'primary' },
      ],
      [holding],
    );
    expect(totals).toEqual([{ assetId: asAssetId('USDT'), inSpaces: '470', spaceCount: 2, accountQuantity: '554.62', total: '1024.62' }]);
  });
  it('gives no total when the bank did not return the account quantity', () => {
    const totals = spaceTotals([{ assetId: asAssetId('USDT'), balance: '470', kind: 'named' }], [{ ...holding, quantity: null }]);
    expect(totals[0]).toMatchObject({ inSpaces: '470', accountQuantity: null, total: null });
  });
});
