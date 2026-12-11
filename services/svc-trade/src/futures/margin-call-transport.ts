import type { Sql } from 'postgres';
import type { MarginCallNotifier } from './liquidation-tick.js';

export interface MarginCallRecord {
  readonly positionId: string;
  readonly userId: string;
  readonly marketId: string;
  readonly sequence: number;
  readonly healthBps: number;
  readonly calledAt: Date;
  readonly deliveredAt: Date;
  readonly clearedAt: Date | null;
}

export interface MarginCallStore {
  recordDelivered(input: { positionId: string; userId: string; marketId: string; healthBps: number; at: Date }): Promise<MarginCallRecord>;

  getOpenForPosition(positionId: string): Promise<MarginCallRecord | null>;

  listOpenForUser(userId: string): Promise<MarginCallRecord[]>;
}

export interface MarginCallWire {
  positionId: string;
  userId: string;
  marketId: string;
  sequence: number;
  healthBps: number;
  calledAt: string;
  deliveredAt: string;
  delivered: true;
}

export function presentMarginCallWire(row: MarginCallRecord): MarginCallWire {
  return {
    positionId: row.positionId,
    userId: row.userId,
    marketId: row.marketId,
    sequence: row.sequence,
    healthBps: row.healthBps,
    calledAt: row.calledAt.toISOString(),
    deliveredAt: row.deliveredAt.toISOString(),
    delivered: true,
  };
}

export function durableMarginCallNotifier(store: MarginCallStore): MarginCallNotifier {
  return {
    async notifyMarginCall(input) {
      try {
        await store.recordDelivered(input);
        return { delivered: true };
      } catch {
        return { delivered: false };
      }
    },
  };
}

function isSequenceClash(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    err.code === '23505' &&
    'constraint_name' in err &&
    err.constraint_name === 'position_margin_calls_seq_uidx'
  );
}

export function sqlMarginCallStore(sql: Sql): MarginCallStore {
  async function upsertDelivered(input: Parameters<MarginCallStore['recordDelivered']>[0]): Promise<MarginCallRecord> {
    const rows = await sql<
      {
        position_id: string;
        user_id: string;
        market_id: string;
        sequence: number;
        health_bps: number;
        called_at: Date;
        delivered_at: Date;
        cleared_at: Date | null;
      }[]
    >`
      WITH next_seq AS (
        SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence
          FROM trade.position_margin_calls
         WHERE position_id = ${input.positionId}
      ),
      upsert AS (
        INSERT INTO trade.position_margin_calls (
          position_id, user_id, market_id, sequence, health_bps, called_at, delivered_at
        )
        SELECT
          ${input.positionId}::uuid,
          ${input.userId}::uuid,
          ${input.marketId},
          next_seq.sequence,
          ${input.healthBps},
          ${input.at.toISOString()}::timestamptz,
          ${input.at.toISOString()}::timestamptz
        FROM next_seq
        ON CONFLICT (position_id) WHERE cleared_at IS NULL
        DO UPDATE SET
          health_bps = EXCLUDED.health_bps,
          delivered_at = EXCLUDED.delivered_at
        RETURNING
          position_id, user_id, market_id, sequence, health_bps,
          called_at, delivered_at, cleared_at
      )
      SELECT * FROM upsert
    `;
    const row = rows[0];
    if (!row) throw new Error('trade.margin_call_persist_failed');
    return {
      positionId: row.position_id,
      userId: row.user_id,
      marketId: row.market_id,
      sequence: row.sequence,
      healthBps: row.health_bps,
      calledAt: row.called_at instanceof Date ? row.called_at : new Date(row.called_at),
      deliveredAt: row.delivered_at instanceof Date ? row.delivered_at : new Date(row.delivered_at),
      clearedAt: row.cleared_at == null ? null : row.cleared_at instanceof Date ? row.cleared_at : new Date(row.cleared_at),
    };
  }

  return {
    async recordDelivered(input) {
      for (let attempt = 1; ; attempt += 1) {
        try {
          return await upsertDelivered(input);
        } catch (err) {
          if (attempt >= 3 || !isSequenceClash(err)) throw err;
        }
      }
    },

    async getOpenForPosition(positionId) {
      const rows = await sql<
        {
          position_id: string;
          user_id: string;
          market_id: string;
          sequence: number;
          health_bps: number;
          called_at: Date;
          delivered_at: Date;
          cleared_at: Date | null;
        }[]
      >`
        SELECT position_id, user_id, market_id, sequence, health_bps,
               called_at, delivered_at, cleared_at
          FROM trade.position_margin_calls
         WHERE position_id = ${positionId}::uuid
           AND cleared_at IS NULL
         LIMIT 1
      `;
      const row = rows[0];
      if (!row) return null;
      return {
        positionId: row.position_id,
        userId: row.user_id,
        marketId: row.market_id,
        sequence: row.sequence,
        healthBps: row.health_bps,
        calledAt: row.called_at instanceof Date ? row.called_at : new Date(row.called_at),
        deliveredAt: row.delivered_at instanceof Date ? row.delivered_at : new Date(row.delivered_at),
        clearedAt: null,
      };
    },

    async listOpenForUser(userId) {
      const rows = await sql<
        {
          position_id: string;
          user_id: string;
          market_id: string;
          sequence: number;
          health_bps: number;
          called_at: Date;
          delivered_at: Date;
          cleared_at: Date | null;
        }[]
      >`
        SELECT position_id, user_id, market_id, sequence, health_bps,
               called_at, delivered_at, cleared_at
          FROM trade.position_margin_calls
         WHERE user_id = ${userId}::uuid
           AND cleared_at IS NULL
         ORDER BY called_at ASC
      `;
      return rows.map((row) => ({
        positionId: row.position_id,
        userId: row.user_id,
        marketId: row.market_id,
        sequence: row.sequence,
        healthBps: row.health_bps,
        calledAt: row.called_at instanceof Date ? row.called_at : new Date(row.called_at),
        deliveredAt: row.delivered_at instanceof Date ? row.delivered_at : new Date(row.delivered_at),
        clearedAt: null,
      }));
    },
  };
}
