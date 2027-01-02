/**
 * Standard accounts at Hyperliquid, where each list of markets has money of its own (#19585). The figures are what the exchange answered for three
 * public accounts, each at one moment on 27 December 2026. Nothing here names them, and of each only the reviewed market is told.
 */
import { expect, it } from 'vitest';
import type { VenueUp } from '../../../features/trade/plain';
import { venueApi } from '../../../features/trade/venue-api';
import { marketHalves } from '../../../features/trade/venue/market-halves.testkit';
import { createApiClient } from '../../../shared/api';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { missingSays } from '../../base/aside';
import { dec, str, sub } from './amounts';
import { readFacts } from './facts';
import { judgeOpen } from './rules';

const OWNER = '0x00000000000000000000000000000000000000f1';
const status: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'Hyperliquid', proofLevel: 'partner-sandbox' },
  test: true,
  chainId: null,
  builder: { address: OWNER, feeBps: '1' },
};

type Three = readonly [equity: string, usedMargin: string, free: string];
interface Said {
  /** What the exchange names for its own list, and for the one called "xyz". */
  readonly main: Three;
  readonly xyz: Three;
  readonly market: string;
  readonly price: string;
  readonly trade: object;
  /** Each order that waits in that market, all at ten times. */
  readonly orders: readonly (readonly [side: 'buy' | 'sell', price: string, amount: string])[];
}
const TRADES_AND_ORDERS: Said = {
  main: ['0.00717', '0', '0.00717'],
  xyz: ['5975.571126', '4377.522593', '1120.669252'],
  market: 'xyz:MAGS-PERP',
  price: '67.588',
  trade: {
    side: 'long',
    size: '276.47',
    entryPrice: '67.1796',
    markPrice: '67.588',
    value: '18686.05436',
    unrealisedPnl: '112.905104',
    margin: '3242.870739',
    marginMode: 'isolated',
    leverageBps: 100_000,
  },
  orders: [
    ['sell', '68.891', '34.64'],
    ['sell', '68.215', '34.99'],
    ['sell', '67.878', '35.16'],
    ['sell', '67.709', '35.25'],
    ['buy', '67.37', '35.43'],
    ['buy', '67.483', '35.37'],
  ],
};
const TRADES_ONLY: Said = {
  main: ['0', '0', '0'],
  xyz: ['373773.054503', '221169.043927', '152604.010576'],
  market: 'xyz:NVDA-PERP',
  price: '141.9',
  trade: {
    side: 'short',
    size: '516.87',
    entryPrice: '140.997',
    markPrice: '141.9',
    value: '73343.853',
    unrealisedPnl: '-466.494018',
    margin: '24447.951',
    marginMode: 'cross',
    leverageBps: 30_000,
  },
  orders: [],
};
/** Its purchases are left out: against the open sale nobody can say what they keep, and the exchange holds the larger side alone. */
const MONEY_BESIDE: Said = {
  main: ['10009.6', '0', '10009.6'],
  xyz: ['145.760184', '4.99488', '115.705834'],
  market: 'xyz:NVDA-PERP',
  price: '141.9',
  trade: {
    side: 'short',
    size: '0.352',
    entryPrice: '141.92',
    markPrice: '141.9',
    value: '49.9488',
    unrealisedPnl: '0.00704',
    margin: '4.99488',
    marginMode: 'cross',
    leverageBps: 100_000,
  },
  orders: [
    ['sell', '141.94', '0.353'],
    ['sell', '142.02', '0.353'],
    ['sell', '142', '0.353'],
    ['sell', '141.98', '0.353'],
    ['sell', '141.96', '0.353'],
  ],
};

/** An account whose coins stand behind its futures: the exchange names the margin in use, and only a part of what the account is worth. */
const NO_WORTH = {
  asset: 'USDC',
  equity: '0',
  whole: { known: false },
  free: null,
  usedMargin: '100',
  maintenanceMargin: '50',
  marginRatio: { known: false },
};

