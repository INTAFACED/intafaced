import { z } from 'zod';

export const SUPPORT_VERIFICATION_CHECKS_REQUIRED = 2;

export const SUPPORT_VERIFICATION_CHECK_KINDS = ['email', 'client_order_id', 'withdrawal_id', 'deposit_id'] as const;
export type SupportVerificationCheckKind = (typeof SUPPORT_VERIFICATION_CHECK_KINDS)[number];

export const SUPPORT_VERIFICATION_RECORD_KINDS = ['client_order_id', 'withdrawal_id', 'deposit_id'] as const;

export const SUPPORT_VERIFICATION_CHECK_OWNER: Readonly<Record<SupportVerificationCheckKind, 'svc-identity' | 'svc-trade' | 'svc-pay'>> = {
  email: 'svc-identity',
  client_order_id: 'svc-trade',
  withdrawal_id: 'svc-pay',
  deposit_id: 'svc-pay',
};

export const SUPPORT_DISCLOSURE_KINDS = ['balance', 'fills', 'destination'] as const;
export type SupportDisclosureKind = (typeof SUPPORT_DISCLOSURE_KINDS)[number];
export const SUPPORT_DISCLOSURE_OWNER: Readonly<Record<SupportDisclosureKind, 'svc-trade' | 'svc-pay'>> = {
  balance: 'svc-trade',
  fills: 'svc-trade',
  destination: 'svc-pay',
};

export const SUPPORT_VERIFICATION_ERROR_CODES = [
  'support.verification_checks_required',
  'support.verification_mismatch',
  'support.disclosure_unwired',
  'support.verification_attempts_unset',
  'support.verification_attempts_exhausted',
  'support.read_grant_required',
  'support.read_withdrawal_unlinked',
] as const;
export type SupportVerificationErrorCode = (typeof SUPPORT_VERIFICATION_ERROR_CODES)[number];

const ticketId = z.string().guid();

export const supportRecordVerificationCheckInputSchema = z.discriminatedUnion('kind', [
  z.object({ ticketId, kind: z.literal('email'), value: z.string().trim().max(254).email() }).strict(),
  z
    .object({
      ticketId,
      kind: z.literal('client_order_id'),
      value: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9._:-]{1,64}$/, 'a client order id is 1 to 64 letters, digits, dots, colons, dashes or underscores'),
    })
    .strict(),
  z.object({ ticketId, kind: z.literal('withdrawal_id'), value: z.string().trim().guid() }).strict(),
  z.object({ ticketId, kind: z.literal('deposit_id'), value: z.string().trim().guid() }).strict(),
]);
export type SupportRecordVerificationCheckInput = z.infer<typeof supportRecordVerificationCheckInputSchema>;

export const supportVerificationCheckSchema = z
  .object({
    ticketId,
    kind: z.enum(SUPPORT_VERIFICATION_CHECK_KINDS),
    matched: z.boolean(),
    checkedBy: z.string().min(1).max(128),
    checkedAt: z.string().datetime(),
  })
  .strict();
export type SupportVerificationCheck = z.infer<typeof supportVerificationCheckSchema>;

export const supportTicketOnlyInputSchema = z.object({ ticketId }).strict();

export const supportDisclosureReadInputSchema = z.object({ ticketId, kind: z.enum(SUPPORT_DISCLOSURE_KINDS) }).strict();
export type SupportDisclosureReadInput = z.infer<typeof supportDisclosureReadInputSchema>;

export const supportVerificationChecksSchema = z
  .object({
    required: z.literal(SUPPORT_VERIFICATION_CHECKS_REQUIRED),
    matched: z.number().int().min(0).max(SUPPORT_VERIFICATION_CHECKS_REQUIRED),
    attemptsAllowed: z.number().int().positive().nullable(),
    attemptsUsed: z.number().int().min(0),
    checks: z.array(supportVerificationCheckSchema),
  })
  .strict();
export type SupportVerificationChecks = z.infer<typeof supportVerificationChecksSchema>;

export function matchedVerificationCount(checks: readonly Pick<SupportVerificationCheck, 'kind' | 'matched'>[]): number {
  const email = checks.some((c) => c.matched && c.kind === 'email');
  const record = checks.some((c) => c.matched && (SUPPORT_VERIFICATION_RECORD_KINDS as readonly string[]).includes(c.kind));
  return (email ? 1 : 0) + (record ? 1 : 0);
}
