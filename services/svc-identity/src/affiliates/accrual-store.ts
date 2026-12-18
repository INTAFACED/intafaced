import type { Sql } from 'postgres';
import { z } from 'zod';
import { parseAmount, type Amount } from '@intafaced/ledger-client';
import { DEFAULT_AFFILIATE_FEE_SOURCE_MODULE, type CommissionRow } from './commission.js';

export const IDENTITY_ACCRUALS_LIMIT_UNSET = 'identity.accruals_limit_unset' as const;
const ACCRUALS_LIMIT_MAX = 500;
const RETRY_FIRST_SECONDS = 30;
const RETRY_MAX_SECONDS = 3600;
const AFFILIATE_ACCRUAL_CONFLICT = 'affiliate.accrual.conflict' as const;

export class AccrualsLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof IDENTITY_ACCRUALS_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'AccrualsLimitUnsetError';
  }
}

export class AccrualConflictError extends Error {
  readonly code = AFFILIATE_ACCRUAL_CONFLICT;
  constructor(message: string) {
    super(message);
    this.name = 'AccrualConflictError';
  }
}

function parseComparableAmount(value: string, field: string, feeEventId: string): Amount {
  try {
    return parseAmount(value);
  } catch {
    throw new AccrualConflictError(`Accrual row for ${feeEventId} has invalid ${field} ${JSON.stringify(value)}`);
  }
}

function assertRowCompatibleWithExisting(incoming: CommissionRow, existingRows: readonly CommissionRow[]): void {
  if (!Number.isInteger(incoming.hop) || incoming.hop < 0) {
    throw new AccrualConflictError(`Accrual row for ${incoming.feeEventId} has invalid hop ${String(incoming.hop)}`);
  }
  const incomingFee = parseComparableAmount(incoming.feeAmount, 'feeAmount', incoming.feeEventId);
  const incomingRate = parseComparableAmount(incoming.rate, 'rate', incoming.feeEventId);
  const incomingCommission = parseComparableAmount(incoming.commissionAmount, 'commissionAmount', incoming.feeEventId);
  const hasExistingHop = existingRows.some((x) => x.hop === incoming.hop);

  for (const existing of existingRows) {
    if (
      existing.payerId !== incoming.payerId ||
      existing.asset !== incoming.asset ||
      existing.sourceModule !== incoming.sourceModule ||
      parseComparableAmount(existing.feeAmount, 'feeAmount', incoming.feeEventId) !== incomingFee
    ) {
      throw new AccrualConflictError(
        `Conflicting durable accrual terms for fee event ${incoming.feeEventId} — refusing to mutate or mix immutable terms`,
      );
    }
    if (existing.hop === incoming.hop) {
      if (
        parseComparableAmount(existing.rate, 'rate', incoming.feeEventId) !== incomingRate ||
        parseComparableAmount(existing.commissionAmount, 'commissionAmount', incoming.feeEventId) !== incomingCommission
      ) {
        throw new AccrualConflictError(
          `Conflicting durable accrual terms for fee event ${incoming.feeEventId} at hop ${incoming.hop} — refusing changed rate/commission`,
        );
      }
    } else if (!hasExistingHop && existing.beneficiaryId === incoming.beneficiaryId) {
      throw new AccrualConflictError(
        `Conflicting durable accrual for fee event ${incoming.feeEventId}: beneficiary ${incoming.beneficiaryId} already recorded at hop ${existing.hop}`,
      );
    }
  }
}

