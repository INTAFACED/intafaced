import { SeedRefusal, databaseLooksLocalOrTest, databaseNameFromUrl } from './seed-futures-test-listing.mjs';

export const TEST_SPOT_LISTINGS = Object.freeze([
  Object.freeze({
    symbol: 'ETH/BTC',
    baseAsset: 'ETH',
    quoteAsset: 'BTC',
    displayName: 'Ether in Bitcoin (TEST)',
    tickSize: '0.00001',
    lotSize: '0.0001',
    minQty: '0.0001',
    minNotional: '0.0001',
    makerBps: '10',
    takerBps: '20',
  }),
  Object.freeze({
    symbol: 'IFC/USDC',
    baseAsset: 'IFC',
    quoteAsset: 'USDC',
    displayName: 'IFC in USD Coin (TEST, unquoted)',
    tickSize: '0.0001',
    lotSize: '0.01',
    minQty: '0.01',
    minNotional: '0.01',
    makerBps: '10',
    takerBps: '20',
  }),
  Object.freeze({
    symbol: 'IFC/BTC',
    baseAsset: 'IFC',
    quoteAsset: 'BTC',
    displayName: 'IFC in Bitcoin (TEST, never traded)',
    tickSize: '0.00000001',
    lotSize: '0.01',
    minQty: '0.01',
    minNotional: '0.00000001',
    makerBps: '10',
    takerBps: '20',
  }),
  Object.freeze({
    symbol: 'TNEW/USDT',
    baseAsset: 'TNEW',
    quoteAsset: 'USDT',
    displayName: 'TEST upcoming listing',
    tickSize: '0.0001',
    lotSize: '0.01',
    minQty: '0.01',
    minNotional: '1',
    makerBps: '10',
    takerBps: '20',
    status: 'pending',
  }),
  Object.freeze({
    symbol: 'TOLD/USDT',
    baseAsset: 'TOLD',
    quoteAsset: 'USDT',
    displayName: 'TEST delisting',
    tickSize: '0.0001',
    lotSize: '0.01',
    minQty: '0.01',
    minNotional: '1',
    makerBps: '10',
    takerBps: '20',
    status: 'delisted',
    delistsInDays: 7,
  }),
  Object.freeze({
    symbol: 'TSES/USD',
    baseAsset: 'TSES',
    quoteAsset: 'USD',
    displayName: 'TEST session market (shut but one minute a week)',
    tickSize: '0.01',
    lotSize: '1',
    minQty: '1',
    minNotional: '1',
    makerBps: '15',
    takerBps: '25',
    assetClass: 'commodity',
    schedule: 'test-sunday-minute',
    pipSize: '0.01',
  }),
  Object.freeze({
    symbol: 'TWIN/USDC',
    baseAsset: 'TWIN',
    quoteAsset: 'USDC',
    displayName: 'TEST new listing in its opening window',
    tickSize: '0.0001',
    lotSize: '0.01',
    minQty: '0.01',
    minNotional: '1',
    makerBps: '10',
    takerBps: '20',
    openingWindowInDays: 30,
  }),
  Object.freeze({
    symbol: 'TRSK/USDC',
    baseAsset: 'TRSK',
    quoteAsset: 'USDC',
    displayName: 'TEST market in the higher-risk zone',
    tickSize: '0.0001',
    lotSize: '0.01',
    minQty: '0.01',
    minNotional: '1',
    makerBps: '10',
    takerBps: '20',
    zone: 'higher_risk',
    zoneOrderCap: '100',
  }),
  Object.freeze({
    symbol: 'USDT/USDC',
    baseAsset: 'USDT',
    quoteAsset: 'USDC',
    displayName: 'TEST tape: Tether in USD Coin (J-cex-spot-14 #8 only)',
    tickSize: '0.0001',
    lotSize: '0.01',
    minQty: '0.01',
    minNotional: '1',
    makerBps: '10',
    takerBps: '20',
  }),
  Object.freeze({
    symbol: 'USDC/USDT',
    baseAsset: 'USDC',
    quoteAsset: 'USDT',
    displayName: 'TEST lead book: USD Coin in Tether (lead trading journey only)',
    tickSize: '0.0001',
    lotSize: '0.01',
    minQty: '0.01',
    minNotional: '1',
    makerBps: '10',
    takerBps: '20',
  }),
]);

export const UNQUOTED_TEST_SPOT = Object.freeze([
  'IFC/USDC',
  'IFC/BTC',
  'TNEW/USDT',
  'TOLD/USDT',
  'TSES/USD',
  'TWIN/USDC',
  'TRSK/USDC',
  'USDT/USDC',
  'USDC/USDT',
]);

export const UNTRADED_TEST_SPOT = 'IFC/BTC';

export const LEAD_TEST_SPOT = 'USDC/USDT';

export function localTestDatabaseUrl(url, env = process.env) {
  if (env.NODE_ENV === 'production') throw new SeedRefusal('refusing: NODE_ENV is production. This seed is local-only.');
  const name = databaseNameFromUrl(url);
  if (!databaseLooksLocalOrTest(name)) throw new SeedRefusal(`refusing: database "${name}" does not look local or test`);
  return url;
}

export async function insertSpotTestListing(sql, l) {
  const fixture = { kind: 'spot', label: 'LOCAL TEST', ...l };
  const status = l.status ?? 'active';
  const delistsAt = status === 'delisted' && l.delistsInDays ? new Date(Date.now() + l.delistsInDays * 86_400_000) : null;
  const openingWindowEndsAt = l.openingWindowInDays ? new Date(Date.now() + l.openingWindowInDays * 86_400_000) : null;
  const assetClass = l.assetClass ?? 'crypto';
  const schedule = l.schedule ?? 'crypto-24x7';
  const pipSize = l.pipSize ?? null;
  const rows = await sql`
    INSERT INTO trade.markets (
      symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
      maker_bps, taker_bps, status, display_name, listed_at, "test", test_fixture, delists_at,
      asset_class, schedule, pip_size, opening_window_ends_at, zone, zone_order_cap
    ) VALUES (
      ${l.symbol}, ${l.baseAsset}, ${l.quoteAsset}, 'spot', ${l.tickSize}::numeric, ${l.lotSize}::numeric,
      ${l.minQty}::numeric, ${l.minNotional}::numeric, ${l.makerBps}::numeric, ${l.takerBps}::numeric,
      ${status}, ${l.displayName}, now(), true, ${sql.json(fixture)}, ${delistsAt},
      ${assetClass}, ${schedule}, ${pipSize}::numeric, ${openingWindowEndsAt}, ${l.zone ?? null}, ${l.zoneOrderCap ?? null}::numeric
    )
    ON CONFLICT (symbol) DO UPDATE SET
      display_name = EXCLUDED.display_name,
      tick_size = EXCLUDED.tick_size,
      lot_size = EXCLUDED.lot_size,
      min_qty = EXCLUDED.min_qty,
      min_notional = EXCLUDED.min_notional,
      maker_bps = EXCLUDED.maker_bps,
      taker_bps = EXCLUDED.taker_bps,
      test_fixture = EXCLUDED.test_fixture,
      status = EXCLUDED.status,
      delists_at = EXCLUDED.delists_at,
      opening_window_ends_at = EXCLUDED.opening_window_ends_at,
      zone = EXCLUDED.zone,
      zone_order_cap = EXCLUDED.zone_order_cap,
      updated_at = now()
    WHERE trade.markets."test" = true
    RETURNING id, symbol
  `;
  if (!rows[0]) throw new SeedRefusal(`refusing: ${l.symbol} already exists and is not a TEST listing. It was not overwritten.`);
  return rows[0];
}
