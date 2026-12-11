import { z } from 'zod';

export const ACTION_APPROVAL_POLICY_UNSET = 'action_approval.policy_unset' as const;
export const ACTION_APPROVAL_POLICY_CHANGED = 'action_approval.policy_changed' as const;
export const ACTION_APPROVAL_AUDIENCE_MISMATCH = 'action_approval.audience_mismatch' as const;
export const ACTION_APPROVAL_ALREADY_APPROVED = 'action_approval.already_approved' as const;

export const POLICY_GOVERNED_ACTION_TYPES = [
  'ops.ledger.reverse',
  'ops.ledger.adjust',
  'identity.staff.invite',
  'identity.staff.disable',
  'identity.staff.remove',
  'identity.roles.define',
  'identity.roles.assign',
  'identity.roles.unassign',
] as const;
export type PolicyGovernedActionType = (typeof POLICY_GOVERNED_ACTION_TYPES)[number];

export function governedActionTypeOf(actionType: string): PolicyGovernedActionType | null {
  const norm = actionType.trim().toLowerCase();
  return (POLICY_GOVERNED_ACTION_TYPES as readonly string[]).includes(norm) ? (norm as PolicyGovernedActionType) : null;
}

export function isPolicyGovernedActionType(actionType: string): boolean {
  return governedActionTypeOf(actionType) !== null;
}

export const approvalPolicyAudienceSchema = z.enum(['founder', 'operator', 'trade_ops']);
export type ApprovalPolicyAudience = z.infer<typeof approvalPolicyAudienceSchema>;

export const actionApprovalPolicySchema = z.object({
  requiredApprovals: z.number().int().min(1),
  approverAudience: approvalPolicyAudienceSchema,
  applier: z.string().min(1).max(64),
  maxAgeSeconds: z.number().int().min(1),
  version: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});
export type ActionApprovalPolicy = z.infer<typeof actionApprovalPolicySchema>;

const rowOrigin = {
  source: z.enum(['deployment', 'console']).optional(),
  rowVersion: z
    .string()
    .regex(/^(?:0|[1-9]\d{0,9})$/)
    .optional(),
};

export const actionApprovalPolicyEntrySchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('set'),
    actionType: z.enum(POLICY_GOVERNED_ACTION_TYPES),
    policy: actionApprovalPolicySchema,
    ...rowOrigin,
  }),
  z.object({
    state: z.literal('unset'),
    actionType: z.enum(POLICY_GOVERNED_ACTION_TYPES),
    code: z.literal(ACTION_APPROVAL_POLICY_UNSET),
    ...rowOrigin,
  }),
]);
export type ActionApprovalPolicyEntry = z.infer<typeof actionApprovalPolicyEntrySchema>;

export const actionApprovalPoliciesReadSchema = z.object({
  policies: z.array(actionApprovalPolicyEntrySchema),
});
export type ActionApprovalPoliciesRead = z.infer<typeof actionApprovalPoliciesReadSchema>;

export const APPROVAL_POLICY_SET_ACTION_TYPE = 'identity.approval_policy.set' as const;

export const CONSOLE_SETTABLE_POLICY_ACTION_TYPES = [
  'identity.staff.invite',
  'identity.staff.disable',
  'identity.staff.remove',
  'identity.roles.define',
  'identity.roles.assign',
  'identity.roles.unassign',
] as const satisfies readonly PolicyGovernedActionType[];
export type ConsoleSettablePolicyActionType = (typeof CONSOLE_SETTABLE_POLICY_ACTION_TYPES)[number];

export function isConsoleSettablePolicyActionType(actionType: string): actionType is ConsoleSettablePolicyActionType {
  return (CONSOLE_SETTABLE_POLICY_ACTION_TYPES as readonly string[]).includes(actionType);
}

export const approvalPolicySetFieldsSchema = z
  .object({
    actionType: z.enum(CONSOLE_SETTABLE_POLICY_ACTION_TYPES),
    requiredApprovals: z.string().trim().max(12),
    approverAudience: z.string().trim().max(32),
    applier: z.string().trim().max(64),
    maxAgeSeconds: z.string().trim().max(12),
    expectedVersion: z.string().regex(/^(?:0|[1-9]\d{0,9})$/),
  })
  .strict();
export type ApprovalPolicySetFields = z.infer<typeof approvalPolicySetFieldsSchema>;

export const approvalPolicySetInputSchema = approvalPolicySetFieldsSchema
  .extend({ approvalId: z.string().min(1).max(128), operationId: z.string().min(1).max(128) })
  .strict();
export type ApprovalPolicySetInput = z.infer<typeof approvalPolicySetInputSchema>;

export function approvalPolicySetPayloadFields(v: ApprovalPolicySetFields): Record<string, string> {
  return {
    actionType: v.actionType,
    requiredApprovals: v.requiredApprovals.trim(),
    approverAudience: v.approverAudience.trim(),
    applier: v.applier.trim(),
    maxAgeSeconds: v.maxAgeSeconds.trim(),
    expectedVersion: v.expectedVersion,
  };
}

export const approvalPolicySetResultSchema = z.object({ entry: actionApprovalPolicyEntrySchema }).strict();

export const approvalPolicyRowsReadSchema = z.object({ policies: z.array(actionApprovalPolicyEntrySchema) });
export type ApprovalPolicySetResult = z.infer<typeof approvalPolicySetResultSchema>;
