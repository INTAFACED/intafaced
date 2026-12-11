import type { Sql } from 'postgres';
import { assertCollectionMethodAvailable, collectionMethodOf, type CollectionMethod } from './merchant-disp-bill-rep-collection-method.js';
import { transaction, type Queryable } from '@intafaced/db';
import { fingerprintRequest } from '../rest-idempotency.js';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import {
  PayError,
  assertCycleListLimit,
  assertDueSubscriptionsBatchLimit,
  assertExecutionListLimit,
  assertMandateListLimit,
  assertSubscriptionListLimit,
} from '../payment-service.js';
import { encodeListCursor, ListQueryError, parseListFilters } from '../list-page.js';
import { merchantKybMoneyGateRefusal, type MerchantKybStatus } from '../merchant-kyb-money-gate.js';
import type { ValueMovementPolicy } from '../rails/posture.js';
import { CADENCES, occurrenceStart, type Cadence } from './schedule.js';
import { subscriptionPrice } from './subscription-price.js';
import {
  MAX_ATTEMPTS_PER_CYCLE,
  assertWithinMandateCeiling,
  assertWithinMandateWindow,
  chargeIdempotencyKey,
  invoiceExpiredAt,
  isHardDecline,
  lastAuthorisedOccurrence,
  occurrenceDueAt,
  planChargeCycle,
  projectReAnchor,
  resolveSubscriptionFeeBps,
  retryDueAt,
  type CycleFrame,
  type LastCycle,
  type StallReason,
} from './charge-cycle.js';
import {
  assertChargeTracesToMandate,
  assertPrechargeNotifyUnpublished,
  mandateChargeDisposition,
  normaliseSubscriptionPath,
  recordPreChargeNotifyAttempt,
  SUBSCRIPTION_PATHS,
  type SubscriptionPath,
  type SubscriptionPreChargeNotify,
} from './mandate-product.js';

export { normaliseSubscriptionPath, SUBSCRIPTION_PATHS, type SubscriptionPath };

const SUBSCRIPTION_CREATE_KEY_MAX = 255;

function subscriptionCreateKey(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const key = raw.trim();
  if (!key || key.length > SUBSCRIPTION_CREATE_KEY_MAX) {
    throw new PayError('Idempotency-Key must be 1 to 255 characters. Nothing was written.', 'pay.idempotency_required');
  }
  return key;
}

function subscriptionCreateFingerprint(
  mandate: {
    readonly id: string;
    readonly merchantId: string;
    readonly customerId: string;
    readonly assetId: string;
    readonly amount: Amount;
    readonly ceiling: Amount | null;
    readonly cadence: Cadence;
  },
  path: string | undefined,
  priceId: string | undefined,
): string {
  return fingerprintRequest('POST', 'subscription.create', {
    mandateId: mandate.id.toLowerCase(),
    merchantId: mandate.merchantId.toLowerCase(),
    customerId: mandate.customerId,
    assetId: mandate.assetId,
    amount: formatAmount(mandate.amount),
    ceiling: mandate.ceiling === null ? null : formatAmount(mandate.ceiling),
    cadence: mandate.cadence,
    path: normaliseSubscriptionPath(path),
    ...(priceId ? { priceId: priceId.toLowerCase() } : {}),
  });
}

function openMandateIndexViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const row = err as { code?: string; constraint_name?: string };
  return row.code === '23505' && row.constraint_name === 'subscriptions_one_open_per_mandate_uq';
}

export type MandateStatus = 'active' | 'cancelled' | 'expired';
export type SubscriptionStatus = 'active' | 'paused' | 'cancelled' | 'completed';

export interface MandateRecord {
  id: string;
  merchantId: string;
  customerId: string;
  assetId: string;
  amount: Amount;
  ceiling: Amount | null;
  cadence: Cadence;
  startsAt: Date;
  endsAt: Date | null;
  railAdapter: string | null;
  railMandateRef: string | null;
  status: MandateStatus;
  cancelledAt: Date | null;
  createdAt: Date;
}

export interface SubscriptionRecord {
  id: string;
  mandateId: string;
  merchantId: string;
  customerId: string;
  nextRunAt: Date;
  status: SubscriptionStatus;
  cancelledAt: Date | null;
  path: string;
  createdAt: Date;
  anchorAt: Date | null;
  anchorOccurrence: number;
  pausedAt: Date | null;
  resumedAt: Date | null;
  stalledAt: Date | null;
  stallReason: StallReason | null;
  priceId: string | null;
}

export interface CycleRecord {
  occurrence: number;
  amount: Amount;
  status: 'pending' | 'invoiced' | 'settled' | 'rejected' | 'skipped';
  idempotencyKey: string | null;
  attemptCount: number;
  rejectionCode: string | null;
  paymentId: string | null;
  exhaustedAt: Date | null;
  settledAt: Date | null;
  lastAttemptAt: Date | null;
  notifyStatus: 'attempted' | 'skipped_unwired' | 'failed' | null;
  notifyCode: string | null;
}

export type ExecutionStatus = CycleRecord['status'];
export interface ExecutionRecord {
  id: string;
  subscriptionId: string;
  occurrence: number;
  amount: Amount;
  status: ExecutionStatus;
  paymentId: string | null;
  rejectionCode: string | null;
  attemptedAt: Date;
  settledAt: Date | null;
  createdAt: Date;
  notifyStatus: CycleRecord['notifyStatus'];
  notifyCode: string | null;
}

interface MandateRow {
  id: string;
  merchant_id: string;
  customer_id: string;
  asset_id: string;
  amount: string;
  ceiling: string | null;
  cadence: Cadence;
  starts_at: Date;
  ends_at: Date | null;
  rail_adapter: string | null;
  rail_mandate_ref: string | null;
  status: MandateStatus;
  cancelled_at: Date | null;
  created_at: Date;
}

interface SubRow {
  id: string;
  mandate_id: string;
  merchant_id: string;
  customer_id: string;
  next_run_at: Date;
  status: SubscriptionStatus;
  cancelled_at: Date | null;
  path: string;
  created_at: Date;
  anchor_at: Date | null;
  anchor_occurrence: number;
  paused_at: Date | null;
  resumed_at: Date | null;
  stalled_at: Date | null;
  stall_reason: StallReason | null;
  price_id?: string | null;
}

interface CycleRow {
  occurrence: number;
  amount: string;
  status: CycleRecord['status'];
  idempotency_key: string | null;
  attempt_count: number;
  rejection_code: string | null;
  payment_id: string | null;
  exhausted_at: Date | null;
  settled_at: Date | null;
  last_attempt_at: Date | null;
  notify_status: CycleRecord['notifyStatus'];
  notify_code: string | null;
}

function toMandate(r: MandateRow): MandateRecord {
  return {
    id: r.id,
    merchantId: r.merchant_id,
    customerId: r.customer_id,
    assetId: r.asset_id,
    amount: parseAmount(r.amount),
    ceiling: r.ceiling === null ? null : parseAmount(r.ceiling),
    cadence: r.cadence,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    railAdapter: r.rail_adapter,
    railMandateRef: r.rail_mandate_ref,
    status: r.status,
    cancelledAt: r.cancelled_at,
    createdAt: r.created_at,
  };
}

