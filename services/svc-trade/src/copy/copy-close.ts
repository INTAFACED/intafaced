import { createHash } from 'node:crypto';
import type { Principal } from '@intafaced/auth';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { COPY_MIRROR_CLIENT_ORDER_ID_MAX } from './auto-mirror-place.js';
import { CopyCloseError } from './copy-close-errors.js';
import { protectionFloor, type FollowerFlattenPortDeps } from './follower-flatten-port.js';
import { isCopySkipRefusal } from './skip-log.js';
import { orderIdFor } from '../spot/ids.js';

export function copyCloseKey(followId: string, leaderFillId: string, partialQty: Amount | null): string {
  const whole = `copy.close:${followId}:${leaderFillId}`;
  return partialQty === null ? whole : `${whole}:${formatAmount(partialQty)}`;
}

export function copyCloseAttemptKey(closeKey: string, attempt: number): string {
  return attempt <= 1 ? closeKey : `${closeKey}#${attempt}`;
}

export function copyCloseClientOrderId(closeKey: string): string {
  if (closeKey.length <= COPY_MIRROR_CLIENT_ORDER_ID_MAX) return closeKey;
  return createHash('sha256').update(closeKey).digest('hex').slice(0, COPY_MIRROR_CLIENT_ORDER_ID_MAX);
}

export type CopyCloseRecord = {
  readonly closeKey: string;
  readonly followId: string;
  readonly leaderFillId: string;
  readonly followerOrderId: string;
  readonly clientOrderId: string;
  readonly symbol: string;
  readonly marketId: string;
  readonly qty: Amount;
  readonly price: Amount;
};

export type CopyCloseLatest = {
  readonly record: CopyCloseRecord;
  readonly attempts: number;
  readonly settled: boolean;
};

export type CopyClosePlaceInput = {
  readonly closeKey: string;
  readonly followId: string;
  readonly followerId: string;
  readonly leaderFillId: string;
  readonly symbol: string;
  readonly baseAsset: string;
  readonly qty: Amount;
};

export type CopyClosePort = {
  latest(followId: string, closeKey: string): Promise<CopyCloseLatest | null>;
  resume(principal: Principal, record: CopyCloseRecord): Promise<{ orderId: string }>;
  place(principal: Principal, input: CopyClosePlaceInput): Promise<{ orderId: string }>;
};

const LIVE_ORDER_STATES = ['pending', 'open', 'recovery_required', 'hold_unknown'];

type CloseRow = {
  close_key: string;
  follow_id: string;
  leader_fill_id: string;
  follower_order_id: string;
  client_order_id: string;
  symbol: string;
  market_id: string;
  qty: string;
  price: string;
  order_status: string | null;
  attempts: number;
};

export function createCopyClosePort(
  deps: Pick<FollowerFlattenPortDeps, 'sql' | 'placeFollowerOrder' | 'loadMarket' | 'bestBid' | 'slippageCapBps' | 'now'>,
): CopyClosePort {
  const now = deps.now ?? (() => new Date());
  const sql: Sql = deps.sql;

  function recordOf(row: CloseRow): CopyCloseRecord {
    return {
      closeKey: row.close_key,
      followId: row.follow_id,
      leaderFillId: row.leader_fill_id,
      followerOrderId: row.follower_order_id,
      clientOrderId: row.client_order_id,
      symbol: row.symbol,
      marketId: row.market_id,
      qty: parseAmount(row.qty),
      price: parseAmount(row.price),
    };
  }

  async function latest(followId: string, closeKey: string): Promise<CopyCloseLatest | null> {
    const rows = await sql<CloseRow[]>`
      SELECT c.close_key, c.follow_id, c.leader_fill_id, c.follower_order_id, c.client_order_id,
             m.symbol, m.id::text AS market_id, c.qty::text AS qty, c.price::text AS price,
             o.status::text AS order_status, count(*) OVER ()::int AS attempts
        FROM trade.copy_close_orders c
        INNER JOIN trade.copy_placed_mirrors pm ON pm.follow_id = c.follow_id AND pm.fill_id = c.leader_fill_id
        INNER JOIN trade.orders b ON b.id::text = pm.order_id
        INNER JOIN trade.markets m ON m.id = b.market_id
        LEFT JOIN trade.orders o ON o.id = c.follower_order_id::uuid
       WHERE c.follow_id = ${followId}
         AND (c.close_key = ${closeKey} OR starts_with(c.close_key, ${closeKey + '#'}))
       ORDER BY c.created_at DESC, length(c.close_key) DESC, c.close_key DESC
    `;
    const [row] = rows;
    if (!row) return null;
    return {
      record: recordOf(row),
      attempts: row.attempts,
      settled: row.order_status !== null && !LIVE_ORDER_STATES.includes(row.order_status),
    };
  }

  async function orderExists(record: CopyCloseRecord): Promise<boolean> {
    const rows = await sql<
      Array<{ id: string }>
    >`SELECT o.id::text AS id FROM trade.orders o WHERE o.id = ${record.followerOrderId}::uuid LIMIT 1`;
    return rows.length > 0;
  }

  async function send(principal: Principal, record: CopyCloseRecord): Promise<{ orderId: string }> {
    try {
      const placed = await deps.placeFollowerOrder(principal, {
        followId: record.followId,
        symbol: record.symbol,
        marketId: record.marketId,
        side: 'sell',
        qty: record.qty,
        price: record.price,
        clientOrderId: record.clientOrderId,
      });
      return { orderId: placed.orderId };
    } catch (err) {
      if (isCopySkipRefusal(err) && !(await orderExists(record))) {
        await sql`DELETE FROM trade.copy_close_orders WHERE close_key = ${record.closeKey}`;
      }
      throw err;
    }
  }

  async function resume(principal: Principal, record: CopyCloseRecord): Promise<{ orderId: string }> {
    if (await orderExists(record)) return { orderId: record.followerOrderId };
    return send(principal, record);
  }

  return {
    latest,
    resume,
    async place(principal, input) {
      const priced = await protectionFloor(deps, { symbol: input.symbol, baseAsset: input.baseAsset, qty: input.qty }, now());
      const clientOrderId = copyCloseClientOrderId(input.closeKey);
      const record: CopyCloseRecord = {
        closeKey: input.closeKey,
        followId: input.followId,
        leaderFillId: input.leaderFillId,
        followerOrderId: orderIdFor(input.followerId, priced.marketId, clientOrderId),
        clientOrderId,
        symbol: priced.symbol,
        marketId: priced.marketId,
        qty: input.qty,
        price: priced.price,
      };
      const inserted = await sql<Array<{ close_key: string }>>`
        INSERT INTO trade.copy_close_orders (close_key, follow_id, leader_fill_id, follower_order_id, client_order_id, qty, price)
        VALUES (${record.closeKey}, ${record.followId}, ${record.leaderFillId}, ${record.followerOrderId}, ${record.clientOrderId},
                ${formatAmount(record.qty)}, ${formatAmount(record.price)})
        ON CONFLICT (close_key) DO NOTHING
        RETURNING close_key
      `;
      if (inserted.length === 0) {
        const prior = await latest(input.followId, input.closeKey);
        if (prior?.record.closeKey === input.closeKey) return resume(principal, prior.record);
        throw new CopyCloseError('This position cannot be closed right now. Nothing was sold.', 'trade.copy_close_conflict');
      }
      return send(principal, record);
    },
  };
}
