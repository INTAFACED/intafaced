import type { Sql } from 'postgres';
import { z } from 'zod';
import { parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { DEFAULT_AFFILIATE_FEE_SOURCE_MODULE, type CommissionRow } from './commission.js';

const AFFILIATE_ACCRUAL_CONFLICT = 'affiliate.accrual.conflict' as const;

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

export type CommissionPayout =
  | { readonly status: 'owed'; readonly reason: string | null }
  | { readonly status: 'held'; readonly reason: string }
  | { readonly status: 'paid'; readonly txId: string };

export type AccrualRecord = CommissionRow & { readonly payout: CommissionPayout };

const NO_PAYOUT = { status: 'held', reason: 'ledger.custody_layer_off' } as const;

export interface AccrualStore {
  saveRows(rows: readonly CommissionRow[]): Promise<number>;
  listByFeeEvent(feeEventId: string): Promise<readonly AccrualRecord[]>;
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

const PayoutColumns = z.discriminatedUnion('payout_status', [
  z.object({ payout_status: z.literal('owed'), payout_reason: z.string().nullable() }),
  z.object({ payout_status: z.literal('held'), payout_reason: z.string() }),
  z.object({ payout_status: z.literal('paid'), payout_tx_id: z.string() }),
]);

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

export class MemoryAccrualStore implements AccrualStore {
  private readonly held: AccrualRecord[] = [];

  async saveRows(rows: readonly CommissionRow[]): Promise<number> {
    if (rows.length === 0) return 0;
    assertBatchSelfConsistent(rows);
    const toInsert: CommissionRow[] = [];
    for (const r of rows) {
      const existingForEvent = this.held.filter((x) => x.feeEventId === r.feeEventId);
      assertRowCompatibleWithExisting(r, existingForEvent);
      if (existingForEvent.some((x) => x.hop === r.hop)) continue;
      toInsert.push(r);
    }
    this.held.push(...toInsert.map((row) => ({ ...row, payout: NO_PAYOUT })));
    return toInsert.length;
  }

  async listByFeeEvent(feeEventId: string): Promise<readonly AccrualRecord[]> {
    return this.held.filter((x) => x.feeEventId === feeEventId);
  }
}

export class SqlAccrualStore implements AccrualStore {
  constructor(private readonly sql: Sql) {}

  async saveRows(rows: readonly CommissionRow[]): Promise<number> {
    if (rows.length === 0) return 0;
    assertBatchSelfConsistent(rows);
    const feeEventIds = [...new Set(rows.map((r) => r.feeEventId))];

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
            payout_status, payout_reason
          ) VALUES (
            ${r.feeEventId}, ${r.beneficiaryId}, ${r.payerId}, ${r.hop}, ${r.rate},
            ${r.feeAmount}, ${r.commissionAmount}, ${r.asset}, ${r.accruedAt},
            ${r.sourceModule},
            ${NO_PAYOUT.status}, ${NO_PAYOUT.reason}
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
}
