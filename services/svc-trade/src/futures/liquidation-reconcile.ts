import type { Amount } from '@intafaced/ledger-client';
import type { RungRecord } from './liquidation-rungs.js';

export const REALIZED_LOSS_REASON = 'futures.loss.realized';

function rungLossKey(rung: Pick<RungRecord, 'liquidationId' | 'rungId'>): string {
  return `futures.loss:${rung.liquidationId}:rung:${rung.rungId}:loss`;
}

export interface LedgerLossTx {
  idempotencyKey: string;
  meta: Record<string, unknown> | null;
}

export interface InsuranceCredit {
  idempotencyKey: string;
  reason: string;
  amount: Amount;
}

type RungMismatchKind =
  | 'loss_missing'
  | 'loss_unexpected'
  | 'from_margin'
  | 'from_insurance'
  | 'meta_unreadable';

interface RungMismatch {
  rungId: string;
  positionId: string;
  kind: RungMismatchKind;
  expected: Amount | null;
  ledger: Amount | null;
}

export interface RungLedgerReconciliation {
  checked: number;
  mismatches: RungMismatch[];
  insurance: {
    ledgerRungKeyed: Amount;
    plans: Amount;
    difference: Amount;
    ledgerOther: Amount;
  };
  clean: boolean;
}

function readAmount(value: unknown): Amount | null {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'bigint') return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

export function reconcileRungsToLedger(input: {
  rungs: readonly RungRecord[];
  ledgerLossTxs: readonly LedgerLossTx[];
  insuranceCredits: readonly InsuranceCredit[];
}): RungLedgerReconciliation {
  const txByKey = new Map(input.ledgerLossTxs.map((t) => [t.idempotencyKey, t]));
  const applied = input.rungs.filter((r) => r.state === 'applied');
  const appliedKeys = new Set(applied.map(rungLossKey));
  const mismatches: RungMismatch[] = [];

  for (const rung of applied) {
    const { marginTaken, fromInsurance } = rung.plan;
    const booked = marginTaken + fromInsurance > 0n;
    const tx = txByKey.get(rungLossKey(rung));
    const base = { rungId: rung.rungId, positionId: rung.positionId };

    if (!tx) {
      if (booked) mismatches.push({ ...base, kind: 'loss_missing', expected: marginTaken + fromInsurance, ledger: null });
      continue;
    }
    if (!booked) {
      mismatches.push({ ...base, kind: 'loss_unexpected', expected: null, ledger: null });
      continue;
    }
    const fromMargin = readAmount(tx.meta?.fromMargin);
    const ledgerInsurance = readAmount(tx.meta?.fromInsurance);
    if (fromMargin === null || ledgerInsurance === null) {
      mismatches.push({ ...base, kind: 'meta_unreadable', expected: marginTaken + fromInsurance, ledger: null });
      continue;
    }
    if (fromMargin !== marginTaken) mismatches.push({ ...base, kind: 'from_margin', expected: marginTaken, ledger: fromMargin });
    if (ledgerInsurance !== fromInsurance) {
      mismatches.push({ ...base, kind: 'from_insurance', expected: fromInsurance, ledger: ledgerInsurance });
    }
  }

  let ledgerRungKeyed = 0n;
  let ledgerOther = 0n;
  for (const credit of input.insuranceCredits) {
    if (credit.reason !== REALIZED_LOSS_REASON) continue;
    if (appliedKeys.has(credit.idempotencyKey)) ledgerRungKeyed += credit.amount;
    else ledgerOther += credit.amount;
  }
  const plans = applied.reduce((sum, r) => sum + r.plan.fromInsurance, 0n);
  const difference = ledgerRungKeyed - plans;

  return {
    checked: applied.length,
    mismatches,
    insurance: { ledgerRungKeyed, plans, difference, ledgerOther },
    clean: mismatches.length === 0 && difference === 0n,
  };
}
