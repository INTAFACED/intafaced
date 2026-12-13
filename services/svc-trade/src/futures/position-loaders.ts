import type { Sql } from 'postgres';
import { claimRow, type Queryable } from '@intafaced/db';
import { z } from 'zod';
import { parseAmount } from '@intafaced/ledger-client';
import type { FundingOpenPosition } from './funding-settlement.js';
import type { FundingPositionLoader } from './funding-tick.js';
import type { LiquidationPositionLoader, LiquidationPositionRow } from './liquidation-tick.js';
import type {
  DatedSettlementClaim,
  DatedSettlementMarket,
  DatedSettlementMarkets,
  DatedSettlementPositions,
  DatedFuturesSettlementPosition,
} from './dated-futures-settlement.js';

interface OpenPosRow {
  id: string;
  user_id: string;
  market_id: string;
  side: 'long' | 'short';
  size: string;
  entry_price: string;
  margin_current: string;
  margin_asset: string;
  liq_price: string | null;
  symbol: string;
}

function mapFunding(row: OpenPosRow): FundingOpenPosition {
  return {
    positionId: row.id,
    userId: row.user_id,
    side: row.side,
    size: parseAmount(row.size),
    entryPrice: parseAmount(row.entry_price),
    marginAsset: row.margin_asset,
    margin: parseAmount(row.margin_current),
  };
}

function mapLiq(row: OpenPosRow): LiquidationPositionRow {
  return {
    positionId: row.id,
    userId: row.user_id,
    side: row.side,
    size: parseAmount(row.size),
    entryPrice: parseAmount(row.entry_price),
    margin: parseAmount(row.margin_current),
    marginAsset: row.margin_asset,
    liqPrice: row.liq_price != null ? parseAmount(row.liq_price) : null,
    marketId: row.market_id,
    symbol: row.symbol,
  };
}

export function sqlFundingPositionLoader(sql: Sql): FundingPositionLoader {
  return {
    async listOpenForMarket(marketId) {
      const rows = await sql<OpenPosRow[]>`
        SELECT p.id, p.user_id, p.market_id, p.side, p.size, p.entry_price,
               p.margin_current, p.margin_asset, p.liq_price, m.symbol
        FROM trade.positions p
        JOIN trade.markets m ON m.id = p.market_id
        WHERE p.status = 'open' AND p.market_id = ${marketId}
          -- a dated contract carries no funding (datedFuturesAccruesFunding) and is closed by dated settlement, which
          -- does not wait for a funding period frozen before it: a leg posted after it would pay a settled position.
          AND m.futures_contract_style IS DISTINCT FROM 'dated'
          -- no live liquidation rung: a matched rung settles its book from the row's margin before moving it,
          -- and an at-mark rung's loss/release is fixed at plan time. The rung finishes before the next interval.
          AND NOT EXISTS (
            SELECT 1 FROM trade.liquidation_rungs r
             WHERE r.position_id = p.id::text AND r.state IN ('planned', 'posted'))
          -- no planned ADL pair: its loss leg is fixed at plan time, and a charge meanwhile would leave the
          -- position short of it (adl-pairing.ts). The pair closes or shrinks the row before the next interval.
          AND NOT EXISTS (
            SELECT 1 FROM trade.futures_adl_pairs q
             WHERE q.state = 'planned' AND (q.bankrupt_position_id = p.id OR q.candidate_position_id = p.id))
          -- no matched fill still being recorded: a reduce fill fixed its loss and release from the margin at intent
          -- time, so a charge meanwhile would leave the row short of it (matched-orders.ts). The fill finishes first.
          AND NOT EXISTS (
            SELECT 1 FROM trade.futures_order_fills f WHERE f.position_id = p.id AND f.state = 'pending')
        -- p.id is the tiebreak, not decoration: opened_at is not unique, so two
        -- positions opened in the same tick had no stable order between two
        -- queries. Funding legs are built by iterating this list, and under the
        -- old loop-counter ledger key a mere row-order flip between a crashed
        -- tick and its replay re-posted the ENTIRE plan. The key no longer
        -- depends on order, so this is belt-and-braces — but a money path that
        -- reads rows in a nondeterministic order has no business doing so.
        ORDER BY p.opened_at ASC, p.id ASC
      `;
      return rows.map(mapFunding);
    },
  };
}