function assertBatchSelfConsistent(rows: readonly CommissionRow[]): void {
  const byEvent = new Map<string, CommissionRow[]>();
  for (const r of rows) {
    if (!Number.isInteger(r.hop) || r.hop < 0) {
      throw new AccrualConflictError(`Accrual row for ${r.feeEventId} has invalid hop ${String(r.hop)}`);
    }
    const group = byEvent.get(r.feeEventId) ?? [];
    for (const prev of group) {
      if (prev.hop === r.hop) {
        throw new AccrualConflictError(`Duplicate hop ${r.hop} in accrual batch for fee event ${r.feeEventId}`);
      }
      if (prev.beneficiaryId === r.beneficiaryId) {
        throw new AccrualConflictError(`Duplicate beneficiary ${r.beneficiaryId} in accrual batch for fee event ${r.feeEventId}`);
      }
      if (
        prev.payerId !== r.payerId ||
        prev.asset !== r.asset ||
        prev.sourceModule !== r.sourceModule ||
        parseComparableAmount(prev.feeAmount, 'feeAmount', r.feeEventId) !== parseComparableAmount(r.feeAmount, 'feeAmount', r.feeEventId)
      ) {
        throw new AccrualConflictError(`Conflicting accrual terms within batch for fee event ${r.feeEventId}`);
      }
    }
    parseComparableAmount(r.feeAmount, 'feeAmount', r.feeEventId);
    parseComparableAmount(r.rate, 'rate', r.feeEventId);
    parseComparableAmount(r.commissionAmount, 'commissionAmount', r.feeEventId);
    group.push(r);
    byEvent.set(r.feeEventId, group);
  }
}

function publishedAccrualsLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > ACCRUALS_LIMIT_MAX) {
    throw new AccrualsLimitUnsetError('Accruals limit is unset — refuse to invent 100', IDENTITY_ACCRUALS_LIMIT_UNSET);
  }
  return value;
}

export type CommissionPayout =
  | { readonly status: 'owed'; readonly reason: string | null }
  | { readonly status: 'held'; readonly reason: string }
  | { readonly status: 'paid'; readonly txId: string };

export type UnpaidCommission = Exclude<CommissionPayout, { status: 'paid' }> & { readonly reason: string };

export type AccrualRecord = CommissionRow & { readonly payout: CommissionPayout };

export type AccrualKey = Pick<CommissionRow, 'feeEventId' | 'hop'>;

export type UnpaidAccrual = CommissionRow & {
  readonly payout: Exclude<CommissionPayout, { status: 'paid' }>;
  readonly attempts: number;
  readonly nextAttemptAt: Date | null;
};

export type AccrualOrigin = 'fee' | 'operator';

const OPERATOR_HOLD = { status: 'held', reason: 'affiliate.payout.approval_required' } as const;

export interface AccrualStore {
  saveRows(rows: readonly CommissionRow[], origin?: AccrualOrigin): Promise<number>;
  listByFeeEvent(feeEventId: string): Promise<readonly AccrualRecord[]>;
  markPaid(key: AccrualKey, txId: string): Promise<void>;
  markUnpaid(key: AccrualKey, state: UnpaidCommission): Promise<void>;
  claimDue(limit: number): Promise<readonly AccrualKey[]>;
  listUnpaid(limit: number): Promise<{ readonly total: number; readonly rows: readonly UnpaidAccrual[] }>;
  listByBeneficiary(beneficiaryId: string, limit: number): Promise<readonly CommissionRow[]>;
}

const AccrualRowSchema = z.object({
  fee_event_id: z.string(),
  beneficiary_id: z.string(),
  payer_id: z.string(),
  hop: z.number(),
  rate: z.string(),
  fee_amount: z.string(),
  commission_amount: z.string(),
  asset: z.string(),
  accrued_at: z.union([z.date(), z.string()]),
  source_module: z.string().nullable(),
});

type AccrualRow = z.infer<typeof AccrualRowSchema>;

const AccrualKeyRows = z.array(z.object({ fee_event_id: z.string(), hop: z.number() }));

const PayoutColumns = z.discriminatedUnion('payout_status', [
  z.object({ payout_status: z.literal('owed'), payout_reason: z.string().nullable() }),
  z.object({ payout_status: z.literal('held'), payout_reason: z.string() }),
  z.object({ payout_status: z.literal('paid'), payout_tx_id: z.string() }),
]);

