import { afterAll, beforeAll, expect, it } from 'vitest';
import type http from 'node:http';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenue } from '@intafaced/venue-contracts';
import { startTestVenueServer, type TestVenueSimulator } from '@intafaced/venue-sim';
import { HttpUserVenue } from '../venue/http-user-venue.js';
import { readVenueLeft } from './venue-left.js';

const USER = '11111111-1111-4111-8111-1111111111c1';
const MADE = `0x${'a1'.repeat(20)}`;
const OWN = `0x${'b2'.repeat(20)}`;
const a = parseAmount;

let server: http.Server;
let sim: TestVenueSimulator;
let venue: UserVenue;
beforeAll(async () => {
  let url: string;
  ({ server, sim, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
  venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
  const into = (owner: string, asset: string, amount: string, key: string) =>
    sim.deposit({ venueId: sim.venue.id, owner, subAccount: null }, asset, a(amount), `deposit:left:${key}`);
  into(MADE, 'USDC', '12.345678', '1');
  into(OWN, 'USDC', '0.000001', '2');
  into(OWN, 'ETH', '0.5', '3');
});
afterAll(() => void server.close());

const left = (made: { test: boolean; keptAt: string | null } | null, connected: string[], over: Partial<UserVenue> = {}) =>
  readVenueLeft(
    {
      doors: [{ venue: async () => new Proxy(venue, { get: (of, name) => Reflect.get(over, name) ?? Reflect.get(of, name) }) }],
      wallets: { walletsOf: async () => ({ made: made && { address: MADE, ...made }, connected }) },
    },
    USER,
  );

// Catches: an account closed over money or a trade that nobody told the person about
it('counts every wallet of a person once and to the last digit', async () => {
  const kept = { test: false, keptAt: '2026-12-01T00:00:00.000Z' };
  await expect(left(kept, [OWN, MADE.toUpperCase().replace('0X', '0x')])).resolves.toEqual({
    positions: 0,
    orders: 0,
    walletNotKept: false,
    balances: [
      { assetId: 'ETH', amount: '0.5' },
      { assetId: 'USDC', amount: '12.345679' },
    ],
  });
});

it('counts open trades and waiting orders, and what lies in a vault', async () => {
  const asOf = new Date(0);
  const said = await left(null, [OWN], {
    positions: async () => ({ asOf, value: [{}, {}] as never }),
    openOrders: async () => ({ asOf, value: [{}] as never }),
    vaultHoldings: async () => ({ asOf, value: { positions: [{ asset: 'USDC', equity: a('7') }] } as never }),
  });
  expect(said).toMatchObject({ positions: 2, orders: 1 });
  expect(said.balances).toContainEqual({ assetId: 'USDC', amount: '7.000001' });
});

it('says no to a wallet that only this account opens, and leaves play money alone', async () => {
  expect((await left({ test: false, keptAt: null }, [])).walletNotKept).toBe(true);
  expect((await left({ test: true, keptAt: null }, [])).walletNotKept).toBe(false);
});

it('never takes what it could not read for nothing', async () => {
  const down = async () => {
    throw new Error('the venue is down');
  };
  for (const read of ['balances', 'positions', 'openOrders', 'vaultHoldings', 'subAccounts'])
    await expect(left(null, [OWN], { [read]: down }), read).rejects.toThrow();
});
