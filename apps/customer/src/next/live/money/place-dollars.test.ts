// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import type { VenueWithdrawalNetwork } from '@intafaced/contracts/protocol-venue-account';
import { createApiClient } from '../../../shared/api';
import { pursesFromReads } from '../moves/sending';
import { api, userId } from '../services';
import { derive } from '../store';
import { protectedWhere, withPlace } from './place-dollars';

afterEach(() => vi.restoreAllMocks());
const [KEEPER, OURS, REAL, PAID] = ['4', 'd', 'e', 'a'].map((x) => `0x${x.repeat(40)}`) as [string, string, string, string];
const waits = { slow: 1, recovery: 1, appeal: 1, overrule: 1, silence: 1, notice: 1 };
const place = (chainId: number, token: string) => ({
  state: 'ready',
  chainId,
  keeper: KEEPER,
  waits,
  dollars: [{ token, symbol: 'TESTUSD', decimals: 6 }],
});

// Catches: dollars somebody took back out of protected money that their own wallet doesn't show, and an account nobody can fill, because the exchange
// stands on another network. And a contract that our service names on a network where money has value, taken for a dollar.
it('makes the wallet know the dollars of the network where protected accounts stand, and only where money has no value', async () => {
  const paid: VenueWithdrawalNetwork = { chainId: 421_614, network: 'Arbitrum Sepolia', token: PAID, tokenDecimals: 6 },
    up = { chainId: 421_614, deposit: null, withdrawalNetworks: [paid] },
    places = { places: [place(84_532, OURS), place(8453, REAL), { state: 'unread', chainId: 31_337 }] };
  vi.spyOn(userId, 'read').mockReturnValue('ann');
  vi.spyOn(api, 'read').mockReturnValue(createApiClient({ fetch: async () => Response.json({ result: { data: places } }) }));
  const known = derive((get) => withPlace(get, up)),
    stop = protectedWhere('ann').watch(() => undefined);
  expect(known.read()).toBe(up);
  await vi.waitFor(() => expect(known.read().withdrawalNetworks).toHaveLength(2));
  stop();
  const dollars = pursesFromReads(known.read(), []).filter((one) => one.token !== null);
  expect(dollars.map(({ coin, chainId, network, token }) => [coin, chainId, network, token])).toEqual([
    ['USDC', 421_614, 'Arbitrum Sepolia', PAID],
    ['USDC', 84_532, 'Base Sepolia', OURS],
  ]);
  // What the exchange pays out is as it was.
  expect(up.withdrawalNetworks).toEqual([paid]);
});
