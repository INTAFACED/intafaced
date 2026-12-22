import { z } from 'zod';

export const bankApproverEligibilityInputSchema = z
  .object({
    accountId: z.string().guid(),
    userId: z.string().min(1).max(128),
  })
  .strict();
export type BankApproverEligibilityInput = z.infer<typeof bankApproverEligibilityInputSchema>;

export const bankApproverEligibilitySchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('eligible'), role: z.string().min(1).max(64) }).strict(),
  z.object({ state: z.literal('role_cannot_approve'), role: z.string().min(1).max(64) }).strict(),
  z.object({ state: z.literal('not_a_member') }).strict(),
  z.object({ state: z.literal('account_closed') }).strict(),
  z.object({ state: z.literal('no_such_account') }).strict(),
]);
export type BankApproverEligibility = z.infer<typeof bankApproverEligibilitySchema>;

export type BankApproverEligibilityResult =
  BankApproverEligibility | { readonly state: 'unavailable'; readonly code: 'bank.approver_eligibility_unavailable' };

export interface BankApproverEligibilityPort {
  check(input: BankApproverEligibilityInput): Promise<BankApproverEligibilityResult>;
}
