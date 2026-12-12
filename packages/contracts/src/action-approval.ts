import { z } from 'zod';

export const ACTION_APPROVAL_NOT_AUTHORITY = 'action_approval.names_are_not_authority' as const;

export const actionApprovalStatusSchema = z.enum(['PENDING', 'APPROVED', 'CONSUMED', 'REJECTED', 'EXPIRED', 'REVOKED']);
export type ActionApprovalStatus = z.infer<typeof actionApprovalStatusSchema>;

export const actionApprovalKindSchema = z.enum(['four_eyes', 'same_person']);
export type ActionApprovalKind = z.infer<typeof actionApprovalKindSchema>;

export const SAME_PERSON_ACTION_TYPES = [
  'bank.step_up.transfers.toUser',
  'bank.step_up.transfers.create',
  'bank.step_up.transfers.scheduleToUser',
  'bank.step_up.transfers.schedule',
  'bank.step_up.business.runPayroll',
  'bank.step_up.business.proposeTransfer',
  'bank.step_up.business.approve',
  'bank.step_up.business.addMember',
  'bank.step_up.business.removeMember',
  'bank.step_up.business.setMemberRole',
  'bank.step_up.businessTeam.propose',
  'bank.step_up.businessTeam.approve',
  'bank.step_up.businessTeam.invite',
  'bank.step_up.businessTeam.acceptInvite',
  'bank.step_up.businessTeam.assignRole',
  'bank.step_up.businessBills.pay',
  'bank.step_up.businessPayouts.confirmRun',
  'bank.step_up.businessPayouts.approveRun',
  'bank.step_up.businessPayouts.payBatch',
  'bank.step_up.businessCards.approveAndPay',
  'bank.step_up.businessBooks.exportStatement',
  'bank.step_up.cards.unfreeze',
  'bank.step_up.cards.issue',
  'bank.step_up.cards.setLimits',
  'bank.step_up.cards.reveal',
  'bank.step_up.cards.pinReveal',
  'bank.step_up.cards.pinSet',
  'bank.step_up.cards.activate',
  'bank.step_up.cards.order',
  'bank.step_up.cards.updateShipping',
  'bank.step_up.ramps.offramp',
  'bank.step_up.ownMoves.toWallet',
  'bank.step_up.ramps.setWithdrawDestination',
  'pay.step_up.payoutDestination.set',
  'pay.step_up.receivingWallet.save',
  'bank.step_up.bills.pay',
  'bank.step_up.bills.recurring',
  'bank.step_up.global.send',
  'identity.step_up.email_change',
  'identity.step_up.phone_change',
  'identity.step_up.phone_remove',
  'identity.step_up.close_account',
  'identity.step_up.passkey_add',
  'identity.step_up.passkey_remove',
  'identity.step_up.passkey_rename',
  'identity.step_up.passkey_purposes',
  'identity.step_up.passkey_second_step',
  'identity.step_up.totp_add',
  'identity.step_up.totp_replace',
  'identity.step_up.totp_disable',
  'identity.step_up.recovery_codes_regenerate',
  'identity.step_up.password_change_with_second_factor',
  'identity.step_up.fund_password_set',
  'identity.step_up.limits_loosen',
  'identity.step_up.self_freeze_lift',
  'identity.step_up.trusted_device_remove',
  'identity.step_up.trusted_device_approve',
  'identity.step_up.link_method',
  'identity.step_up.unlink_method',
  'identity.step_up.recovery_key_change',
  'identity.step_up.device_key_add',
  'identity.step_up.sub_account_delete',
  'identity.step_up.sub_account_edit',
  'identity.step_up.anti_phishing_set',
  'identity.step_up.security_lock_unlock',
  'p2p.step_up.trades.take',
  'p2p.step_up.trades.confirmReceived',
  'p2p.step_up.instruments.change',
  'trade.step_up.bots.grid.withdrawProfit',
  'trade.step_up.copy.flatten',
  'trade.step_up.venue.withdraw',
  'trade.step_up.venue.agentAccount',
  'trade.step_up.venue.agentConnect',
  'token.step_up.governance.setRole',
] as const;