const UnpaidColumns = z.object({ payout_attempts: z.number(), payout_next_attempt_at: z.date().nullable() });
const CountRow = z.tuple([z.object({ total: z.number() })]);

function payoutOf(p: z.infer<typeof PayoutColumns>): CommissionPayout {
  if (p.payout_status === 'paid') return { status: 'paid', txId: p.payout_tx_id };
  if (p.payout_status === 'held') return { status: 'held', reason: p.payout_reason };
  return { status: 'owed', reason: p.payout_reason };
}

function toRecord(raw: unknown): AccrualRecord {
  return {
    ...toRow(AccrualRowSchema.parse(raw)),
    payout: payoutOf(PayoutColumns.parse(raw)),
  };
}

function toRow(r: AccrualRow): CommissionRow {
  return {
    feeEventId: r.fee_event_id,
    beneficiaryId: r.beneficiary_id,
    payerId: r.payer_id,
    hop: r.hop,
    rate: r.rate,
    feeAmount: r.fee_amount,
    commissionAmount: r.commission_amount,
    asset: r.asset,
    accruedAt: r.accrued_at instanceof Date ? r.accrued_at : new Date(r.accrued_at),
    sourceModule: r.source_module?.trim() || DEFAULT_AFFILIATE_FEE_SOURCE_MODULE,
  };
}

type MemoryAccrual = { row: CommissionRow; payout: CommissionPayout; attempts: number; nextAttemptAt: Date | null };

export class MemoryAccrualStore implements AccrualStore {
  private readonly held: MemoryAccrual[] = [];

  async saveRows(rows: readonly CommissionRow[], origin: AccrualOrigin = 'fee'): Promise<number> {
    if (rows.length === 0) return 0;
    assertBatchSelfConsistent(rows);
    const toInsert: CommissionRow[] = [];
    for (const r of rows) {
      const existingForEvent = this.held.map((x) => x.row).filter((x) => x.feeEventId === r.feeEventId);
      assertRowCompatibleWithExisting(r, existingForEvent);
      if (existingForEvent.some((x) => x.hop === r.hop)) continue;
      toInsert.push(r);
    }
    for (const row of toInsert) {
      this.held.push(
        origin === 'operator'
          ? { row, payout: OPERATOR_HOLD, attempts: 0, nextAttemptAt: null }
          : { row, payout: { status: 'owed', reason: null }, attempts: 0, nextAttemptAt: new Date(0) },
      );
    }
    return toInsert.length;
  }

  async listByFeeEvent(feeEventId: string): Promise<readonly AccrualRecord[]> {
    return this.held.filter((x) => x.row.feeEventId === feeEventId).map((x) => ({ ...x.row, payout: x.payout }));
  }

  async listByBeneficiary(beneficiaryId: string, limit: number): Promise<readonly CommissionRow[]> {
    const published = publishedAccrualsLimit(limit);
    return this.held
      .map((x) => x.row)
      .filter((r) => r.beneficiaryId === beneficiaryId)
      .slice(0, published);
  }

  private at(key: AccrualKey): MemoryAccrual | undefined {
    return this.held.find((x) => x.row.feeEventId === key.feeEventId && x.row.hop === key.hop);
  }

  async markPaid(key: AccrualKey, txId: string): Promise<void> {
    const found = this.at(key);
    if (found) found.payout = { status: 'paid', txId };
  }

  async markUnpaid(key: AccrualKey, state: UnpaidCommission): Promise<void> {
    const found = this.at(key);
    if (found && found.payout.status !== 'paid' && found.nextAttemptAt !== null) found.payout = state;
  }

