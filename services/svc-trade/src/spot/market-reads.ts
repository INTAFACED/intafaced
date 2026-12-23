import type { Sql } from 'postgres';
import type { MarketRow } from './rows.js';

const MARKET_COLUMNS = `
  id, symbol, base_asset, quote_asset, kind, tick_size, lot_size,
  min_qty, max_qty, min_notional, status, maker_bps, taker_bps, listed_at, delists_at, opening_window_ends_at, zone, zone_order_cap,
  asset_class, schedule, paper, display_name, "test", test_fixture,
  futures_contract_style, futures_expiry_at, futures_settlement_fixing,
  futures_family, futures_settle_asset, contract_size,
  option_type, option_strike, option_expiry_at
`;

export function visibleOnPublicBoard(market: { test?: boolean }, seedEnabled: boolean): boolean {
  return market.test !== true || seedEnabled === true;
}

export async function loadListedMarketRows(sql: Sql, limit: number, seedEnabled: boolean): Promise<MarketRow[]> {
  if (seedEnabled) {
    return sql<MarketRow[]>`
      SELECT ${sql.unsafe(MARKET_COLUMNS)}
        FROM trade.markets
       ORDER BY symbol ASC
       LIMIT ${limit}
    `;
  }
  return sql<MarketRow[]>`
    SELECT ${sql.unsafe(MARKET_COLUMNS)}
      FROM trade.markets
     WHERE "test" = false
     ORDER BY symbol ASC
     LIMIT ${limit}
  `;
}

export async function loadMarketBySymbol(sql: Sql, symbol: string, seedEnabled: boolean): Promise<MarketRow | null> {
  const rows = await sql<MarketRow[]>`
    SELECT ${sql.unsafe(MARKET_COLUMNS)}
      FROM trade.markets
     WHERE symbol = ${symbol}
     LIMIT 1
  `;
  const row = rows[0];
  if (!row) return null;
  if (!visibleOnPublicBoard({ test: row.test === true }, seedEnabled)) return null;
  return row;
}
