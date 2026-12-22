import { z } from 'zod';
import { currentAuthorityInputSchema, operationAdmissionInputSchema } from './account-controls.js';

const id = z.string().guid();
const version = z.string().regex(/^(0|[1-9][0-9]*)$/);
const timestamp = z.string().datetime({ offset: true });

export const identityOperationAuthoritySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('credential'), subject: currentAuthorityInputSchema }).strict(),
  z.object({ kind: z.literal('delegation'), parentGrantId: id }).strict(),
  z.object({ kind: z.literal('standing_instruction'), instructionId: id, ownerService: z.enum(['svc-bank', 'svc-trade']) }).strict(),
]);

export const identityOperationIntentSchema = operationAdmissionInputSchema
  .extend({ authority: identityOperationAuthoritySchema })
  .strict()
  .superRefine((input, ctx) => {
    const authority = input.authority;
    if (authority.kind === 'credential' && authority.subject.userId !== input.operation.userId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['authority'], message: 'Credential must belong to the operation owner' });
    }
    if (
      authority.kind === 'delegation' &&
      (input.operation.service !== 'svc-trade' || !['algo.child', 'copy.mirror'].includes(input.operation.kind))
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['authority'], message: 'Delegation is limited to fresh trading children' });
    }
    if (authority.kind === 'standing_instruction' && (input.operation.service !== 'svc-trade' || input.operation.kind !== 'order.place')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['authority'],
        message: 'A standing instruction is limited to one order placement',
      });
    }
  });
export type IdentityOperationIntent = z.infer<typeof identityOperationIntentSchema>;

export const identityOperationDecisionInputSchema = z
  .object({ mode: z.enum(['grant', 'resolve_or_cancel']), intent: identityOperationIntentSchema })
  .strict();
export type IdentityOperationDecisionInput = z.infer<typeof identityOperationDecisionInputSchema>;

const decisionFields = { intent: identityOperationIntentSchema, decidedAt: timestamp };
export const identityOperationGrantSchema = z
  .object({ ...decisionFields, status: z.literal('granted'), grantId: id, identityVersion: version })
  .strict();
export type IdentityOperationGrant = z.infer<typeof identityOperationGrantSchema>;

export const identityOperationDecisionSchema = z
  .discriminatedUnion('status', [
    identityOperationGrantSchema,
    z
      .object({
        ...decisionFields,
        status: z.literal('cancelled'),
        code: z.enum([
          'admission.cancelled',
          'auth.account_frozen',
          'auth.credential_denied',
          'auth.sub_account_denied',
          'trade.account_restricted',
          'trade.capability_inactive',
          'identity.account_frozen_self',
        ]),
      })
      .strict(),
    z.object({ status: z.literal('conflict'), code: z.literal('operation.conflict') }).strict(),
    z.object({ status: z.literal('unavailable'), code: z.literal('authority.unavailable') }).strict(),
  ])
  .superRefine((decision, ctx) => {
    if (
      decision.status === 'cancelled' &&
      (decision.code === 'trade.account_restricted' ||
        decision.code === 'trade.capability_inactive' ||
        decision.code === 'identity.account_frozen_self') &&
      decision.intent.operation.service !== 'svc-trade'
    )
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['code'], message: 'A trading restriction cancels only svc-trade operations' });
  });
export type IdentityOperationDecision = z.infer<typeof identityOperationDecisionSchema>;

export interface IdentityOperationDecisionPort {
  decide(input: IdentityOperationDecisionInput): Promise<IdentityOperationDecision>;
}