/** A small purchase as the form shows it, from the answers as our service passes them on. */
async function reviewed(one: Said, market = one.market, service: 'now' | 'before this' | 'no worth' = 'now') {
  const { markets } = await recordedVenueAccount('J-derivatives-03-hl-venue');
  const asOf = new Date().toISOString();
  const read = (value: unknown) => ({ venueId: 'hyperliquid', asOf, value });
  const [equity, usedMargin, free] = one.main;
  const [own, used, may] = one.xyz;
  const names = (margin: string) => (service === 'before this' ? {} : { usedMargin: margin });
  const rule = { owner: OWNER, venue: { id: 'hyperliquid', name: 'Hyperliquid', test: true }, active: null, pending: null };
  const orders = one.orders.map(([side, price, amount], i) => ({
    venueOrderId: String(i + 1),
    venueClientOrderId: null,
    symbol: one.market,
    side,
    type: 'limit',
    timeInForce: 'GTC',
    price,
    amount,
    filled: '0',
    remaining: amount,
    averagePrice: null,
    status: 'open',
    locked: str((dec(price)! * dec(amount)!) / 10n ** 19n),
    lockedAsset: 'USDC-PERP',
    reduceOnly: false,
    origin: 'user',
    originRef: null,
  }));
  const summary = {
    asset: 'USDC-PERP',
    equity,
    free,
    withdrawable: free,
    usedMargin,
    maintenanceMargin: '0',
    marginRatio: { known: true, value: '0' },
    crossAvailable: { known: true, value: free },
    dexEquity: {
      known: true,
      value: [
        { dex: 'xyz', asset: 'USDC', equity: own, ...names(used) },
        { dex: 'flx', asset: 'USDH', equity: '0', ...names('0') },
      ],
    },
    freeOn: [
      { dex: 'xyz', free: may },
      { dex: 'flx', free: '0' },
    ],
  };
  const trade = { symbol: one.market, ...one.trade, liquidationPrice: { known: false }, maintenanceMargin: { known: false } };
  const bodies: Record<string, unknown> = {
    '/venue/status': status,
    ...marketHalves({ ...read(null), value: [{ ...markets.find((row) => row.symbol === 'BTC-PERP')!, symbol: market }] }),
    '/venue/best-prices': { ...read({ symbol: market, bid: one.price, ask: one.price }), slippageCapBps: { known: false } },
    '/venue/positions': read([trade]),
    '/venue/orders/open': read(orders),
    '/venue/account-summary': read(service === 'no worth' ? NO_WORTH : summary),
    '/venue/leverage': read(null),
    '/venue/protection-agent': { agentAddress: OWNER, agentName: 'protections', approved: false, validUntil: null },
    '/trpc/entryExits.list': { result: { data: { exits: [] } } },
    '/trpc/dailyLoss.get': { result: { data: { ...rule, asset: null, today: null } } },
    '/trpc/coolDown.get': { result: { data: { ...rule, cooling: null } } },
  };
  const answer = (part: URL) => {
    const path = part.pathname.replace(/^\/api\/(v1|trade)/, '');
    return path in bodies ? { status: 200, body: bodies[path] } : { status: 503, body: { code: 'x', message: 'away' } };
  };
  const api = createApiClient({
    token: () => 'token',
    fetch: async (input) => {
      const url = new URL(String(input), 'https://here.test');
      const asks = url.searchParams.getAll('ask').map((part) => answer(new URL(part, url)));
      if (url.pathname === '/api/v1/together') return Response.json({ answers: asks });
      const { status: code, body } = answer(url);
      return Response.json(body, { status: code });
    },
  });
  const facts = await readFacts({ venue: venueApi(api), api, status, owner: OWNER, rates: Promise.resolve(null) }, market);
  if (!facts.ok) throw new Error(facts.refusal.words);
  const size = { in: 'quote', amount: '100' } as const;
  return judgeOpen({ do: 'open', market, side: 'long', size, kind: 'market', stop: 'none', target: 'none' }, facts.facts).preview;
}
const cash = (amount: string): string => `$${Number(amount).toFixed(2)}`;

// Catches: "Your trades need $477.38 set aside, $477.37 more than you have." where the exchange holds $4,854.90 of $5,975.57, and $1,120.67 are free.
it.each([
  ['trades and orders in another list', TRADES_AND_ORDERS],
  ['trades in another list alone', TRADES_ONLY],
  ['money in the main list, which no trade in another one can use', MONEY_BESIDE],
])('%s: worth, free and set aside are what the exchange says of that list', async (_, one) => {
  const [equity, , free] = one.xyz;
  const { before, after } = await reviewed(one);
  expect(missingSays({ before, after: before }, cash)).toBeNull();
  expect(missingSays({ before, after }, cash)).toBeNull();
  expect(before).toEqual({ equity, free, marginUsed: str(sub(dec(equity)!, dec(free)!)), apart: true });
});

it('a review in the main list counts nothing of the others', async () => {
  const [equity, , free] = MONEY_BESIDE.main;
  const { before } = await reviewed(MONEY_BESIDE, 'BTC-PERP');
  expect(before).toEqual({ equity, free, marginUsed: '0', apart: true });
});

// Catches: nothing set aside in a list whose margin the service doesn't name yet. While it is being updated the page can be newer than it.
it('a service that doesn’t name the margin of that list leaves it unknown', async () => {
  const { before } = await reviewed(TRADES_ONLY, undefined, 'before this');
  expect(before).toEqual({ equity: '373773.054503', free: '152604.010576', marginUsed: null, apart: true });
});

// Catches: "Your trades need $100 set aside, $100 more than you have" in the review of somebody whose coins, worth $1,000, stand behind their trades.
it('where the exchange gives no worth for the account, the review names none and says nothing is missing', async () => {
  const { before, after } = await reviewed(TRADES_ONLY, 'BTC-PERP', 'no worth');
  expect([before.equity, after.equity]).toEqual([null, null]);
  expect(missingSays({ before, after }, cash)).toBeNull();
});
