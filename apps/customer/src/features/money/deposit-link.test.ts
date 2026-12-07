import { describe, expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { resolveDepositLink } from './deposit-link';
import type { DepositCatalogue } from './deposit-reads';

// TEST figures, not published settings.
const catalogue: DepositCatalogue = {
  assets: [
    {
      assetId: asAssetId('USDT'),
      networks: [
        { id: 'ethereum', label: 'Ethereum', minimumDeposit: '10', confirmationsRequired: 12, estimatedArrivalMinutes: 5 },
        { id: 'tron', label: 'Tron', minimumDeposit: '5.5', confirmationsRequired: 20, estimatedArrivalMinutes: 3 },
      ],
    },
    { assetId: asAssetId('BTC'), networks: [] },
  ],
};

describe('deposit address link', () => {
  it('picks the published asset and network, ignoring case, and returns the published spelling', () => {
    expect(resolveDepositLink({ asset: 'usdt', network: 'TRON' }, catalogue)).toEqual({ status: 'ok', asset: 'USDT', network: 'tron' });
    expect(resolveDepositLink({ asset: 'USDT', network: null }, catalogue)).toEqual({ status: 'ok', asset: 'USDT', network: '' });
  });

  it('refuses an asset or a network that is not published, by typed code, and chooses nothing', () => {
    expect(resolveDepositLink({ asset: 'DOGE', network: null }, catalogue)).toEqual({
      status: 'refused',
      code: 'bank.deposit_asset_unpublished',
      asset: 'DOGE',
      network: null,
    });
    expect(resolveDepositLink({ asset: 'USDT', network: 'solana' }, catalogue)).toMatchObject({
      status: 'refused',
      code: 'bank.deposit_network_unpublished',
      asset: 'USDT',
      network: 'solana',
    });
    expect(resolveDepositLink({ asset: 'BTC', network: 'bitcoin' }, catalogue)).toMatchObject({ code: 'bank.deposit_network_unpublished' });
  });
});