function toSub(r: SubRow): SubscriptionRecord {
  return {
    id: r.id,
    mandateId: r.mandate_id,
    merchantId: r.merchant_id,
    customerId: r.customer_id,
    nextRunAt: r.next_run_at,
    status: r.status,
    cancelledAt: r.cancelled_at,
    path: r.path,
    createdAt: r.created_at,
    anchorAt: r.anchor_at,
    anchorOccurrence: Number(r.anchor_occurrence ?? 0),
    pausedAt: r.paused_at,
    resumedAt: r.resumed_at,
    stalledAt: r.stalled_at,
    stallReason: r.stall_reason,
    priceId: r.price_id ?? null,
  };
}

function toCycle(r: CycleRow): CycleRecord {
  return {
    occurrence: Number(r.occurrence),
    amount: parseAmount(r.amount),
    status: r.status,
    idempotencyKey: r.idempotency_key,
    attemptCount: Number(r.attempt_count ?? 1),
    rejectionCode: r.rejection_code,
    paymentId: r.payment_id,
    exhaustedAt: r.exhausted_at,
    settledAt: r.settled_at,
    lastAttemptAt: r.last_attempt_at,
    notifyStatus: r.notify_status ?? null,
    notifyCode: r.notify_code ?? null,
  };
}

export function assertMandateTermsUnchanged(
  existing: { amount: Amount; ceiling: Amount | null },
  proposed: { amount: Amount; ceiling: Amount | null },
): void {
  if (proposed.amount !== existing.amount) {
    throw new PayError(
      'Raising or changing the authorised amount requires a new mandate (re-consent)',
      'pay.subscription_reconsent_required',
    );
  }
  if (proposed.ceiling !== existing.ceiling) {
    throw new PayError('Changing the authorised ceiling requires a new mandate (re-consent)', 'pay.subscription_reconsent_required');
  }
}

export type SubscriptionInvoiceOpener = (input: {
  merchantId: string;
  customerId: string;
  amount: Amount;
  assetId: string;
  subscriptionId: string;
  occurrence: number;
  idempotencyKey: string;
}) => Promise<{ paymentId: string }>;

export type MerchantFeeBpsResolver = (merchantId: string) => Promise<number | undefined>;

export interface SubscriptionServiceOptions {
  readonly defaultFeeBps?: number | null;
  readonly resolveMerchantFeeBps?: MerchantFeeBpsResolver;
  readonly valueMovement?: ValueMovementPolicy;
  readonly notifyPreCharge?: SubscriptionPreChargeNotify;
}

export type FiringOutcome = 'invoiced' | 'rejected' | 'already-fired' | 'skipped';

export type CycleOutcome =
  'invoiced' | 'settled' | 'rejected' | 'retried' | 'blocked' | 'stalled' | 'completed' | 'idle' | 'already-fired' | 'skipped';

export interface RunReport {
  examined: number;
  fired: number;
  retried: number;
  stalled: number;
  outcomes: Array<{
    subscriptionId: string;
    occurrence: number | null;
    outcome: CycleOutcome;
    rejectionCode?: string;
    stallReason?: StallReason;
    noticeCode?: string;
    notifyStatus?: 'attempted' | 'skipped_unwired' | 'failed';
    idempotencyKey?: string;
    lateIntervals?: number;
  }>;
}

export class SubscriptionService {
  private readonly defaultFeeBps: number | null | undefined;
  private readonly resolveMerchantFeeBps: MerchantFeeBpsResolver | undefined;
  private readonly valueMovement: ValueMovementPolicy;
  private readonly notifyPreCharge: SubscriptionPreChargeNotify | undefined;

  constructor(
    private readonly sql: Sql,
    private readonly now: () => Date = () => new Date(),
    private readonly openInvoice?: SubscriptionInvoiceOpener,
    options: SubscriptionServiceOptions = {},
  ) {
    this.defaultFeeBps = options.defaultFeeBps;
    this.resolveMerchantFeeBps = options.resolveMerchantFeeBps;
    this.valueMovement = options.valueMovement ?? 'allow-sandbox';
    this.notifyPreCharge = options.notifyPreCharge;
  }

  async createMandate(input: {
    merchantId: string;
    customerId: string;
    assetId: string;
    amount: Amount;
    ceiling?: Amount | null;
    cadence: Cadence;
    startsAt: Date;
    endsAt?: Date | null;
    railAdapter?: string | null;
    railMandateRef?: string | null;
    path?: string;
  }): Promise<MandateRecord> {
    if (input.amount <= 0n) throw new PayError('Mandate amount must be positive', 'pay.invalid_amount');
    if (!CADENCES.includes(input.cadence)) {
      throw new PayError(`Unknown cadence ${input.cadence}`, 'pay.subscription_invalid');
    }
    const ceiling = input.ceiling ?? null;
    if (ceiling !== null && ceiling < input.amount) {
      throw new PayError('Mandate ceiling must be >= amount', 'pay.subscription_invalid');
    }
    const endsAt = input.endsAt ?? null;
    if (endsAt !== null && endsAt.getTime() <= input.startsAt.getTime()) {
      throw new PayError('Mandate endsAt must be after startsAt', 'pay.subscription_invalid');
    }

    const m = await this.requireMerchant(input.merchantId);
    this.assertMerchantMayOpenMoney(m);

    const rows = await this.sql<MandateRow[]>`
      INSERT INTO pay.subscription_mandates (
        merchant_id, customer_id, asset_id, amount, ceiling, cadence,
        starts_at, ends_at, rail_adapter, rail_mandate_ref, status
      ) VALUES (
        ${input.merchantId}, ${input.customerId}, ${input.assetId},
        ${formatAmount(input.amount)}::numeric,
        ${ceiling === null ? null : formatAmount(ceiling)}::numeric,
        ${input.cadence},
        ${input.startsAt}, ${endsAt},
        ${input.railAdapter ?? null}, ${input.railMandateRef ?? null},
        'active'
      )
      RETURNING id, merchant_id, customer_id, asset_id, amount::text, ceiling::text,
                cadence, starts_at, ends_at, rail_adapter, rail_mandate_ref,
                status, cancelled_at, created_at
    `;
    return toMandate(rows[0]!);
  }

  async getMandate(mandateId: string): Promise<MandateRecord> {
    const rows = await this.sql<MandateRow[]>`
      SELECT id, merchant_id, customer_id, asset_id, amount::text, ceiling::text,
             cadence, starts_at, ends_at, rail_adapter, rail_mandate_ref,
             status, cancelled_at, created_at
        FROM pay.subscription_mandates WHERE id = ${mandateId}
    `;
    const row = rows[0];
    if (!row) throw new PayError(`Mandate ${mandateId} not found`, 'pay.mandate_not_found');
    return toMandate(row);
  }

