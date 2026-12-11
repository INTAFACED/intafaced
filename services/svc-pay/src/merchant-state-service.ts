import type { Sql } from 'postgres';
import { transaction } from '@intafaced/db';

export class MerchantStateError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'MerchantStateError';
  }
}

export function assertMerchantStateHistoryLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new MerchantStateError(
      'merchantState.history page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
      'pay.merchant_state_history_limit_unset',
    );
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new MerchantStateError(
      'merchantState.history page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
      'pay.merchant_state_history_limit_unset',
    );
  }
  return Math.min(200, n);
}

export type MerchantStatus = 'pending' | 'active' | 'suspended' | 'closed';

const MERCHANT_STATUSES: readonly MerchantStatus[] = ['pending', 'active', 'suspended', 'closed'];

export interface MerchantStatusChange {
  merchantId: string;
  to: MerchantStatus;
  reason: string;
  actorId: string;
  actorScope: string;
}

export interface MerchantStatusEventRecord {
  id: string;
  seq: string;
  merchantId: string;
  fromStatus: MerchantStatus;
  toStatus: MerchantStatus;
  reason: string;
  actorId: string;
  actorScope: string;
  createdAt: Date;
}

interface StatusEventRow {
  id: string;
  seq: string;
  merchant_id: string;
  from_status: MerchantStatus;
  to_status: MerchantStatus;
  reason: string;
  actor_id: string;
  actor_scope: string;
  created_at: Date;
}

function toEvent(row: StatusEventRow): MerchantStatusEventRecord {
  return {
    id: row.id,
    seq: String(row.seq),
    merchantId: row.merchant_id,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    reason: row.reason,
    actorId: row.actor_id,
    actorScope: row.actor_scope,
    createdAt: row.created_at,
  };
}

export class MerchantStateService {
  constructor(private readonly sql: Sql) {}

  async setStatus(change: MerchantStatusChange): Promise<{ changed: boolean; event: MerchantStatusEventRecord | null }> {
    const reason = change.reason.trim();
    if (reason.length === 0) {
      throw new MerchantStateError(
        'A merchant status change requires a reason. "Why is this merchant suspended" must be answerable from the database, ' +
          'and it is not answerable from an empty string.',
        'pay.merchant_status_reason_required',
      );
    }
    if (!MERCHANT_STATUSES.includes(change.to)) {
      throw new MerchantStateError(`Unknown merchant status "${change.to}"`, 'pay.merchant_status_unknown', {
        known: MERCHANT_STATUSES,
      });
    }

    return transaction(
      this.sql,
      async (tx) => {
        const [merchant] = await tx<Array<{ id: string; status: MerchantStatus }>>`
          SELECT id, status FROM pay.merchants WHERE id = ${change.merchantId} FOR UPDATE
        `;
        if (!merchant) {
          throw new MerchantStateError(`No merchant ${change.merchantId}`, 'pay.merchant_not_found');
        }

        if (merchant.status === change.to) {
          return { changed: false, event: null };
        }

        await tx`
          UPDATE pay.merchants
             SET status = ${change.to}::pay.merchant_status, updated_at = now()
           WHERE id = ${change.merchantId}
        `;

        const [row] = await tx<StatusEventRow[]>`
          INSERT INTO pay.merchant_status_events (merchant_id, from_status, to_status, reason, actor_id, actor_scope)
          VALUES (
            ${change.merchantId},
            ${merchant.status}::pay.merchant_status,
            ${change.to}::pay.merchant_status,
            ${reason},
            ${change.actorId},
            ${change.actorScope}
          )
          RETURNING id, seq, merchant_id, from_status, to_status, reason, actor_id, actor_scope, created_at
        `;

        if (!row) {
          throw new MerchantStateError(
            `Merchant ${change.merchantId} status changed but the history row was not returned. The change has been rolled back.`,
            'pay.merchant_status_history_not_written',
          );
        }

        return { changed: true, event: toEvent(row) };
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  async history(merchantId: string, limit?: number): Promise<MerchantStatusEventRecord[]> {
    const page = assertMerchantStateHistoryLimit(limit);
    const rows = await this.sql<StatusEventRow[]>`
      SELECT id, seq, merchant_id, from_status, to_status, reason, actor_id, actor_scope, created_at
        FROM pay.merchant_status_events
       WHERE merchant_id = ${merchantId}
       ORDER BY seq DESC
       LIMIT ${page}
    `;
    return rows.map(toEvent);
  }

  async currentStatus(merchantId: string): Promise<MerchantStatus> {
    const [row] = await this.sql<Array<{ status: MerchantStatus }>>`
      SELECT status FROM pay.merchants WHERE id = ${merchantId}
    `;
    if (!row) throw new MerchantStateError(`No merchant ${merchantId}`, 'pay.merchant_not_found');
    return row.status;
  }
}
