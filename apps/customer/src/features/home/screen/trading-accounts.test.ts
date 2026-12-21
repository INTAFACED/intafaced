import { expect, it } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { tradingAccounts } from './trading-accounts';

// Catches: Home and Coin treating a partial wallet list as complete. The position tests start after account discovery.
it('does not silently drop a known wallet when its separate status read fails', async () => {
  const connected = '0x' + '1'.repeat(40);
  const read = (address: string) => {
    const data = {
      connections: [
        {
          address: connected,
          chainId: 42161,
          connectedAt: '2026-12-01T00:00:00Z',
          expiresAt: '2027-01-01T00:00:00Z',
          status: 'live',
          holdsKey: false,
        },
      ],
      made: { address, status: 'live' },
    };
    const api = createApiClient({
      fetch: async (url) =>
        String(url).includes('venueWallet.status') ? Response.json({ result: { data } }) : new Response(null, { status: 503 }),
    });
    return tradingAccounts(api, new AbortController().signal);
  };
  expect(await read(connected)).toMatchObject({ ok: true, data: { owners: [connected] } });
  expect(await read('0x' + '2'.repeat(40))).toMatchObject({ ok: false });
});
