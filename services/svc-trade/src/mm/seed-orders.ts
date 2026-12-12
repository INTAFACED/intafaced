import type { Sql } from 'postgres';
import { houseMmAttribution } from '../spot/auth-attribution.js';
import { HOUSE_MM_USER_UUID } from '../spot/ids.js';
import { spotOrderMove, startSpotOrder } from '../spot/order-status.js';
import type { TradeService } from '../spot/trade-service.js';
import type { SeedOrders } from './seed-market.js';

export function seedOrdersOver(sql: Sql, trade: Pick<TradeService, 'refuseSeedOrder' | 'releaseOnCancelEvent'>): SeedOrders {
  return {
    record: async (row) => {
      const { sessionId, apiKeyId } = houseMmAttribution();
      const inserted = await sql`
        INSERT INTO trade.orders (
          id, user_id, market_id, side, type, price, qty, status, tif,
          hold_asset, hold_amount, fee_discount_bps, seeded, lifecycle_proof, session_id, api_key_id
        ) VALUES (
          ${row.orderId}, ${HOUSE_MM_USER_UUID}, ${row.marketId}, ${row.side}, 'limit',
          ${row.price}::numeric, ${row.qty}::numeric, ${startSpotOrder('live')}, 'PO',
          ${row.holdAsset}, ${row.holdAmount}::numeric, 0, true, ${JSON.stringify(row.lifecycleProof)}::text::jsonb,
          ${sessionId}, ${apiKeyId}
        )
        ON CONFLICT (id) DO NOTHING
        RETURNING id
      `;
      if (inserted.length === 0) throw new Error(`seed order ${row.orderId} was placed before; its hold is not drawn again`);
    },
    held: async (orderId) => {
      await sql`
        UPDATE trade.orders SET status = ${spotOrderMove('hold_booked', ['pending'])}, updated_at = now()
         WHERE id = ${orderId} AND status = 'pending'
      `;
    },
    refused: (orderId, reason) => trade.refuseSeedOrder(orderId, reason),
    cancelled: async ({ orderId, remainingQty, reason }) => {
      const known = await sql`SELECT 1 FROM trade.orders WHERE id = ${orderId}`;
      if (known.length === 0) throw new Error(`seed order ${orderId} has no row; its hold stays until it is settled by hand`);
      await trade.releaseOnCancelEvent(orderId, remainingQty, reason);
    },
  };
}