export function samePersonTargetService(
  actionType: string,
): 'svc-bank' | 'svc-pay' | 'svc-identity' | 'svc-p2p' | 'svc-trade' | 'svc-token' {
  if (actionType.startsWith('pay.step_up.')) return 'svc-pay';
  if (actionType.startsWith('token.step_up.')) return 'svc-token';
  if (actionType.startsWith('trade.step_up.')) return 'svc-trade';
  if (actionType.startsWith('p2p.step_up.')) return 'svc-p2p';
  if (actionType.startsWith('identity.step_up.')) return 'svc-identity';
  return 'svc-bank';
}
export type SamePersonActionType = (typeof SAME_PERSON_ACTION_TYPES)[number];

export function isSamePersonActionType(actionType: string): actionType is SamePersonActionType {
  return (SAME_PERSON_ACTION_TYPES as readonly string[]).includes(actionType);
}

export const SAME_PERSON_APPROVAL_TTL_SECONDS = 300;

export const actionApprovalSchema = z.object({
  approvalId: z.string().min(1).max(128),
  actionType: z.string().min(1).max(128),
  targetService: z.string().min(1).max(64),
  targetId: z.string().min(1).max(256),
  expectedVersion: z.string().min(1).max(128),
  payloadHash: z.string().min(1).max(128),
  requesterId: z.string().min(1).max(128),
  approverId: z.string().min(1).max(128).nullable(),
  policyVersion: z.string().min(1).max(128),
  createdAt: z.string().datetime({ offset: true }),
  expiresAt: z.string().datetime({ offset: true }),
  status: actionApprovalStatusSchema,
  operationId: z.string().min(1).max(128),
  kind: actionApprovalKindSchema.optional(),
  approverIsFounder: z.boolean().optional(),
  requesterIsFounder: z.boolean().optional(),
  consumedAt: z.string().datetime({ offset: true }).optional(),
  consumedByRequestId: z.string().min(1).max(128).optional(),
  consumption: z.literal('already_consumed_by_this_request').optional(),
  approvalsRequired: z.number().int().min(1).optional(),
  approvalsGiven: z.number().int().min(0).optional(),
});
export type ActionApproval = z.infer<typeof actionApprovalSchema>;

export const actionApprovalProposeInputSchema = z.object({
  actionType: z.string().min(1).max(128),
  targetService: z.string().min(1).max(64),
  targetId: z.string().min(1).max(256),
  expectedVersion: z.string().min(1).max(128),
  payloadHash: z.string().min(1).max(128),
  policyVersion: z.string().min(1).max(128),
});
export type ActionApprovalProposeInput = z.infer<typeof actionApprovalProposeInputSchema>;

export const actionApprovalIdInputSchema = z
  .object({
    approvalId: z.string().min(1).max(128),
  })
  .strict();
export type ActionApprovalIdInput = z.infer<typeof actionApprovalIdInputSchema>;

export const actionApprovalApproveInputSchema = z
  .object({
    approvalId: z.string().min(1).max(128),
    expectedPayloadHash: z.string().min(1).max(128),
  })
  .strict();
export type ActionApprovalApproveInput = z.infer<typeof actionApprovalApproveInputSchema>;

export const actionApprovalConsumeInputSchema = z.object({
  approvalId: z.string().min(1).max(128),
  operationId: z.string().min(1).max(128),
  payloadHash: z.string().min(1).max(128),
  targetService: z.string().min(1).max(64),
  targetId: z.string().min(1).max(256),
  expectedVersion: z.string().min(1).max(128),
  principalUserId: z.string().min(1).max(128).optional(),
  principalSessionId: z.string().min(1).max(128).optional(),
  requestId: z.string().min(1).max(128).optional(),
  consumerPrincipalId: z.string().min(1).max(128).optional(),
});
export type ActionApprovalConsumeInput = z.infer<typeof actionApprovalConsumeInputSchema>;