  async createSubscription(input: {
    mandateId: string;
    path?: string;
    idempotencyKey?: string;
    priceId?: string;
  }): Promise<SubscriptionRecord> {
    const idempotencyKey = subscriptionCreateKey(input.idempotencyKey);

    return transaction(this.sql, async (tx) => {
      const lockedRows = await tx<MandateRow[]>`
        SELECT id, merchant_id, customer_id, asset_id, amount::text, ceiling::text,
               cadence, starts_at, ends_at, rail_adapter, rail_mandate_ref,
               status, cancelled_at, created_at
          FROM pay.subscription_mandates
         WHERE id = ${input.mandateId}
         FOR UPDATE
      `;
      const lockedRow = lockedRows[0];
      if (!lockedRow) throw new PayError(`Mandate ${input.mandateId} not found`, 'pay.mandate_not_found');
      const mandate = toMandate(lockedRow);
      const fingerprint = subscriptionCreateFingerprint(mandate, input.path, input.priceId);

      if (idempotencyKey) {
        const claimed = await tx<Array<{ idempotency_key: string }>>`
          INSERT INTO pay.subscription_create_idempotency (
            merchant_id, idempotency_key, request_fingerprint
          ) VALUES (
            ${mandate.merchantId}, ${idempotencyKey}, ${fingerprint}
          )
          ON CONFLICT DO NOTHING
          RETURNING idempotency_key
        `;
        if (claimed.length === 0) {
          const prior = await tx<Array<{ request_fingerprint: string; subscription_id: string | null }>>`
            SELECT request_fingerprint, subscription_id
              FROM pay.subscription_create_idempotency
             WHERE merchant_id = ${mandate.merchantId}
               AND idempotency_key = ${idempotencyKey}
          `;
          const row = prior[0];
          if (!row || row.request_fingerprint !== fingerprint) {
            throw new PayError('Idempotency-Key was already used with a different request body', 'pay.idempotency_conflict');
          }
          if (!row.subscription_id) {
            throw new PayError('Subscription create idempotency claim has no subscription', 'pay.subscription_invalid');
          }
          const existing = await this.readSubscription(tx, row.subscription_id);
          if (
            existing.merchantId !== mandate.merchantId ||
            existing.customerId !== mandate.customerId ||
            existing.mandateId !== mandate.id
          ) {
            throw new PayError('Idempotency-Key was already used with a different request body', 'pay.idempotency_conflict');
          }
          return existing;
        }
      }

      if (mandate.status !== 'active') {
        throw new PayError(`Mandate ${mandate.id} is ${mandate.status}`, 'pay.mandate_inactive');
      }
      this.assertMerchantMayOpenMoney(await this.requireMerchant(mandate.merchantId, tx));

      const open = await tx<Array<{ id: string }>>`
        SELECT id
          FROM pay.subscriptions
         WHERE mandate_id = ${mandate.id}
           AND status IN ('active', 'paused')
         LIMIT 1
      `;
      if (open[0]) {
        throw new PayError(`Mandate ${mandate.id} already has an open subscription`, 'pay.subscription_mandate_open');
      }

      if (input.priceId) await subscriptionPrice(tx, mandate.merchantId, input.priceId, mandate);

      const nextRunAt = occurrenceStart(mandate.startsAt, mandate.cadence, 0);
      const path = normaliseSubscriptionPath(input.path);
      let rows: SubRow[];
      try {
        rows = await tx<SubRow[]>`
          INSERT INTO pay.subscriptions (
            mandate_id, merchant_id, customer_id, next_run_at, status, path, price_id
          ) VALUES (
            ${mandate.id}, ${mandate.merchantId}, ${mandate.customerId},
            ${nextRunAt}, 'active', ${path}, ${input.priceId ?? null}
          )
          RETURNING id, mandate_id, merchant_id, customer_id, next_run_at, status,
                    cancelled_at, path, created_at, anchor_at, anchor_occurrence,
                    paused_at, resumed_at, stalled_at, stall_reason, price_id
        `;
      } catch (err) {
        if (openMandateIndexViolation(err)) {
          throw new PayError(`Mandate ${mandate.id} already has an open subscription`, 'pay.subscription_mandate_open');
        }
        throw err;
      }
      const created = toSub(rows[0]!);
      if (idempotencyKey) {
        const pointed = await tx`
          UPDATE pay.subscription_create_idempotency
             SET subscription_id = ${created.id}
           WHERE merchant_id = ${mandate.merchantId}
             AND idempotency_key = ${idempotencyKey}
             AND subscription_id IS NULL
        `;
        if (pointed.count !== 1) {
          throw new PayError('Subscription create idempotency claim was not stored', 'pay.subscription_invalid');
        }
      }
      return created;
    });
  }

  async getSubscription(subscriptionId: string): Promise<SubscriptionRecord> {
    return this.readSubscription(this.sql, subscriptionId);
  }

  private async readSubscription(sql: Queryable, subscriptionId: string): Promise<SubscriptionRecord> {
    const rows = await sql<SubRow[]>`
      SELECT id, mandate_id, merchant_id, customer_id, next_run_at, status,
                cancelled_at, path, created_at, anchor_at, anchor_occurrence,
                paused_at, resumed_at, stalled_at, stall_reason, price_id
        FROM pay.subscriptions WHERE id = ${subscriptionId}
    `;
    const row = rows[0];
    if (!row) throw new PayError(`Subscription ${subscriptionId} not found`, 'pay.subscription_not_found');
    return toSub(row);
  }

  async listMandates(
    merchantId: string,
    options: { status?: MandateStatus; limit?: number; cursor?: string; search?: string; from?: string; to?: string } = {},
  ): Promise<{ items: MandateRecord[]; nextCursor: string | null }> {
    await this.requireMerchant(merchantId);
    const limit = assertMandateListLimit(options.limit);
    const filters = subscriptionListFilters(options);
    const cursorAt = filters.cursor?.createdAtCursor ?? null;
    const cursorId = filters.cursor?.id ?? null;
    const rows = await this.sql<Array<MandateRow & { created_at_cursor: string }>>`
      SELECT id, merchant_id, customer_id, asset_id, amount::text, ceiling::text,
             cadence, starts_at, ends_at, rail_adapter, rail_mandate_ref,
             status, cancelled_at, created_at,
             to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor
        FROM pay.subscription_mandates
       WHERE merchant_id = ${merchantId}
         AND (${options.status ?? null}::text IS NULL OR status = ${options.status ?? null})
         AND (${filters.assetId}::text IS NULL OR asset_id = ${filters.assetId})
         AND (${filters.from}::timestamptz IS NULL OR created_at >= ${filters.from})
         AND (${filters.to}::timestamptz IS NULL OR created_at < ${filters.to})
         AND (${filters.search}::text IS NULL OR id::text = lower(${filters.search}) OR customer_id = ${filters.search})
         AND (${cursorAt}::text IS NULL OR (created_at, id) < ((${cursorAt}::text)::timestamptz, ${cursorId}::uuid))
       ORDER BY created_at DESC, id DESC
       LIMIT ${limit + 1}
    `;
    return subscriptionPage(rows, limit, toMandate);
  }

  async listSubscriptions(
    merchantId: string,
    options: { status?: SubscriptionStatus; limit?: number; cursor?: string; search?: string; from?: string; to?: string } = {},
  ): Promise<{ items: SubscriptionRecord[]; nextCursor: string | null }> {
    await this.requireMerchant(merchantId);
    const limit = assertSubscriptionListLimit(options.limit);
    const filters = subscriptionListFilters(options);
    const cursorAt = filters.cursor?.createdAtCursor ?? null;
    const cursorId = filters.cursor?.id ?? null;
    const rows = await this.sql<Array<SubRow & { created_at_cursor: string }>>`
      SELECT id, mandate_id, merchant_id, customer_id, next_run_at, status,
             cancelled_at, path, created_at, anchor_at, anchor_occurrence,
             paused_at, resumed_at, stalled_at, stall_reason, price_id,
             to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor
        FROM pay.subscriptions
       WHERE merchant_id = ${merchantId}
         AND (${options.status ?? null}::text IS NULL OR status = ${options.status ?? null})
         AND (${filters.from}::timestamptz IS NULL OR created_at >= ${filters.from})
         AND (${filters.to}::timestamptz IS NULL OR created_at < ${filters.to})
         AND (${filters.search}::text IS NULL OR id::text = lower(${filters.search}) OR customer_id = ${filters.search} OR mandate_id::text = lower(${filters.search}))
         AND (${cursorAt}::text IS NULL OR (created_at, id) < ((${cursorAt}::text)::timestamptz, ${cursorId}::uuid))
       ORDER BY created_at DESC, id DESC
       LIMIT ${limit + 1}
    `;
    return subscriptionPage(rows, limit, toSub);
  }