  async claimDue(limit: number): Promise<readonly AccrualKey[]> {
    const now = Date.now();
    const due = this.held
      .filter((x) => x.payout.status !== 'paid' && x.nextAttemptAt !== null && x.nextAttemptAt.getTime() <= now)
      .slice(0, limit);
    for (const x of due) {
      x.nextAttemptAt = new Date(now + 1000 * Math.min(RETRY_FIRST_SECONDS * 2 ** x.attempts, RETRY_MAX_SECONDS));
      x.attempts += 1;
    }
    return due.map((x) => ({ feeEventId: x.row.feeEventId, hop: x.row.hop }));
  }

  async listUnpaid(limit: number): Promise<{ readonly total: number; readonly rows: readonly UnpaidAccrual[] }> {
    const open = this.held.flatMap((x) =>
      x.payout.status === 'paid' ? [] : [{ ...x.row, payout: x.payout, attempts: x.attempts, nextAttemptAt: x.nextAttemptAt }],
    );
    return {
      total: open.length,
      rows: open.slice(0, limit),
    };
  }
}

export class SqlAccrualStore implements AccrualStore {
  constructor(private readonly sql: Sql) {}

  async saveRows(rows: readonly CommissionRow[], origin: AccrualOrigin = 'fee'): Promise<number> {
    if (rows.length === 0) return 0;
    assertBatchSelfConsistent(rows);
    const feeEventIds = [...new Set(rows.map((r) => r.feeEventId))];

    const operator = origin === 'operator';

    return this.sql.begin(async (tx) => {
      const existingByEvent = new Map<string, CommissionRow[]>();

      for (const feeEventId of feeEventIds) {
        const existing = AccrualRowSchema.array().parse(
          await tx`
            SELECT fee_event_id, beneficiary_id, payer_id, hop, rate,
                   fee_amount, commission_amount, asset, accrued_at, source_module
              FROM affiliate_commission_accruals
             WHERE fee_event_id = ${feeEventId}
             ORDER BY hop ASC
             FOR UPDATE
          `,
        );
        existingByEvent.set(feeEventId, existing.map(toRow));
      }

      const toInsert: CommissionRow[] = [];
      for (const r of rows) {
        const existingForEvent = existingByEvent.get(r.feeEventId) ?? [];
        assertRowCompatibleWithExisting(r, existingForEvent);
        if (existingForEvent.some((x) => x.hop === r.hop)) continue;
        toInsert.push(r);
      }

      let inserted = 0;
      for (const r of toInsert) {
        const result = await tx`
          INSERT INTO affiliate_commission_accruals (
            fee_event_id, beneficiary_id, payer_id, hop, rate,
            fee_amount, commission_amount, asset, accrued_at, source_module,
            payout_status, payout_reason, payout_next_attempt_at
          ) VALUES (
            ${r.feeEventId}, ${r.beneficiaryId}, ${r.payerId}, ${r.hop}, ${r.rate},
            ${r.feeAmount}, ${r.commissionAmount}, ${r.asset}, ${r.accruedAt},
            ${r.sourceModule},
            ${operator ? OPERATOR_HOLD.status : 'owed'}, ${operator ? OPERATOR_HOLD.reason : null},
            CASE WHEN ${operator} THEN NULL ELSE now() END
          )
          ON CONFLICT DO NOTHING
          RETURNING id
        `;
        if (result.count > 0) {
          inserted += 1;
        } else {
          const latest = AccrualRowSchema.array().parse(
            await tx`
              SELECT fee_event_id, beneficiary_id, payer_id, hop, rate,
                     fee_amount, commission_amount, asset, accrued_at, source_module
                FROM affiliate_commission_accruals
               WHERE fee_event_id = ${r.feeEventId}
               ORDER BY hop ASC
            `,
          );
          assertRowCompatibleWithExisting(r, latest.map(toRow));
        }
      }
      return inserted;
    });
  }

