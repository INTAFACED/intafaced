import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Loadable, TickerRow } from './deps';

const env = vi.hoisted(() => ({ poller: { refresh: () => undefined }, api: null, userId: 'user-a' }));
vi.mock('./deps', async (original) => ({
  ...(await original<typeof import('./deps')>()),
  useDataEnv: () => env,
}));

import { CoinPrices, useVenueTickerStates } from './coin-prices';

type Prices = Loadable<Readonly<Record<string, TickerRow>>>;

function Probe() {
  const states = useVenueTickerStates(['BTC-PERP']) ?? {};
  return <output>{states['BTC-PERP']?.status ?? 'none'}</output>;
}

const statusWith = (prices: Prices) =>
  /<output>([a-z]+)<\/output>/.exec(
    renderToString(
      <CoinPrices venue={prices}>
        <Probe />
      </CoinPrices>,
    ),
  )?.[1];

const row = (symbol: string): TickerRow => ({
  symbol,
  last: '91234',
  bid: null,
  ask: null,
  open24h: '90000',
  high24h: null,
  low24h: null,
  change24h: null,
  changePct24h: null,
  baseVolume24h: null,
  quoteVolume24h: null,
  windowStart: null,
  source: 'server',
});

describe('the venue prices a listed market reads (#15391)', () => {
  // Catches: the phone saying "No market for BTC" while the venue lists BTC-PERP, because an empty price read was taken
  // for a market with no price, and the opposite slip of reading every missing price as failed so a market the venue never
  // prices shows "Try again" forever; both are a Loadable the types accept, and no other test hands the page these lists.
  it('reads a price list with no prices at all as a failed read, a market missing from a list of others as unpriced, a priced one as ready', () => {
    expect(statusWith({ status: 'empty' })).toBe('error');
    expect(statusWith({ status: 'ready', asOf: 0, data: { 'ETH-PERP': row('ETH-PERP') } })).toBe('empty');
    expect(statusWith({ status: 'ready', asOf: 0, data: { 'BTC-PERP': row('BTC-PERP') } })).toBe('ready');
  });
});