  async listCycles(subscriptionId: string, options: { limit?: number } = {}): Promise<CycleRecord[]> {
    const limit = assertCycleListLimit(options.limit);
    const rows = await this.sql<CycleRow[]>`
      SELECT occurrence, amount::text, status, idempotency_key, attempt_count,
             rejection_code, payment_id, exhausted_at, settled_at, last_attempt_at,
             notify_status, notify_code
        FROM pay.subscription_executions
       WHERE subscription_id = ${subscriptionId}
       ORDER BY occurrence ASC
       LIMIT ${limit}
    `;
    return rows.map(toCycle);
  }

  async cancelSubscription(subscriptionId: string): Promise<SubscriptionRecord> {
    const existing = await this.getSubscription(subscriptionId);
    if (existing.status === 'cancelled') return existing;

    const at = this.now();
    const rows = await this.sql<SubRow[]>`
      UPDATE pay.subscriptions
         SET status = 'cancelled', cancelled_at = ${at}, updated_at = ${at},
             stall_reason = NULL, stalled_at = NULL
       WHERE id = ${subscriptionId}
      RETURNING id, mandate_id, merchant_id, customer_id, next_run_at, status,
                cancelled_at, path, created_at, anchor_at, anchor_occurrence,
                paused_at, resumed_at, stalled_at, stall_reason, price_id
    `;
    return toSub(rows[0]!);
  }

  async cancelMandate(mandateId: string): Promise<MandateRecord> {
    const existing = await this.getMandate(mandateId);
    if (existing.status === 'cancelled') return existing;

    const at = this.now();
    const rows = await this.sql<MandateRow[]>`
      UPDATE pay.subscription_mandates
         SET status = 'cancelled', cancelled_at = ${at}, updated_at = ${at}
       WHERE id = ${mandateId}
      RETURNING id, merchant_id, customer_id, asset_id, amount::text, ceiling::text,
                cadence, starts_at, ends_at, rail_adapter, rail_mandate_ref,
                status, cancelled_at, created_at
    `;
    const row = rows[0];
    if (!row) throw new PayError(`Mandate ${mandateId} not found`, 'pay.mandate_not_found');
    const mandate = toMandate(row);

    await this.sql`
      UPDATE pay.subscriptions
         SET status = 'cancelled', cancelled_at = ${at}, updated_at = ${at},
             stall_reason = NULL, stalled_at = NULL
       WHERE mandate_id = ${mandateId} AND status IN ('active', 'paused')
    `;

    return mandate;
  }

  async listExecutions(subscriptionId: string, options: { limit?: number } = {}): Promise<ExecutionRecord[]> {
    await this.getSubscription(subscriptionId);
    const limit = assertExecutionListLimit(options.limit);
    const rows = await this.sql<
      Array<{
        id: string;
        subscription_id: string;
        occurrence: number;
        amount: string;
        status: ExecutionStatus;
        payment_id: string | null;
        rejection_code: string | null;
        attempted_at: Date;
        settled_at: Date | null;
        created_at: Date;
        notify_status: CycleRecord['notifyStatus'];
        notify_code: string | null;
      }>
    >`
      SELECT id, subscription_id, occurrence, amount::text, status,
             payment_id, rejection_code,
             COALESCE(last_attempt_at, attempted_at) AS attempted_at,
             settled_at, created_at, notify_status, notify_code
        FROM pay.subscription_executions
       WHERE subscription_id = ${subscriptionId}
       ORDER BY occurrence DESC
       LIMIT ${limit}
    `;
    return rows.map((r) => ({
      id: r.id,
      subscriptionId: r.subscription_id,
      occurrence: Number(r.occurrence),
      amount: parseAmount(r.amount),
      status: r.status,
      paymentId: r.payment_id,
      rejectionCode: r.rejection_code,
      attemptedAt: r.attempted_at,
      settledAt: r.settled_at,
      createdAt: r.created_at,
      notifyStatus: r.notify_status ?? null,
      notifyCode: r.notify_code ?? null,
    }));
  }

  async setCollectionMethod(subscriptionId: string, method: CollectionMethod): Promise<SubscriptionRecord> {
    assertCollectionMethodAvailable(method);
    const existing = await this.getSubscription(subscriptionId);
    if (existing.status !== 'active' && existing.status !== 'paused') {
      throw new PayError(`Subscription ${subscriptionId} is ${existing.status}`, 'pay.subscription_inactive');
    }
    if (collectionMethodOf(existing.path) === method) return existing;
    this.assertMerchantMayOpenMoney(await this.requireMerchant(existing.merchantId));
    const at = this.now();
    const rows = await this.sql<SubRow[]>`
      UPDATE pay.subscriptions
         SET path = 'crypto_invoice', updated_at = ${at}
       WHERE id = ${subscriptionId} AND status IN ('active', 'paused')
      RETURNING id, mandate_id, merchant_id, customer_id, next_run_at, status,
                cancelled_at, path, created_at, anchor_at, anchor_occurrence,
                paused_at, resumed_at, stalled_at, stall_reason, price_id
    `;
    const row = rows[0];
    if (!row) throw new PayError(`Subscription ${subscriptionId} is no longer open`, 'pay.subscription_inactive');
    return toSub(row);
  }

  async pauseSubscription(subscriptionId: string): Promise<SubscriptionRecord> {
    const existing = await this.getSubscription(subscriptionId);
    if (existing.status === 'paused') return existing;
    if (existing.status !== 'active') {
      throw new PayError(`Subscription ${subscriptionId} is ${existing.status}`, 'pay.subscription_inactive');
    }

    const at = this.now();
    const rows = await this.sql<SubRow[]>`
      UPDATE pay.subscriptions
         SET status = 'paused', paused_at = ${at}, stalled_at = ${at},
             stall_reason = 'operator_pause', updated_at = ${at}
       WHERE id = ${subscriptionId} AND status = 'active'
      RETURNING id, mandate_id, merchant_id, customer_id, next_run_at, status,
                cancelled_at, path, created_at, anchor_at, anchor_occurrence,
                paused_at, resumed_at, stalled_at, stall_reason, price_id
    `;
    const row = rows[0];
    if (!row) return this.getSubscription(subscriptionId);
    return toSub(row);
  }

