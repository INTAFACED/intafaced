import type { Queryable } from '@intafaced/db';
import { z } from 'zod';
import type { SettlementStatus } from '../payment-service.js';
import { PayError } from './internal.js';

export const SETTLEMENT_MOVES: Readonly<Record<SettlementStatus, readonly SettlementStatus[]>> = {
  pending: ['posted', 'failed'],
  posted: ['paid_out', 'failed'],
  failed: ['paid_out', 'failed'],
  paid_out: [],
};

const STATUSES = ['pending', 'posted', 'paid_out', 'failed'] as const satisfies readonly SettlementStatus[];
const CurrentStatus = z.object({ status: z.enum(STATUSES) });

export function settlementPredecessors(to: SettlementStatus): SettlementStatus[] {
  return STATUSES.filter((from) => SETTLEMENT_MOVES[from].includes(to));
}

export type SettlementMove =
  | { readonly to: 'posted' }
  | { readonly to: 'paid_out'; readonly payoutMethod: string; readonly payoutRef: string }
  | { readonly to: 'failed'; readonly failureCode: string; readonly payoutAttempts?: number };

export class SettlementMoveError extends PayError {
  constructor(
    readonly settlementId: string,
    readonly to: SettlementStatus,
    readonly from: SettlementStatus | null,
  ) {
    super(
      from === null
        ? `Settlement ${settlementId} not found; cannot move it to ${to}`
        : `Settlement ${settlementId} cannot go from ${from} to ${to}`,
      'pay.invalid_transition',
      { settlementId, from, to },
    );
    this.name = 'SettlementMoveError';
  }
}

export async function moveSettlement(tx: Queryable, settlementId: string, move: SettlementMove): Promise<void> {
  const from = settlementPredecessors(move.to);
  let moved: readonly unknown[];
  switch (move.to) {
    case 'posted':
      moved = await tx`
        UPDATE pay.settlements
           SET status = 'posted', payout_method = 'ledger', settled_at = COALESCE(settled_at, now()), updated_at = now()
         WHERE id = ${settlementId} AND status::text = ANY(${from})
        RETURNING id`;
      break;
    case 'paid_out':
      moved = await tx`
        UPDATE pay.settlements
           SET status = 'paid_out', payout_method = ${move.payoutMethod}, payout_ref = ${move.payoutRef},
               sent_at = COALESCE(sent_at, now()), failed_at = NULL, failure_code = NULL, updated_at = now()
         WHERE id = ${settlementId} AND status::text = ANY(${from})
        RETURNING id`;
      break;
    case 'failed':
      moved = await tx`
        UPDATE pay.settlements
           SET status = 'failed', payout_attempts = COALESCE(${move.payoutAttempts ?? null}::int, payout_attempts),
               failed_at = now(), failure_code = ${move.failureCode}, updated_at = now()
         WHERE id = ${settlementId} AND status::text = ANY(${from})
        RETURNING id`;
      break;
    default: {
      const unhandled: never = move;
      throw new Error(`unhandled settlement move ${JSON.stringify(unhandled)}`);
    }
  }
  if (moved.length > 0) return;
  const rows = CurrentStatus.array().parse(await tx`SELECT status FROM pay.settlements WHERE id = ${settlementId}`);
  throw new SettlementMoveError(settlementId, move.to, rows[0]?.status ?? null);
}