export function sqlLiquidationPositionLoader(sql: Sql): LiquidationPositionLoader {
  return {
    async listOpen() {
      const rows = await sql<OpenPosRow[]>`
        SELECT p.id, p.user_id, p.market_id, p.side, p.size, p.entry_price,
               p.margin_current, p.margin_asset, p.liq_price, m.symbol
        FROM trade.positions p
        JOIN trade.markets m ON m.id = p.market_id
        WHERE p.status = 'open'
          AND (
            NOT (m.futures_contract_style = 'dated' AND m.futures_expiry_at IS NOT NULL AND m.futures_expiry_at <= now())
            -- ...unless a rung is already live: it is finished first (the tick replays a live rung before anything
            -- else), and settlement skips the position until it has. Dropping it here would strand the rung.
            OR EXISTS (SELECT 1 FROM trade.liquidation_rungs r WHERE r.position_id = p.id::text AND r.state IN ('planned', 'posted'))
            -- ...or a planned ADL pair: the tick replays it first, and settlement skips it until it is applied.
            OR EXISTS (SELECT 1 FROM trade.futures_adl_pairs q
                        WHERE q.state = 'planned' AND (q.bankrupt_position_id = p.id OR q.candidate_position_id = p.id))
          )
        ORDER BY p.opened_at ASC
      `;
      return rows.map(mapLiq);
    },
  };
}

function mapDatedClose(row: OpenPosRow): DatedFuturesSettlementPosition {
  return {
    positionId: row.id,
    userId: row.user_id,
    side: row.side,
    size: parseAmount(row.size),
    entryPrice: parseAmount(row.entry_price),
    margin: parseAmount(row.margin_current),
    marginAsset: row.margin_asset,
  };
}

export function sqlDatedSettlementMarketLoader(sql: Sql): DatedSettlementMarkets {
  return {
    async listExpiredDated(now) {
      const rows = await sql<
        {
          id: string;
          futures_contract_style: 'dated' | 'perpetual' | null;
          futures_expiry_at: Date | null;
        }[]
      >`
        SELECT id, futures_contract_style, futures_expiry_at
        FROM trade.markets
        WHERE kind = 'futures'
          AND futures_contract_style = 'dated'
          AND futures_expiry_at IS NOT NULL
          AND futures_expiry_at <= ${now}
        ORDER BY futures_expiry_at ASC, id ASC
      `;
      return rows.map((row): DatedSettlementMarket => ({
        marketId: row.id,
        style: row.futures_contract_style === 'dated' ? 'dated' : row.futures_contract_style,
        expiryAt: row.futures_expiry_at,
      }));
    },
  };
}

function datedSettlementHeld(q: Queryable) {
  return q`
    EXISTS (
      SELECT 1 FROM trade.liquidation_rungs r
       WHERE r.position_id = p.id::text AND r.state IN ('planned', 'posted'))
    OR COALESCE((
      SELECT r.state FROM trade.liquidation_rungs r
       WHERE r.position_id = p.id::text ORDER BY r.created_at DESC, r.rung_id DESC LIMIT 1), '') = 'abandoned'
    OR EXISTS (
      SELECT 1 FROM trade.liquidation_attempts a WHERE a.liquidation_id = 'liq:' || p.id::text)
    OR EXISTS (
      SELECT 1 FROM trade.futures_adl_pairs q
       WHERE q.state = 'planned' AND (q.bankrupt_position_id = p.id OR q.candidate_position_id = p.id))
    OR EXISTS (
      SELECT 1 FROM trade.futures_order_fills f WHERE f.position_id = p.id AND f.state = 'pending')
    OR (p.margin_adjust_request IS NOT NULL AND NOT (
      p.margin_adjust_request = 'dated-settle:' || p.id::text
      AND NOT EXISTS (
        SELECT 1 FROM trade.position_margin_adjustments a
         WHERE a.position_id = p.id AND a.client_adjustment_id = p.margin_adjust_request AND a.status = 'pending')))
  `;
}