  async resumeSubscription(subscriptionId: string): Promise<{ subscription: SubscriptionRecord; projectedEnd: Date | null }> {
    const existing = await this.getSubscription(subscriptionId);
    if (existing.status !== 'paused') {
      throw new PayError(`Subscription ${subscriptionId} is ${existing.status}, not paused`, 'pay.subscription_inactive');
    }
    const mandate = await this.getMandate(existing.mandateId);
    if (mandate.status !== 'active') {
      throw new PayError(`Mandate ${mandate.id} is ${mandate.status}`, 'pay.mandate_inactive');
    }

    const at = this.now();
    if (existing.stallReason === 'fee_unpublished') {
      const rows = await this.sql<SubRow[]>`
        UPDATE pay.subscriptions
           SET status = 'active',
               resumed_at = ${at},
               paused_at = NULL,
               stalled_at = NULL,
               stall_reason = NULL,
               updated_at = ${at}
         WHERE id = ${subscriptionId}
           AND status = 'paused'
           AND stall_reason = 'fee_unpublished'
        RETURNING id, mandate_id, merchant_id, customer_id, next_run_at, status,
                  cancelled_at, path, created_at, anchor_at, anchor_occurrence,
                  paused_at, resumed_at, stalled_at, stall_reason, price_id
      `;
      const row = rows[0];
      if (!row) throw new PayError(`Subscription ${subscriptionId} is no longer paused`, 'pay.subscription_inactive');
      return { subscription: toSub(row), projectedEnd: null };
    }

    const frame = this.frameOf(existing, mandate);
    const last = await this.lastCycle(existing.id);
    const nextOccurrence = last === null ? 0 : last.occurrence + 1;

    const projection = projectReAnchor(frame, { at, nextOccurrence });
    if (!projection.fits) {
      throw new PayError(
        `Resuming now would run this subscription to ${projection.projectedEnd?.toISOString()}, past the ${mandate.endsAt?.toISOString()} ` +
          `its mandate authorises. ${projection.remaining} period(s) are still owed. Create a new mandate to extend — ` +
          `the schedule will not be compressed to fit and periods will not be dropped.`,
        'pay.subscription_resume_exceeds_mandate',
      );
    }

    const rows = await this.sql<SubRow[]>`
      UPDATE pay.subscriptions
         SET status = 'active',
             anchor_at = ${at},
             anchor_occurrence = ${nextOccurrence},
             next_run_at = ${at},
             resumed_at = ${at},
             paused_at = NULL,
             stalled_at = NULL,
             stall_reason = NULL,
             updated_at = ${at}
       WHERE id = ${subscriptionId} AND status = 'paused'
      RETURNING id, mandate_id, merchant_id, customer_id, next_run_at, status,
                cancelled_at, path, created_at, anchor_at, anchor_occurrence,
                paused_at, resumed_at, stalled_at, stall_reason, price_id
    `;
    const row = rows[0];
    if (!row) throw new PayError(`Subscription ${subscriptionId} is no longer paused`, 'pay.subscription_inactive');
    return { subscription: toSub(row), projectedEnd: projection.projectedEnd };
  }

  proposeMandateAmountChange(mandate: MandateRecord, proposed: { amount: Amount; ceiling?: Amount | null }): never {
    assertMandateTermsUnchanged(
      { amount: mandate.amount, ceiling: mandate.ceiling },
      { amount: proposed.amount, ceiling: proposed.ceiling ?? null },
    );
    throw new PayError('Mandate terms are unchanged; nothing to re-consent', 'pay.subscription_invalid');
  }

  async runDueSubscriptions(options: { now?: Date; limit?: number } = {}): Promise<RunReport> {
    const now = options.now ?? this.now();
    const limit = assertDueSubscriptionsBatchLimit(options.limit);

    const due = await this.sql<SubRow[]>`
      SELECT id, mandate_id, merchant_id, customer_id, next_run_at, status,
                cancelled_at, path, created_at, anchor_at, anchor_occurrence,
                paused_at, resumed_at, stalled_at, stall_reason, price_id
        FROM pay.subscriptions
       WHERE status = 'active' AND next_run_at <= ${now}
       ORDER BY next_run_at ASC
       LIMIT ${limit}
    `;

    const report: RunReport = { examined: due.length, fired: 0, retried: 0, stalled: 0, outcomes: [] };

    for (const row of due) {
      try {
        const sub = toSub(row);
        await this.runOneSubscription(sub, now, report);
      } catch (err) {
        await this.quarantineDuePassThrow(row.id, now, report, err);
      }
    }

    return report;
  }

  private async quarantineDuePassThrow(subscriptionId: string, now: Date, report: RunReport, err: unknown): Promise<void> {
    const rejectionCode = err instanceof PayError ? err.code : 'pay.subscription_due_pass_fault';
    let stallReason: StallReason | undefined;
    try {
      await this.stall(subscriptionId, 'due_pass_fault', now);
      stallReason = 'due_pass_fault';
      report.stalled += 1;
    } catch {
      try {
        await this.setNextRun(subscriptionId, new Date(now.getTime() + 1), now);
      } catch {
      }
    }
    report.outcomes.push({
      subscriptionId,
      occurrence: null,
      outcome: stallReason === undefined ? 'skipped' : 'stalled',
      ...(stallReason === undefined ? {} : { stallReason }),
      rejectionCode,
    });
  }

  private async runOneSubscription(sub: SubscriptionRecord, now: Date, report: RunReport): Promise<void> {
    const mandate = await this.getMandate(sub.mandateId);
    if (mandate.status !== 'active') {
      await this.sql`
        UPDATE pay.subscriptions SET status = 'cancelled', cancelled_at = ${now}, updated_at = ${now}
         WHERE id = ${sub.id} AND status = 'active'
      `;
      report.outcomes.push({ subscriptionId: sub.id, occurrence: null, outcome: 'skipped' });
      return;
    }

    const frame = this.frameOf(sub, mandate);
    const stale = await this.expireStaleInvoice(sub, frame, now);
    if (stale.expired !== null) {
      report.outcomes.push({
        subscriptionId: sub.id,
        occurrence: stale.expired,
        outcome: 'rejected',
        rejectionCode: 'pay.subscription_invoice_unpaid',
      });
    }

    const last = await this.lastCycle(sub.id);
    const plan = planChargeCycle({ frame, last, now });

    switch (plan.kind) {
      case 'idle': {
        await this.setNextRun(sub.id, plan.nextRunAt, now);
        report.outcomes.push({ subscriptionId: sub.id, occurrence: null, outcome: 'idle' });
        return;
      }

      case 'completed': {
        await this.sql`
          UPDATE pay.subscriptions
             SET status = 'completed', next_run_at = ${plan.nextRunAt}, updated_at = ${now}
           WHERE id = ${sub.id} AND status = 'active'
        `;
        report.outcomes.push({ subscriptionId: sub.id, occurrence: null, outcome: 'completed' });
        return;
      }

      case 'blocked': {
        await this.rememberUnlinkedCreatedPayment(sub.id, plan.occurrence);
        await this.stall(sub.id, plan.reason, now);
        report.stalled += 1;
        report.outcomes.push({ subscriptionId: sub.id, occurrence: plan.occurrence, outcome: 'stalled', stallReason: plan.reason });
        return;
      }

      case 'charge':
      case 'retry': {
        try {
          await this.resolveFeeBps(sub.merchantId);
        } catch (err) {
          if (err instanceof PayError && err.code === 'pay.subscription_fee_unpublished') {
            await this.stall(sub.id, 'fee_unpublished', now);
            report.stalled += 1;
            report.outcomes.push({
              subscriptionId: sub.id,
              occurrence: plan.occurrence,
              outcome: 'stalled',
              stallReason: 'fee_unpublished',
              rejectionCode: err.code,
            });
            return;
          }
          report.outcomes.push({
            subscriptionId: sub.id,
            occurrence: plan.occurrence,
            outcome: 'skipped',
            ...(err instanceof PayError ? { rejectionCode: err.code } : {}),
          });
          return;
        }

        let frameNow = frame;
        if (plan.kind === 'charge' && plan.reAnchor !== null) {
          await this.reAnchor(sub.id, plan.reAnchor.at, plan.reAnchor.occurrence, now);
          frameNow = { ...frame, anchorAt: plan.reAnchor.at, anchorOccurrence: plan.reAnchor.occurrence };
        }

        const attempt = await this.attemptCycle({
          sub,
          mandate,
          frame: frameNow,
          occurrence: plan.occurrence,
          isRetry: plan.kind === 'retry',
          now,
        });

        if (plan.kind === 'retry') report.retried += 1;
        else if (attempt.outcome === 'invoiced') report.fired += 1;

        const hardDeclined = attempt.outcome === 'rejected' && isHardDecline(attempt.rejectionCode);
        if (hardDeclined) {
          await this.stall(sub.id, 'arrears', now);
          report.stalled += 1;
        }

        report.outcomes.push({
          subscriptionId: sub.id,
          occurrence: plan.occurrence,
          outcome: attempt.outcome,
          rejectionCode: attempt.rejectionCode,
          ...(hardDeclined ? { stallReason: 'arrears' as const } : {}),
          noticeCode: attempt.noticeCode,
          notifyStatus: attempt.notifyStatus ?? undefined,
          idempotencyKey: attempt.idempotencyKey,
          lateIntervals: plan.kind === 'charge' ? plan.lateIntervals : undefined,
        });

        if (hardDeclined) return;

        if (plan.kind === 'charge') {
          if (plan.reAnchor !== null && attempt.outcome !== 'rejected') await this.noteOutage(sub.id, now);
          else if (plan.lateIntervals < 1) await this.clearOutageMarker(sub.id, now);
        }

        const nextRunAt =
          attempt.outcome === 'rejected'
            ? this.retryNextRun(frameNow, plan.occurrence, now)
            : this.nextPeriodRun(frameNow, plan.occurrence);
        await this.setNextRun(sub.id, nextRunAt, now);
        return;
      }
    }
  }

