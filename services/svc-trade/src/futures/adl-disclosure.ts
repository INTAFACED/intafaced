import type { Sql } from 'postgres';
import { ADL_DISCLOSURE_COPY, ADL_DISCLOSURE_VERSION } from './futures-policy.js';

export { ADL_DISCLOSURE_VERSION } from './futures-policy.js';

export interface AdlDisclosureAck {
  readonly userId: string;
  readonly version: string;
  readonly acknowledgedAt: Date;
}

export interface AdlDisclosureStore {
  getAck(userId: string, version?: string): Promise<AdlDisclosureAck | null>;
  recordAck(userId: string, version: string, at: Date): Promise<AdlDisclosureAck>;
}

export interface AdlDisclosureWire {
  version: string;
  copy: string;
  acknowledged: boolean;
  acknowledgedAt: string | null;
}

export function presentAdlDisclosureWire(ack: AdlDisclosureAck | null): AdlDisclosureWire {
  return {
    version: ADL_DISCLOSURE_VERSION,
    copy: ADL_DISCLOSURE_COPY,
    acknowledged: ack != null && ack.version === ADL_DISCLOSURE_VERSION,
    acknowledgedAt: ack != null && ack.version === ADL_DISCLOSURE_VERSION ? ack.acknowledgedAt.toISOString() : null,
  };
}

export function memoryAdlDisclosureStore(): AdlDisclosureStore {
  const byUser = new Map<string, AdlDisclosureAck>();

  return {
    async getAck(userId, version = ADL_DISCLOSURE_VERSION) {
      const row = byUser.get(userId);
      if (!row || row.version !== version) return null;
      return row;
    },
    async recordAck(userId, version, at) {
      const row: AdlDisclosureAck = { userId, version, acknowledgedAt: at };
      byUser.set(userId, row);
      return row;
    },
  };
}

export function sqlAdlDisclosureStore(sql: Sql): AdlDisclosureStore {
  return {
    async getAck(userId, version = ADL_DISCLOSURE_VERSION) {
      const rows = await sql<
        {
          user_id: string;
          version: string;
          acknowledged_at: Date;
        }[]
      >`
        SELECT user_id, version, acknowledged_at
          FROM trade.adl_disclosure_acks
         WHERE user_id = ${userId}
           AND version = ${version}
         LIMIT 1
      `;
      const row = rows[0];
      if (!row) return null;
      return {
        userId: row.user_id,
        version: row.version,
        acknowledgedAt: row.acknowledged_at,
      };
    },
    async recordAck(userId, version, at) {
      const rows = await sql<
        {
          user_id: string;
          version: string;
          acknowledged_at: Date;
        }[]
      >`
        INSERT INTO trade.adl_disclosure_acks (user_id, version, acknowledged_at)
        VALUES (${userId}, ${version}, ${at})
        ON CONFLICT (user_id) DO UPDATE
          SET version = EXCLUDED.version,
              acknowledged_at = EXCLUDED.acknowledged_at
        RETURNING user_id, version, acknowledged_at
      `;
      const row = rows[0]!;
      return {
        userId: row.user_id,
        version: row.version,
        acknowledgedAt: row.acknowledged_at,
      };
    },
  };
}