export function namesAreNotActionApproval(input: {
  readonly actorId?: string | null;
  readonly confirmOperatorId?: string | null;
  readonly confirmActorId?: string | null;
}): true {
  void input;
  return true;
}

export function isConsumableApproval(row: ActionApproval): boolean {
  if (row.status !== 'APPROVED' || row.approverId === null) return false;
  if (row.kind === 'same_person') return row.approverId === row.requesterId;
  return row.approverId !== row.requesterId;
}

export function approvalCannotExecute(row: ActionApproval): boolean {
  return !isConsumableApproval(row);
}

export const PROTECTIVE_OPERATOR_APPROVALS: readonly {
  readonly actionType: string;
  readonly targetService: string;
  readonly targetVerb: string;
}[] = [
  { actionType: 'matching.halt', targetService: 'svc-matching', targetVerb: 'halt' },
  { actionType: 'matching.halt_all', targetService: 'svc-matching', targetVerb: 'halt_all' },
  { actionType: 'matching.reduce_only', targetService: 'svc-matching', targetVerb: 'reduce_only' },
  { actionType: 'matching.post_only', targetService: 'svc-matching', targetVerb: 'post_only' },
  { actionType: 'ledger.freeze', targetService: 'svc-ledger', targetVerb: 'posting_freeze' },
  { actionType: 'execution.halt', targetService: 'svc-execution', targetVerb: 'halt' },
];

export type FounderApprovalSubject = {
  readonly actionType: string;
  readonly targetService: string;
  readonly targetId: string;
};

const normApproval = (value: string): string => value.trim().toLowerCase();

const verbOfTarget = (targetId: string): string => {
  const normalized = normApproval(targetId);
  const colon = normalized.indexOf(':');
  return colon === -1 ? normalized : normalized.slice(0, colon);
};

export function isProtectiveOperatorApproval(subject: FounderApprovalSubject): boolean {
  const type = normApproval(subject.actionType);
  const service = normApproval(subject.targetService);
  const verb = verbOfTarget(subject.targetId);
  return PROTECTIVE_OPERATOR_APPROVALS.some((row) => row.actionType === type && row.targetService === service && row.targetVerb === verb);
}

export type FounderAttestationVerdict = { readonly ok: true } | { readonly ok: false; readonly reason: 'missing' | 'forged' };

function sameBinding(left: string, right: string): boolean {
  return left.trim() === right.trim();
}

function namesThisAction(row: ActionApproval, subject: FounderApprovalSubject): boolean {
  return normApproval(row.actionType) === normApproval(subject.actionType);
}

function distinctParties(row: ActionApproval): boolean {
  const approver = row.approverId?.trim() ?? '';
  const requester = row.requesterId.trim();
  return approver.length > 0 && approver.toLowerCase() !== requester.toLowerCase();
}

export function founderAttestationVerdict(row: ActionApproval, subject: FounderApprovalSubject): FounderAttestationVerdict {
  if (isProtectiveOperatorApproval(subject)) return { ok: true };
  if (
    row.status !== 'CONSUMED' ||
    !sameBinding(row.targetService, subject.targetService) ||
    !sameBinding(row.targetId, subject.targetId) ||
    !namesThisAction(row, subject) ||
    !distinctParties(row)
  ) {
    return { ok: false, reason: 'forged' };
  }
  if (row.approverIsFounder === undefined && row.requesterIsFounder === undefined) {
    return { ok: false, reason: 'missing' };
  }
  if (row.approverIsFounder !== true || row.requesterIsFounder !== true) {
    return { ok: false, reason: 'forged' };
  }
  return { ok: true };
}