  async attemptCycle(input: {
    sub: SubscriptionRecord;
    mandate: MandateRecord;
    frame: CycleFrame;
    occurrence: number;
    isRetry: boolean;
    now: Date;
  }): Promise<{
    outcome: CycleOutcome;
    rejectionCode?: string;
    noticeCode?: string;
    notifyStatus?: CycleRecord['notifyStatus'];
    idempotencyKey: string;
  }> {
    const { sub: loadedSub, mandate: loadedMandate, occurrence, now } = input;
    if (loadedSub.status !== 'active')
      return { outcome: 'skipped', idempotencyKey: chargeIdempotencyKey({ subscriptionId: loadedSub.id, occurrence }) };

    const idempotencyKey = chargeIdempotencyKey({ subscriptionId: loadedSub.id, occurrence });

    return transaction(
      this.sql,
      async (tx) => {
        const lockedMandateRows = await tx<MandateRow[]>`
          SELECT id, merchant_id, customer_id, asset_id, amount::text, ceiling::text,
                 cadence, starts_at, ends_at, rail_adapter, rail_mandate_ref,
                 status, cancelled_at, created_at
            FROM pay.subscription_mandates
           WHERE id = ${loadedMandate.id}
           FOR UPDATE
        `;
        const lockedSubRows = await tx<SubRow[]>`
          SELECT id, mandate_id, merchant_id, customer_id, next_run_at, status,
                 cancelled_at, path, created_at, anchor_at, anchor_occurrence,
                 paused_at, resumed_at, stalled_at, stall_reason, price_id
            FROM pay.subscriptions
           WHERE id = ${loadedSub.id}
           FOR UPDATE
        `;
        const lockedMandateRow = lockedMandateRows[0];
        const lockedSubRow = lockedSubRows[0];
        if (!lockedMandateRow || !lockedSubRow) return { outcome: 'skipped' as const, idempotencyKey };
        const mandate = toMandate(lockedMandateRow);
        const sub = toSub(lockedSubRow);
        if (sub.status !== 'active' || mandate.status !== 'active' || sub.mandateId !== mandate.id) {
          return { outcome: 'skipped' as const, idempotencyKey };
        }

        const claimed = await tx<Array<{ id: string; amount: string; attempt_count: number }>>`
          INSERT INTO pay.subscription_executions (
            subscription_id, occurrence, amount, status, idempotency_key,
            attempt_count, attempted_at, last_attempt_at
          ) VALUES (
            ${sub.id}, ${occurrence}, ${formatAmount(mandate.amount)}::numeric, 'pending',
            ${idempotencyKey}, 1, ${now}, ${now}
          )
          ON CONFLICT (subscription_id, occurrence) DO NOTHING
          RETURNING id, amount::text, attempt_count
        `;

        let executionId: string;
        let chargeAmount: Amount;
        let attemptCount: number;
        let priorPaymentId: string | null = null;

        if (claimed.length === 0) {
          const existing = await tx<
            Array<{
              id: string;
              status: string;
              amount: string;
              attempt_count: number;
              exhausted_at: Date | null;
              payment_id: string | null;
              rejection_code: string | null;
              idempotency_key: string | null;
              last_attempt_at: Date | null;
            }>
          >`
            SELECT id, status, amount::text, attempt_count, exhausted_at, payment_id,
                   rejection_code, idempotency_key, last_attempt_at
              FROM pay.subscription_executions
             WHERE subscription_id = ${sub.id} AND occurrence = ${occurrence}
             FOR UPDATE
          `;
          const row = existing[0];
          if (!row) return { outcome: 'already-fired' as const, idempotencyKey };
          if (row.status === 'settled' || row.status === 'invoiced') {
            return { outcome: 'already-fired' as const, idempotencyKey };
          }
          if (row.idempotency_key === null || row.last_attempt_at === null) {
            throw new PayError(
              `Legacy execution for subscription ${sub.id} occurrence ${occurrence} has NULL business key or attempt time; refusing unsupported reuse`,
              'pay.subscription_legacy_identity_unknown',
            );
          }
          if (row.idempotency_key !== idempotencyKey) {
            throw new PayError(
              `Execution business key mismatch for subscription ${sub.id} occurrence ${occurrence}`,
              'pay.subscription_identity_mismatch',
            );
          }
          if (
            row.exhausted_at !== null ||
            row.attempt_count >= MAX_ATTEMPTS_PER_CYCLE ||
            (row.status === 'rejected' && isHardDecline(row.rejection_code))
          ) {
            if (row.payment_id === null) {
              await this.attachCreatedPayment(tx, row.id, sub.id, occurrence);
            }
            return { outcome: 'already-fired' as const, idempotencyKey };
          }
          if (row.status === 'pending') {
            const existingPaymentId = row.payment_id ?? (await this.createdPaymentId(tx, sub.id, occurrence));
            if (existingPaymentId) {
              await tx`
                UPDATE pay.subscription_executions
                   SET status = 'invoiced', payment_id = ${existingPaymentId}
                 WHERE id = ${row.id}
              `;
              return { outcome: 'invoiced' as const, idempotencyKey };
            }
          }
          executionId = row.id;
          priorPaymentId = row.payment_id;
          chargeAmount = parseAmount(row.amount);
          attemptCount = Number(row.attempt_count) + 1;
          await tx`
            UPDATE pay.subscription_executions
               SET status = 'pending', attempt_count = ${attemptCount},
                   last_attempt_at = ${now}, rejection_code = NULL
             WHERE id = ${executionId}
          `;
        } else {
          executionId = claimed[0]!.id;
          chargeAmount = parseAmount(claimed[0]!.amount);
          attemptCount = 1;
        }

        try {
          assertWithinMandateCeiling(mandate, chargeAmount);
          assertWithinMandateWindow(mandate, now);
        } catch (err) {
          const code = err instanceof PayError ? err.code : 'pay.subscription_exceeds_mandate';
          await tx`
            UPDATE pay.subscription_executions
               SET status = 'rejected', rejection_code = ${code},
                   attempt_count = ${MAX_ATTEMPTS_PER_CYCLE}, exhausted_at = ${now}
             WHERE id = ${executionId}
          `;
          return { outcome: 'rejected' as const, rejectionCode: code, idempotencyKey };
        }

        assertChargeTracesToMandate({
          executionSubscriptionId: sub.id,
          subscriptionId: sub.id,
          mandateId: mandate.id,
          mandateStatus: mandate.status,
          amount: chargeAmount,
          mandateAmount: mandate.amount,
        });

        const disposition = mandateChargeDisposition(sub.path);
        if (disposition.kind === 'refuse') {
          await this.rejectCycle(tx, executionId, disposition.code, attemptCount, now);
          return { outcome: 'rejected' as const, rejectionCode: disposition.code, idempotencyKey };
        }

        if (!this.openInvoice) {
          await this.rejectCycle(tx, executionId, 'pay.subscription_driver_absent', attemptCount, now);
          return { outcome: 'rejected' as const, rejectionCode: 'pay.subscription_driver_absent', idempotencyKey };
        }

        let openedPaymentId: string | null = null;
        try {
          let paymentId = priorPaymentId;
          if (!paymentId) paymentId = await this.createdPaymentId(tx, sub.id, occurrence);
          if (!paymentId) this.assertMerchantMayOpenMoney(await this.requireMerchant(sub.merchantId, tx));
          const notify = await recordPreChargeNotifyAttempt({
            notify: this.notifyPreCharge,
            subscriptionId: sub.id,
            occurrence,
            path: sub.path,
            merchantId: sub.merchantId,
            customerId: sub.customerId,
            amount: formatAmount(chargeAmount),
            assetId: mandate.assetId,
            idempotencyKey,
          });
          assertPrechargeNotifyUnpublished(notify);
          await tx`
            UPDATE pay.subscription_executions
               SET notify_status = ${notify.notifyStatus},
                   notify_code = ${notify.code},
                   notified_at = ${now}
             WHERE id = ${executionId}
          `;

          if (!paymentId) {
            const opened = await this.openInvoice({
              merchantId: sub.merchantId,
              customerId: sub.customerId,
              amount: chargeAmount,
              assetId: mandate.assetId,
              subscriptionId: sub.id,
              occurrence,
              idempotencyKey,
            });
            paymentId = opened.paymentId;
            openedPaymentId = opened.paymentId;
          }
          const linkedId = paymentId;
          await tx`SAVEPOINT pay_invoice_link`;
          try {
            await tx`
              UPDATE pay.subscription_executions
                 SET status = 'invoiced', payment_id = ${linkedId}
               WHERE id = ${executionId}
            `;
            await tx`RELEASE SAVEPOINT pay_invoice_link`;
          } catch (error) {
            await tx`ROLLBACK TO SAVEPOINT pay_invoice_link`;
            await tx`RELEASE SAVEPOINT pay_invoice_link`;
            throw error;
          }
          return {
            outcome: 'invoiced' as const,
            idempotencyKey,
            noticeCode: notify.code ?? undefined,
            notifyStatus: notify.notifyStatus,
          };
        } catch (err) {
          const code = rejectionCodeOf(err);
          await this.rejectCycle(tx, executionId, code, attemptCount, now, openedPaymentId);
          return { outcome: 'rejected' as const, rejectionCode: code, idempotencyKey };
        }
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  async markExecutionSettledForPayment(paymentId: string): Promise<{ updated: boolean }> {
    return transaction(
      this.sql,
      async (tx) => {
        const rows = await tx<Array<{ id: string; subscription_id: string }>>`
          UPDATE pay.subscription_executions
             SET status = 'settled', settled_at = now(),
                 exhausted_at = NULL, rejection_code = NULL
           WHERE payment_id = ${paymentId}
             AND status IN ('invoiced', 'rejected')
           RETURNING id, subscription_id
        `;
        const row = rows[0];
        if (!row) return { updated: false };

        await tx`
          UPDATE pay.subscriptions
             SET stall_reason = NULL, stalled_at = NULL, updated_at = now(),
                 -- Explicit cast: status is an enum, and an untyped CASE result
                 -- is text, which Postgres refuses to assign to it.
                 status = CASE WHEN status = 'paused' THEN 'active'::pay.subscription_status ELSE status END
           WHERE id = ${row.subscription_id} AND stall_reason = 'arrears'
        `;
        return { updated: true };
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  private frameOf(sub: SubscriptionRecord, mandate: MandateRecord): CycleFrame {
    return {
      cadence: mandate.cadence,
      mandateStartsAt: mandate.startsAt,
      mandateEndsAt: mandate.endsAt,
      anchorAt: sub.anchorAt,
      anchorOccurrence: sub.anchorOccurrence,
    };
  }

  private async lastCycle(subscriptionId: string): Promise<LastCycle | null> {
    const rows = await this.sql<
      Array<{
        occurrence: number;
        status: LastCycle['status'];
        attempt_count: number;
        exhausted_at: Date | null;
        last_attempt_at: Date | null;
        rejection_code: string | null;
      }>
    >`
      SELECT occurrence, status, attempt_count, exhausted_at, last_attempt_at, rejection_code
        FROM pay.subscription_executions
       WHERE subscription_id = ${subscriptionId}
       ORDER BY occurrence DESC
       LIMIT 1
    `;
    const row = rows[0];
    if (!row) return null;
    return {
      occurrence: Number(row.occurrence),
      status: row.status,
      attemptCount: Number(row.attempt_count ?? 1),
      exhausted: row.exhausted_at !== null,
      lastAttemptAt: row.last_attempt_at,
      rejectionCode: row.rejection_code,
    };
  }

  private async expireStaleInvoice(sub: SubscriptionRecord, frame: CycleFrame, now: Date): Promise<{ expired: number | null }> {
    const last = await this.lastCycle(sub.id);
    if (last === null || last.status !== 'invoiced') return { expired: null };
    if (now.getTime() < invoiceExpiredAt(frame, last.occurrence).getTime()) return { expired: null };

    const rows = await this.sql<Array<{ occurrence: number }>>`
      UPDATE pay.subscription_executions
         SET status = 'rejected', rejection_code = 'pay.subscription_invoice_unpaid',
             last_attempt_at = CASE WHEN last_attempt_at IS NULL THEN NULL ELSE ${now} END,
             exhausted_at = ${now}
       WHERE subscription_id = ${sub.id} AND occurrence = ${last.occurrence} AND status = 'invoiced'
      RETURNING occurrence
    `;
    return { expired: rows.length === 0 ? null : Number(rows[0]!.occurrence) };
  }

  private async resolveFeeBps(merchantId: string): Promise<number> {
    const merchantFeeBps = this.resolveMerchantFeeBps ? await this.resolveMerchantFeeBps(merchantId) : undefined;
    return resolveSubscriptionFeeBps({ merchantFeeBps, defaultFeeBps: this.defaultFeeBps });
  }

  private async rejectCycle(
    tx: Queryable,
    executionId: string,
    code: string,
    attemptCount: number,
    now: Date,
    paymentId: string | null = null,
  ): Promise<void> {
    const exhausted = attemptCount >= MAX_ATTEMPTS_PER_CYCLE || isHardDecline(code);
    await tx`
      UPDATE pay.subscription_executions
         SET status = 'rejected', rejection_code = ${code},
             last_attempt_at = ${now},
             exhausted_at = ${exhausted ? now : null},
             payment_id = COALESCE(payment_id, ${paymentId}::uuid)
       WHERE id = ${executionId}
    `;
  }

  private async createdPaymentId(tx: Queryable, subscriptionId: string, occurrence: number): Promise<string | null> {
    const prior = await tx<Array<{ payment_id: string; matches: boolean }>>`
      SELECT e.payment_id,
        (p.merchant_id = s.merchant_id AND m.merchant_id = s.merchant_id AND m.customer_id = s.customer_id
          AND p.currency = m.asset_id AND p.amount = x.amount) AS matches
        FROM pay.payment_events e
        JOIN pay.payments p ON p.id = e.payment_id
        JOIN pay.subscriptions s ON s.id = ${subscriptionId}
        JOIN pay.subscription_mandates m ON m.id = s.mandate_id
        JOIN pay.subscription_executions x ON x.subscription_id = s.id AND x.occurrence = ${occurrence}
       WHERE e.event = 'created'
         AND e.payload#>>'{metadata,subscriptionId}' = ${subscriptionId}
         AND e.payload#>>'{metadata,occurrence}' = ${String(occurrence)}
       ORDER BY e.seq ASC
       LIMIT 2
    `;
    if (prior.length > 1 || (prior[0] && !prior[0].matches))
      throw new PayError('Original subscription invoice identity is ambiguous', 'pay.subscription_exceeds_mandate');
    return prior[0]?.payment_id ?? null;
  }

  private async attachCreatedPayment(tx: Queryable, executionId: string, subscriptionId: string, occurrence: number): Promise<void> {
    const paymentId = await this.createdPaymentId(tx, subscriptionId, occurrence);
    if (!paymentId) return;
    await tx`
      UPDATE pay.subscription_executions
         SET payment_id = ${paymentId}
       WHERE id = ${executionId} AND payment_id IS NULL
    `;
  }

  private async rememberUnlinkedCreatedPayment(subscriptionId: string, occurrence: number): Promise<void> {
    await transaction(
      this.sql,
      async (tx) => {
        const rows = await tx<Array<{ id: string; payment_id: string | null }>>`
          SELECT id, payment_id
            FROM pay.subscription_executions
           WHERE subscription_id = ${subscriptionId} AND occurrence = ${occurrence}
           FOR UPDATE
        `;
        const row = rows[0];
        if (!row || row.payment_id !== null) return;
        await this.attachCreatedPayment(tx, row.id, subscriptionId, occurrence);
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  private async setNextRun(subscriptionId: string, nextRunAt: Date, now: Date): Promise<void> {
    await this.sql`
      UPDATE pay.subscriptions
         SET next_run_at = ${nextRunAt}, updated_at = ${now}
       WHERE id = ${subscriptionId} AND status = 'active'
    `;
  }

  private async reAnchor(subscriptionId: string, at: Date, occurrence: number, now: Date): Promise<void> {
    await this.sql`
      UPDATE pay.subscriptions
         SET anchor_at = ${at}, anchor_occurrence = ${occurrence}, updated_at = ${now}
       WHERE id = ${subscriptionId} AND status = 'active'
    `;
  }

  private async noteOutage(subscriptionId: string, now: Date): Promise<void> {
    await this.sql`
      UPDATE pay.subscriptions
         SET stalled_at = ${now}, stall_reason = 'runner_outage', updated_at = ${now}
       WHERE id = ${subscriptionId} AND stall_reason IS NULL
    `;
  }

  private async clearOutageMarker(subscriptionId: string, now: Date): Promise<void> {
    await this.sql`
      UPDATE pay.subscriptions
         SET stalled_at = NULL, stall_reason = NULL, updated_at = ${now}
       WHERE id = ${subscriptionId} AND stall_reason = 'runner_outage'
    `;
  }

  private async stall(subscriptionId: string, reason: StallReason, now: Date): Promise<void> {
    await this.sql`
      UPDATE pay.subscriptions
         SET status = 'paused', stalled_at = ${now}, stall_reason = ${reason}, updated_at = ${now}
       WHERE id = ${subscriptionId} AND status = 'active'
    `;
  }

  private retryNextRun(frame: CycleFrame, occurrence: number, now: Date): Date {
    const due = retryDueAt(frame, occurrence, 1);
    return due.getTime() > now.getTime() ? due : new Date(now.getTime() + 1);
  }

  private nextPeriodRun(frame: CycleFrame, occurrence: number): Date {
    const authorised = lastAuthorisedOccurrence(frame);
    if (authorised !== null && occurrence + 1 > authorised) return occurrenceDueAt(frame, authorised);
    return occurrenceDueAt(frame, occurrence + 1);
  }

  private async requireMerchant(
    merchantId: string,
    sql: Queryable = this.sql,
  ): Promise<{ id: string; status: string; kybStatus: MerchantKybStatus }> {
    const rows = await sql<Array<{ id: string; status: string; kyb_status: MerchantKybStatus }>>`
      SELECT id, status, kyb_status FROM pay.merchants WHERE id = ${merchantId}
    `;
    const row = rows[0];
    if (!row) throw new PayError(`Merchant ${merchantId} not found`, 'pay.merchant_not_found');
    return { id: row.id, status: row.status, kybStatus: row.kyb_status };
  }

  private assertMerchantMayOpenMoney(merchant: { id: string; status: string; kybStatus: MerchantKybStatus }): void {
    if (merchant.status !== 'active') {
      throw new PayError(`Merchant ${merchant.id} is ${merchant.status}`, 'pay.merchant_inactive');
    }
    const kybRefuse = merchantKybMoneyGateRefusal({
      merchantId: merchant.id,
      status: merchant.status,
      kybStatus: merchant.kybStatus,
      valueMovement: this.valueMovement,
    });
    if (kybRefuse) {
      throw new PayError(kybRefuse.message, kybRefuse.code, kybRefuse.detail);
    }
  }
}

function rejectionCodeOf(err: unknown): string {
  if (err instanceof PayError) {
    const railCode = typeof err.detail?.failureCode === 'string' ? err.detail.failureCode.trim() : '';
    if (err.code === 'pay.rail_declined' && railCode !== '') return railCode;
    return err.code;
  }
  return err instanceof Error ? err.message.slice(0, 120) : 'invoice.failed';
}

function subscriptionListFilters(input: { search?: string; from?: string; to?: string; cursor?: string; assetId?: string }) {
  try {
    return parseListFilters(input);
  } catch (error) {
    if (error instanceof ListQueryError) throw new PayError(error.message, error.code);
    throw error;
  }
}

function subscriptionPage<R extends { created_at_cursor: string; id: string }, T>(
  rows: R[],
  limit: number,
  map: (row: R) => T,
): { items: T[]; nextCursor: string | null } {
  const kept = rows.slice(0, limit);
  const last = kept[kept.length - 1];
  return {
    items: kept.map(map),
    nextCursor: rows.length > limit && last ? encodeListCursor(last.created_at_cursor, last.id) : null,
  };
}
