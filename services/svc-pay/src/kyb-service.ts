import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import { kybBindingMatches, loadKybDecisionBinding, type KybDecisionBinding } from './kyb-decision-binding.js';
import { assertCategoryApprovable } from './onboarding-policy/category.js';
import { PayError } from './payment-service/internal.js';

export class KybError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'KybError';
  }
}

export function assertKybHistoryLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new KybError(
      'kyb.history page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
      'pay.kyb_history_limit_unset',
    );
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new KybError(
      'kyb.history page size is unset. Blank refuses — never 50. Pass a positive integer (50 is allowed if explicit).',
      'pay.kyb_history_limit_unset',
    );
  }
  return Math.min(200, n);
}

export type KybStatus = 'none' | 'pending' | 'approved' | 'rejected';

export const KYB_STATUSES: readonly KybStatus[] = ['none', 'pending', 'approved', 'rejected'];

export interface KybEventRecord {
  id: string;
  seq: string;
  merchantId: string;
  fromStatus: KybStatus;
  toStatus: KybStatus;
  kybRef: string | null;
  reason: string;
  actorId: string;
  actorScope: string;
  createdAt: Date;
}

interface KybEventRow {
  id: string;
  seq: string;
  merchant_id: string;
  from_status: KybStatus;
  to_status: KybStatus;
  kyb_ref: string | null;
  reason: string;
  actor_id: string;
  actor_scope: string;
  created_at: Date;
}

interface MerchantKybRow {
  id: string;
  kyb_status: KybStatus;
  kyb_ref: string | null;
  mode: 'gateway' | 'psp' | 'payfac';
}

function toEvent(row: KybEventRow): KybEventRecord {
  return {
    id: row.id,
    seq: String(row.seq),
    merchantId: row.merchant_id,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    kybRef: row.kyb_ref,
    reason: row.reason,
    actorId: row.actor_id,
    actorScope: row.actor_scope,
    createdAt: row.created_at,
  };
}

function requireReason(reason: string, code: string): string {
  const trimmed = reason.trim();
  if (trimmed.length === 0) {
    throw new KybError(
      'A KYB transition requires a reason. "Why was this merchant approved or rejected" must be answerable from the database.',
      code,
    );
  }
  return trimmed;
}

export class KybService {
  constructor(private readonly sql: Sql) {}

