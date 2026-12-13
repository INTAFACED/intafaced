import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const STAFF_HOLD_TARGET_SERVICE = 'svc-ops' as const;
export const STAFF_HOLD_ACTIONS = ['ops.hold.release', 'ops.hold.confirm'] as const;
export type StaffHoldAction = (typeof STAFF_HOLD_ACTIONS)[number];

export const STAFF_HOLD_STORAGE_UNCONFIGURED = 'ops.hold_storage_unconfigured' as const;
export const STAFF_HOLD_LEDGER_UNCONFIGURED = 'ops.hold_ledger_unconfigured' as const;
export const STAFF_HOLD_STATE_ILLEGAL = 'ops.hold_state_illegal' as const;
export const STAFF_HOLD_AMOUNT_EXCEEDS_REMAINING = 'ops.hold_amount_exceeds_remaining' as const;
export const STAFF_HOLD_EXPIRY_UNSET = 'ops.hold_expiry_unset' as const;
export const STAFF_HOLD_EXPIRY_TOO_LONG = 'ops.hold_expiry_too_long' as const;
export const STAFF_HOLD_CONFIRM_ACCOUNT_UNSET = 'owner.decision' as const;
export const STAFF_HOLD_NOT_FOUND = 'ops.hold_not_found' as const;

export const STAFF_HOLD_REASON_MAX = 80;
export const STAFF_HOLD_AMOUNT_PATTERN = /^(0|[1-9]\d{0,19})(\.\d{1,18})?$/;
export const STAFF_HOLD_ASSET_PATTERN = /^[A-Z][A-Z0-9]{1,11}$/;

export function normaliseStaffHoldAmount(value: string): string {
  if (!value.includes('.')) return value;
  const trimmed = value.replace(/0+$/, '').replace(/\.$/, '');
  return trimmed === '' ? '0' : trimmed;
}

export function staffHoldTargetId(holdNo: string): string {
  return `hold:${holdNo}`;
}

export function staffHoldReleaseFields(holdNo: string, amount: string): Record<string, string> {
  return { targetId: staffHoldTargetId(holdNo), amount };
}

export function staffHoldConfirmFields(holdNo: string): Record<string, string> {
  return { targetId: staffHoldTargetId(holdNo) };
}

const iso = z.string().datetime({ offset: true });
const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'a lowercase account id');
const holdNo = z.string().regex(/^[1-9][0-9]{0,18}$/, 'a hold number');
const amount = z
  .string()
  .regex(STAFF_HOLD_AMOUNT_PATTERN, 'a decimal amount')
  .refine((v) => /[1-9]/.test(v), 'an amount above zero');
const remaining = z.string().regex(STAFF_HOLD_AMOUNT_PATTERN, 'a decimal amount');
const key = z.string().trim().min(8).max(160);
const approval = { approvalId: z.string().trim().min(1).max(128), operationId: z.string().trim().min(1).max(128) };

export const STAFF_HOLD_STATES = ['placing', 'active', 'partially_released', 'released', 'confirmed', 'expired', 'refused'] as const;
export type StaffHoldState = (typeof STAFF_HOLD_STATES)[number];

export const staffHoldMovementSchema = z.object({
  kind: z.enum(['place', 'release', 'confirm']),
  no: z.string(),
  amount,
  status: z.enum(['settling', 'posted', 'refused', 'pending_retry']),
  cause: z.enum(['staff', 'approval', 'expiry']),
  idempotencyKey: z.string(),
  requesterId: z.string().nullable(),
  approverId: z.string().nullable(),
  txId: z.string().nullable(),
  code: z.string().nullable(),
  at: iso,
});
export type StaffHoldMovement = z.infer<typeof staffHoldMovementSchema>;

export const staffHoldSchema = z.object({
  holdNo,
  userId: z.string(),
  assetId: assetIdSchema,
  amount,
  remaining,
  state: z.enum(STAFF_HOLD_STATES),
  reason: z.string(),
  expiresAt: iso.nullable(),
  placedBy: z.string(),
  placedAt: iso,
  movements: z.array(staffHoldMovementSchema),
});
export type StaffHold = z.infer<typeof staffHoldSchema>;

export const staffHoldListInputSchema = z.object({ userId: uuid });
export const staffHoldListSchema = z.object({
  holds: z.array(staffHoldSchema),
  settings: z.object({
    expiryMaxHours: z.number().int().positive().nullable(),
    confirmAccountSet: z.boolean(),
  }),
  asOf: iso,
});
export type StaffHoldList = z.infer<typeof staffHoldListSchema>;

export const staffHoldPlaceInputSchema = z.object({
  userId: uuid,
  assetId: assetIdSchema.regex(STAFF_HOLD_ASSET_PATTERN, 'an asset code'),
  amount,
  reason: z.string().trim().min(1).max(STAFF_HOLD_REASON_MAX),
  expiresInHours: z.number().int().positive().max(8760).nullable().optional(),
  idempotencyKey: key,
});
export type StaffHoldPlaceInput = z.infer<typeof staffHoldPlaceInputSchema>;

export const staffHoldReleaseInputSchema = z.object({ holdNo, amount, ...approval });
export type StaffHoldReleaseInput = z.infer<typeof staffHoldReleaseInputSchema>;

export const staffHoldConfirmInputSchema = z.object({ holdNo, ...approval });
export type StaffHoldConfirmInput = z.infer<typeof staffHoldConfirmInputSchema>;

export const staffHoldResultSchema = z.object({
  hold: staffHoldSchema,
  outcome: z.enum(['done', 'replayed', 'settling']),
});
export type StaffHoldResult = z.infer<typeof staffHoldResultSchema>;
