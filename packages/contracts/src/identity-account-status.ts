import { z } from 'zod';
import { accountCloseReasonCodes } from './account-controls.js';
import { kycCapabilitySchema } from './identity-kyc-capabilities.js';
import { kycReasonCodeSchema } from './identity-kyc-cases.js';

export const ACCOUNT_ACTIONS = [
  'sign_in',
  'trade',
  'create_api_key',
  'change_password',
  'change_signin_methods',
  'reset_password',
  'reset_second_factor',
  'add_recovery_keys',
  'add_withdrawal_address',
  'withdraw_to_address',
  'request_level_with_switched_off_capability',
] as const;
export const accountActionSchema = z.enum(ACCOUNT_ACTIONS);
export type AccountAction = z.infer<typeof accountActionSchema>;

export const ACCOUNT_RESTRICTION_KINDS = [
  'closed',
  'staff_freeze',
  'self_freeze',
  'security_lock',
  'trading_restricted',
  'capability_off',
] as const;
export const accountRestrictionKindSchema = z.enum(ACCOUNT_RESTRICTION_KINDS);
export type AccountRestrictionKind = z.infer<typeof accountRestrictionKindSchema>;

export const SELF_FREEZE_REASONS = ['compromise', 'temporary', 'personal'] as const;
export const ACCOUNT_STATUS_REASONS = [...accountCloseReasonCodes, ...SELF_FREEZE_REASONS, 'set_by_you', 'set_by_support'] as const;
export const accountStatusReasonSchema = z.enum(ACCOUNT_STATUS_REASONS);
export type AccountStatusReason = z.infer<typeof accountStatusReasonSchema>;

export const accountLiftSchema = z.discriminatedUnion('by', [
  z.object({ by: z.literal('staff') }).strict(),
  z
    .object({
      by: z.literal('owner_after_wait'),
      availableAt: z.string().datetime({ offset: true }).nullable(),
    })
    .strict(),
  z
    .object({
      by: z.literal('owner_after_ask'),
      askedAt: z.string().datetime({ offset: true }).nullable(),
      availableAt: z.string().datetime({ offset: true }).nullable(),
    })
    .strict(),
  z.object({ by: z.literal('none') }).strict(),
  z
    .object({
      by: z.literal('owner_unlock'),
      endsAt: z.string().datetime({ offset: true }).nullable(),
    })
    .strict(),
]);
export type AccountLift = z.infer<typeof accountLiftSchema>;

export const accountRestrictionSchema = z
  .object({
    kind: accountRestrictionKindSchema,
    reasonCode: accountStatusReasonSchema.nullable(),
    since: z.string().datetime({ offset: true }).nullable(),
    blocks: z.array(accountActionSchema),
    lift: accountLiftSchema,
    capability: kycCapabilitySchema.nullable(),
    owner: z
      .object({ code: kycReasonCodeSchema, text: z.string().min(1).nullable(), guidance: z.string().min(1).nullable() })
      .strict()
      .nullable(),
    graceUntil: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .strict();
export type AccountRestriction = z.infer<typeof accountRestrictionSchema>;

export const accountStatusSchema = z
  .object({
    state: z.enum(['active', 'restricted', 'frozen_self', 'frozen', 'closed']),
    reasonCode: accountStatusReasonSchema.nullable(),
    since: z.string().datetime({ offset: true }).nullable(),
    restrictions: z.array(accountRestrictionSchema),
    canStill: z.array(accountActionSchema),
    cannot: z.array(z.object({ action: accountActionSchema, kind: accountRestrictionKindSchema }).strict()),
  })
  .strict();
export type AccountStatus = z.infer<typeof accountStatusSchema>;