export function sqlDatedSettlementPositionLoader(sql: Sql): DatedSettlementPositions {
  return {
    async listOpenForMarket(marketId) {
      const rows = await sql<OpenPosRow[]>`
        SELECT p.id, p.user_id, p.market_id, p.side, p.size, p.entry_price,
               p.margin_current, p.margin_asset, p.liq_price, m.symbol
        FROM trade.positions p
        JOIN trade.markets m ON m.id = p.market_id
        WHERE p.status = 'open' AND p.market_id = ${marketId} AND NOT (${datedSettlementHeld(sql)})
        ORDER BY p.opened_at ASC, p.id ASC
      `;
      return rows.map(mapDatedClose);
    },
  };
}

const LockedDatedRow = z.object({
  id: z.string(),
  user_id: z.string(),
  market_id: z.string(),
  side: z.enum(['long', 'short']),
  size: z.string(),
  entry_price: z.string(),
  margin_current: z.string(),
  margin_asset: z.string(),
  liq_price: z.string().nullable(),
  symbol: z.string(),
});
const HeldRow = z.object({ held: z.boolean() });

const DATED_SETTLEMENT_LOCK_TIMEOUT_MS = 3_000;

const datedSettlementMark = (positionId: string): string => `dated-settle:${positionId}`;

function sqlDatedSettlementClaim(sql: Sql): DatedSettlementClaim {
  return {
    settle: async (positionId, settle) => {
      const mark = datedSettlementMark(positionId);
      const position = await claimRow(sql, {
        lockTimeoutMs: DATED_SETTLEMENT_LOCK_TIMEOUT_MS,
        lock: (tx) => tx`
          SELECT p.id, p.user_id, p.market_id, p.side, p.size, p.entry_price, p.margin_current, p.margin_asset,
                 p.liq_price, '' AS symbol
            FROM trade.positions p
           WHERE p.id = ${positionId} AND p.status = 'open'
             FOR UPDATE
        `,
        decide: async (rows, tx) => {
          const [row] = LockedDatedRow.array().parse(rows);
          if (!row) return null;
          const [held] = HeldRow.array().parse(
            await tx`SELECT (${datedSettlementHeld(tx)}) AS held FROM trade.positions p WHERE p.id = ${positionId}`,
          );
          if (held?.held !== false) return null;
          await tx`UPDATE trade.positions SET margin_adjust_request = ${mark}, updated_at = now() WHERE id = ${positionId}`;
          return mapDatedClose(row);
        },
      });
      if (!position) return 'skipped';
      const closes = await settle(position);
      return claimRow(sql, {
        lockTimeoutMs: DATED_SETTLEMENT_LOCK_TIMEOUT_MS,
        lock: (tx) => tx`
          SELECT p.id FROM trade.positions p
           WHERE p.id = ${positionId} AND p.status = 'open' AND p.margin_adjust_request = ${mark}
             FOR UPDATE
        `,
        decide: async (rows, tx) => {
          if (rows.length !== 1) throw new Error(`dated settlement of ${positionId} posted, but its mark is gone from the row`);
          await (closes
            ? tx`UPDATE trade.positions SET status = 'closed', closed_at = now(), margin_adjust_request = NULL, updated_at = now()
                  WHERE id = ${positionId}`
            : tx`UPDATE trade.positions SET margin_adjust_request = NULL, updated_at = now() WHERE id = ${positionId}`);
          return closes ? 'settled' : 'skipped';
        },
      });
    },
  };
}

export function sqlDatedSettlementPorts(sql: Sql): { positions: DatedSettlementPositions; claim: DatedSettlementClaim } {
  return { positions: sqlDatedSettlementPositionLoader(sql), claim: sqlDatedSettlementClaim(sql) };
}
