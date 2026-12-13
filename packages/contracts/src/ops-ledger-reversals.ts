import { z } from 'zod';

export const OPS_LEDGER_REVERSE_ACTION = 'ops.ledger.reverse' as const;
export const OPS_LEDGER_REVERSE_TARGET_SERVICE = 'svc-ops' as const;

export const OPS_REVERSAL_STORAGE_UNCONFIGURED = 'ops.reversal_storage_unconfigured' as const;
export const OPS_REVERSAL_LEDGER_UNCONFIGURED = 'ops.reversal_ledger_unconfigured' as const;
export const OPS_REVERSAL_ALREADY_REVERSED = 'ops.reversal_already_reversed' as const;
export const OPS_REVERSAL_NOT_FOUND = 'ops.reversal_not_found' as const;
export const OPS_REVERSAL_STATE_ILLEGAL = 'ops.reversal_state_illegal' as const;
export const OPS_REVERSAL_REQUESTER_ONLY = 'ops.reversal_requester_only' as const;
export const OPS_REVERSAL_SAME_PERSON = 'action_approval.same_person' as const;

export const OPS_REVERSAL_REASON_MAX = 500;
export const OPS_REVERSAL_CASE_REF_MAX = 128;

export function opsReversalTargetId(requestNo: string): string {
  return `reversal:${requestNo}`;
}

export function opsReversalApprovalFields(request: {
  readonly requestNo: string;
  readonly originalTxId: string;
  readonly reason: string;
  readonly caseRef: string;
}): Record<string, string> {
  const { requestNo, originalTxId, reason, caseRef } = request;
  return { targetId: opsReversalTargetId(requestNo), originalTxId, reason, caseRef };
}

const iso = z.string().datetime({ offset: true });
const txId = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'a lowercase transaction id');
const requestNo = z.string().regex(/^[1-9][0-9]{0,18}$/, 'a reversal request number');
const reason = z
  .string()
  .max(OPS_REVERSAL_REASON_MAX)
  .regex(/^\S(?:[\s\S]*\S)?$/, 'a reason with no space at either end');
const caseRef = z
  .string()
  .max(OPS_REVERSAL_CASE_REF_MAX)
  .regex(/^\S(?:[\s\S]*\S)?$/, 'a case reference with no space at either end');

export const OPS_REVERSAL_STATES = ['intent', 'posting', 'pending_retry', 'posted', 'refused'] as const;
export type OpsReversalState = (typeof OPS_REVERSAL_STATES)[number];

export const opsLedgerReversalSchema = z.object({
  requestNo,
  originalTxId: txId,
  ordinal: requestNo,
  reason: z.string(),
  caseRef: z.string(),
  state: z.enum(OPS_REVERSAL_STATES),
  requestedBy: z.string(),
  requestedAt: iso,
  approverId: z.string().nullable(),
  approvedAt: iso.nullable(),
  ledgerKey: z.string(),
  reversingTxId: txId.nullable(),
  code: z.string().nullable(),
  reversedBy: txId.nullable(),
  attempts: z.number().int().min(0),
  lastAttemptAt: iso.nullable(),
  settledAt: iso.nullable(),
});
export type OpsLedgerReversal = z.infer<typeof opsLedgerReversalSchema>;

export const opsReversalRequestInputSchema = z.object({ originalTxId: txId, reason, caseRef });
export type OpsReversalRequestInput = z.infer<typeof opsReversalRequestInputSchema>;

export const opsReversalExecuteInputSchema = z.object({
  requestNo,
  approvalId: z.string().min(1).max(128),
  operationId: z.string().min(1).max(128),
});
export type OpsReversalExecuteInput = z.infer<typeof opsReversalExecuteInputSchema>;

export const opsReversalGetInputSchema = z.object({ requestNo });

export const opsReversalListInputSchema = z.object({ originalTxId: txId, limit: z.number().int().min(1).max(100) });
export const opsReversalListSchema = z.object({ reversals: z.array(opsLedgerReversalSchema), asOf: iso });
export type OpsReversalList = z.infer<typeof opsReversalListSchema>;