  async listByFeeEvent(feeEventId: string): Promise<readonly AccrualRecord[]> {
    const rows = await this.sql`
      SELECT fee_event_id, beneficiary_id, payer_id, hop, rate,
             fee_amount, commission_amount, asset, accrued_at, source_module,
             payout_status, payout_reason, payout_tx_id
        FROM affiliate_commission_accruals
       WHERE fee_event_id = ${feeEventId}
       ORDER BY hop ASC
    `;
    return rows.map(toRecord);
  }

  async markPaid(key: AccrualKey, txId: string): Promise<void> {
    await this.sql`
      UPDATE affiliate_commission_accruals
         SET payout_status = 'paid', payout_tx_id = ${txId}, payout_reason = NULL
       WHERE fee_event_id = ${key.feeEventId} AND hop = ${key.hop} AND payout_status <> 'paid'
    `;
  }

  async markUnpaid(key: AccrualKey, state: UnpaidCommission): Promise<void> {
    await this.sql`
      UPDATE affiliate_commission_accruals
         SET payout_status = ${state.status}, payout_reason = ${state.reason}
       WHERE fee_event_id = ${key.feeEventId} AND hop = ${key.hop}
         AND payout_status <> 'paid' AND payout_next_attempt_at IS NOT NULL
    `;
  }

  async claimDue(limit: number): Promise<readonly AccrualKey[]> {
    const rows = AccrualKeyRows.parse(
      await this.sql`
        WITH due AS (
          SELECT id FROM affiliate_commission_accruals
           WHERE payout_status <> 'paid' AND payout_next_attempt_at <= now()
           ORDER BY payout_next_attempt_at
           LIMIT ${limit}
           FOR UPDATE SKIP LOCKED
        )
        UPDATE affiliate_commission_accruals a
           SET payout_attempts = a.payout_attempts + 1,
               payout_next_attempt_at = now() + make_interval(
                 secs => LEAST(${RETRY_FIRST_SECONDS}::int * power(2, LEAST(a.payout_attempts, 10)), ${RETRY_MAX_SECONDS}::int)
               )
          FROM due
         WHERE a.id = due.id
        RETURNING a.fee_event_id, a.hop
      `,
    );
    return rows.map((r) => ({ feeEventId: r.fee_event_id, hop: r.hop }));
  }

  async listUnpaid(limit: number): Promise<{ readonly total: number; readonly rows: readonly UnpaidAccrual[] }> {
    const [[count], rows] = await Promise.all([
      this.sql`SELECT count(*)::int AS total FROM affiliate_commission_accruals WHERE payout_status <> 'paid'`.then((r) =>
        CountRow.parse([...r]),
      ),
      this.sql`
        SELECT fee_event_id, beneficiary_id, payer_id, hop, rate,
               fee_amount, commission_amount, asset, accrued_at, source_module,
               payout_status, payout_reason, payout_tx_id, payout_attempts, payout_next_attempt_at
          FROM affiliate_commission_accruals
         WHERE payout_status <> 'paid'
         ORDER BY accrued_at ASC, fee_event_id, hop
         LIMIT ${limit}
      `,
    ]);
    return {
      total: count.total,
      rows: rows.flatMap((r) => {
        const { payout, ...row } = toRecord(r);
        const extra = UnpaidColumns.parse(r);
        return payout.status === 'paid'
          ? []
          : [{ ...row, payout, attempts: extra.payout_attempts, nextAttemptAt: extra.payout_next_attempt_at }];
      }),
    };
  }

  async listByBeneficiary(beneficiaryId: string, limit: number): Promise<readonly CommissionRow[]> {
    const published = publishedAccrualsLimit(limit);
    const rows = AccrualRowSchema.array().parse(
      await this.sql`
        SELECT fee_event_id, beneficiary_id, payer_id, hop, rate,
               fee_amount, commission_amount, asset, accrued_at, source_module
          FROM affiliate_commission_accruals
         WHERE beneficiary_id = ${beneficiaryId}
         ORDER BY accrued_at DESC
         LIMIT ${published}
      `,
    );
    return rows.map(toRow);
  }
}
