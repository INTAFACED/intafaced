import type { Queryable } from '@intafaced/db';
import { randomUUID } from 'node:crypto';
import { writeOperatorAudit } from './common.js';

export interface StatusTransitionInput {
  readonly marketId: string;
  readonly fromStatus: string;
  readonly toStatus: string;
  readonly operatorId?: string | null;
  readonly approverId?: string | null;
  readonly reason?: string | null;
}

export async function recordMarketStatusTransition(sql: Queryable, input: StatusTransitionInput): Promise<void> {
  if (input.fromStatus === input.toStatus) return;
  const id = randomUUID();
  const at = new Date();
  const reason = input.reason?.trim() || 'setMarketStatus';
  await sql`INSERT INTO trade.market_status_transitions (
    id, market_id, from_status, to_status, operator_id, approver_id, reason, occurred_at
  ) VALUES (
    ${id}, ${input.marketId}, ${input.fromStatus}, ${input.toStatus},
    ${input.operatorId ?? null}, ${input.approverId ?? null}, ${reason}, ${at.toISOString()}
  )`;
  await writeOperatorAudit(
    sql,
    {
      kind: 'market_status',
      operatorId: input.operatorId ?? 'system',
      accountId: null,
      objectId: input.marketId,
      approverId: input.approverId ?? null,
      reason,
      detail: { from: input.fromStatus, to: input.toStatus, transitionId: id },
    },
    at,
  );
}