  async submit(input: {
    merchantId: string;
    kybRef: string;
    actorId: string;
    actorScope: string;
    reason?: string;
    beforeWrite?: (tx: Queryable) => Promise<void>;
  }): Promise<{ changed: boolean; kybStatus: KybStatus; kybRef: string; event: KybEventRecord | null }> {
    const ref = input.kybRef.trim();
    if (!ref || ref.length > 128) {
      throw new KybError('kybRef must be 1–128 characters', 'pay.kyb_invalid');
    }
    const reason = requireReason(input.reason ?? 'merchant submitted KYB dossier', 'pay.kyb_reason_required');

    return transaction(
      this.sql,
      async (tx) => {
        const [merchant] = await tx<MerchantKybRow[]>`
          SELECT id, kyb_status, kyb_ref, mode FROM pay.merchants WHERE id = ${input.merchantId} FOR UPDATE
        `;
        if (!merchant) {
          throw new KybError(`No merchant ${input.merchantId}`, 'pay.merchant_not_found');
        }
        if (merchant.kyb_status === 'pending' || merchant.kyb_status === 'approved') {
          throw new KybError(`Merchant KYB is already ${merchant.kyb_status}`, 'pay.kyb_invalid', {
            kybStatus: merchant.kyb_status,
          });
        }

        if (input.beforeWrite) await input.beforeWrite(tx);

        const [updated] = await tx<Array<{ id: string }>>`
          UPDATE pay.merchants
             SET kyb_status = 'pending', kyb_ref = ${ref}, updated_at = now()
           WHERE id = ${input.merchantId}
             AND kyb_status IN ('none'::pay.kyb_status, 'rejected'::pay.kyb_status)
           RETURNING id
        `;
        if (!updated) {
          throw new KybError(`Merchant KYB is already ${merchant.kyb_status}`, 'pay.kyb_invalid', {
            kybStatus: merchant.kyb_status,
          });
        }

        const [row] = await tx<KybEventRow[]>`
          INSERT INTO pay.merchant_kyb_events (
            merchant_id, from_status, to_status, kyb_ref, reason, actor_id, actor_scope
          ) VALUES (
            ${input.merchantId},
            ${merchant.kyb_status}::pay.kyb_status,
            'pending'::pay.kyb_status,
            ${ref},
            ${reason},
            ${input.actorId},
            ${input.actorScope}
          )
          RETURNING id, seq, merchant_id, from_status, to_status, kyb_ref, reason, actor_id, actor_scope, created_at
        `;
        if (!row) {
          throw new KybError(
            `Merchant ${input.merchantId} KYB submitted but the history row was not returned. Rolled back.`,
            'pay.kyb_history_not_written',
          );
        }

        return { changed: true, kybStatus: 'pending' as const, kybRef: ref, event: toEvent(row) };
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  async decisionBinding(merchantId: string): Promise<KybDecisionBinding | null> {
    return loadKybDecisionBinding(this.sql, merchantId);
  }

  async decide(input: {
    merchantId: string;
    decision: 'approved' | 'rejected';
    reason: string;
    actorId: string;
    actorScope: string;
    identityHash: string;
    beforeWrite?: () => Promise<void>;
  }): Promise<{ changed: boolean; kybStatus: KybStatus; event: KybEventRecord | null }> {
    const reason = requireReason(input.reason, 'pay.kyb_reason_required');
    if (reason.length < 3) {
      throw new KybError('KYB decide reason must be at least 3 characters', 'pay.kyb_reason_required');
    }

    return transaction(
      this.sql,
      async (tx) => {
        const [merchant] = await tx<MerchantKybRow[]>`
          SELECT id, kyb_status, kyb_ref, mode FROM pay.merchants WHERE id = ${input.merchantId} FOR UPDATE
        `;
        if (!merchant) {
          throw new KybError(`No merchant ${input.merchantId}`, 'pay.merchant_not_found');
        }
        if (merchant.kyb_status !== 'pending') {
          throw new KybError(`Merchant KYB must be pending to decide (is ${merchant.kyb_status})`, 'pay.kyb_invalid', {
            kybStatus: merchant.kyb_status,
          });
        }
        const live = await loadKybDecisionBinding(tx, input.merchantId);
        if (!live || !input.identityHash || !kybBindingMatches(live, { identityHash: input.identityHash })) {
          throw new KybError('KYB decision was reviewed against a different merchant identity', 'pay.kyb_identity_changed');
        }
        if (input.decision === 'approved') {
          try {
            await assertCategoryApprovable(tx, input.merchantId);
          } catch (err) {
            if (err instanceof PayError) throw new KybError(err.message, err.code, err.detail);
            throw err;
          }
        }
        if (input.beforeWrite) await input.beforeWrite();

        const [updated] = await tx<Array<{ id: string }>>`
          UPDATE pay.merchants
             SET kyb_status = ${input.decision}::pay.kyb_status, updated_at = now()
           WHERE id = ${input.merchantId}
             AND kyb_status = 'pending'::pay.kyb_status
           RETURNING id
        `;
        if (!updated) {
          throw new KybError(`Merchant KYB must be pending to decide (is ${merchant.kyb_status})`, 'pay.kyb_invalid', {
            kybStatus: merchant.kyb_status,
          });
        }

        const [row] = await tx<KybEventRow[]>`
          INSERT INTO pay.merchant_kyb_events (
            merchant_id, from_status, to_status, kyb_ref, reason, actor_id, actor_scope
          ) VALUES (
            ${input.merchantId},
            ${merchant.kyb_status}::pay.kyb_status,
            ${input.decision}::pay.kyb_status,
            ${merchant.kyb_ref},
            ${reason},
            ${input.actorId},
            ${input.actorScope}
          )
          RETURNING id, seq, merchant_id, from_status, to_status, kyb_ref, reason, actor_id, actor_scope, created_at
        `;
        if (!row) {
          throw new KybError(
            `Merchant ${input.merchantId} KYB decided but the history row was not returned. Rolled back.`,
            'pay.kyb_history_not_written',
          );
        }

        return { changed: true, kybStatus: input.decision, event: toEvent(row) };
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  async history(merchantId: string, limit?: number): Promise<KybEventRecord[]> {
    const page = assertKybHistoryLimit(limit);
    const rows = await this.sql<KybEventRow[]>`
      SELECT id, seq, merchant_id, from_status, to_status, kyb_ref, reason, actor_id, actor_scope, created_at
        FROM pay.merchant_kyb_events
       WHERE merchant_id = ${merchantId}
       ORDER BY seq DESC
       LIMIT ${page}
    `;
    return rows.map(toEvent);
  }

  async currentStatus(merchantId: string): Promise<{ kybStatus: KybStatus; kybRef: string | null; mode: MerchantKybRow['mode'] }> {
    const [row] = await this.sql<MerchantKybRow[]>`
      SELECT id, kyb_status, kyb_ref, mode FROM pay.merchants WHERE id = ${merchantId}
    `;
    if (!row) throw new KybError(`No merchant ${merchantId}`, 'pay.merchant_not_found');
    return { kybStatus: row.kyb_status, kybRef: row.kyb_ref, mode: row.mode };
  }
}
