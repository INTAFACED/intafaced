import { z } from 'zod';
import type { ProcedureInput } from '@intafaced/contracts/procedure';
import {
  PAY_ALLOWLIST_LIST_ENTRIES,
  PAY_ALLOWLIST_LIST_FOR_TEAM,
  PAY_ALLOWLIST_PROPOSE_ADD,
  PAY_ALLOWLIST_PROPOSE_DELETE,
  PAY_ALLOWLIST_PROPOSE_POLICY,
  PAY_ALLOWLIST_SET_MODE,
} from '@intafaced/contracts/pay-allowlist-procedures';
import {
  payAllowlistChangeSchema,
  payAllowlistEntrySchema,
  payAllowlistModeSchema,
  payAllowlistPolicySchema,
  payAllowlistSetModeResultSchema,
} from '@intafaced/contracts/pay-money-room';

const id = z.string().guid();
const limit = z.number().int().min(1).max(200);

export type ChangeOp = z.output<typeof payAllowlistChangeSchema>['op'];
export type ChangeStatus = z.output<typeof payAllowlistChangeSchema>['status'];

export type ProposeAddInput = ProcedureInput<typeof PAY_ALLOWLIST_PROPOSE_ADD>;
export type ProposeDeleteInput = ProcedureInput<typeof PAY_ALLOWLIST_PROPOSE_DELETE>;
export type SetModeInput = ProcedureInput<typeof PAY_ALLOWLIST_SET_MODE>;
export type ProposePolicyInput = ProcedureInput<typeof PAY_ALLOWLIST_PROPOSE_POLICY>;
export type ListInput = ProcedureInput<typeof PAY_ALLOWLIST_LIST_ENTRIES>;
export type ListForTeamInput = ProcedureInput<typeof PAY_ALLOWLIST_LIST_FOR_TEAM>;

export const setQuorumInputSchema = z
  .object({ userId: id, teamAccountId: id, requiredApprovals: z.number().int().min(1).max(100) })
  .strict();
export type SetQuorumInput = z.infer<typeof setQuorumInputSchema>;
export const userQueryInputSchema = z.object({ userId: id, limit: limit.optional(), after: id.optional() }).strict();
export const suspendInputSchema = z.object({ entryId: id, reason: z.string().min(1).max(200) }).strict();
export const resumeInputSchema = z.object({ entryId: id }).strict();

export const quorumViewSchema = z.object({
  userId: id,
  teamAccountId: id,
  requiredApprovals: z.number().int(),
  setBy: z.string(),
  setAt: z.string().datetime({ offset: true }),
});
export type QuorumView = z.infer<typeof quorumViewSchema>;

export type EntryView = z.input<typeof payAllowlistEntrySchema>;
export type ChangeView = z.input<typeof payAllowlistChangeSchema>;
export type ModeView = z.input<typeof payAllowlistModeSchema>;
export type PolicyView = z.input<typeof payAllowlistPolicySchema>;
export type SetModeResult = z.input<typeof payAllowlistSetModeResultSchema>;
