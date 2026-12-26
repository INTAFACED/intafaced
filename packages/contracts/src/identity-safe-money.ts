import { z } from 'zod';
import {
  EMPTY_SAFE_MONEY_PREFERENCE,
  SAFE_MONEY_MAX_BILLS,
  safeMoneyBillSchema,
  safeMoneyNonNegDecSchema,
  safeMoneyPreferenceValueSchema,
  safeMoneySilenceSchema,
  type SafeMoneyPreferenceValue,
} from './safe-money-preferences.js';
import type { ServiceName } from './service-keys.js';

export const IDENTITY_SAFE_MONEY_PROCEDURE = 'preferences.safeMoneyFor' as const;

export const IDENTITY_SAFE_MONEY_CALLERS: readonly ServiceName[] = ['svc-trade', 'svc-notify'];

const MAX_EPOCH_MS = 8_640_000_000_000_000;
const epochMs = z.number().int().min(0).max(MAX_EPOCH_MS);

export const identitySafeMoneyInputSchema = z
  .object({
    userId: z.string().min(1).max(128),
  })
  .strict();
export type IdentitySafeMoneyInput = z.infer<typeof identitySafeMoneyInputSchema>;

export const identitySafeMoneySchema = z
  .object({
    version: z.number().int().min(0),
    configured: z.boolean(),
    target: safeMoneyNonNegDecSchema.nullable(),
    targetUpdatedAt: epochMs.nullable(),
    winHandledAt: epochMs.nullable(),
    bills: z
      .array(safeMoneyBillSchema)
      .max(SAFE_MONEY_MAX_BILLS)
      .refine((list) => new Set(list.map((b) => b.id)).size === list.length, 'each bill id once'),
    silence: safeMoneySilenceSchema,
    dayOffered: z.boolean(),
  })
  .strict();
export type IdentitySafeMoney = z.infer<typeof identitySafeMoneySchema>;

export function safeMoneyAnswer(version: number, value: SafeMoneyPreferenceValue | null): IdentitySafeMoney {
  const pref = value ?? EMPTY_SAFE_MONEY_PREFERENCE;
  return {
    version,
    configured: pref.target !== null || pref.bills.length > 0,
    target: pref.target,
    targetUpdatedAt: pref.targetUpdatedAt,
    winHandledAt: pref.winHandledAt,
    bills: pref.bills,
    silence: pref.silence,
    dayOffered: pref.dayOffered,
  };
}

export function parseStoredSafeMoney(value: unknown): SafeMoneyPreferenceValue | null {
  if (value === null || value === undefined) return null;
  const parsed = safeMoneyPreferenceValueSchema.safeParse(value);
  if (!parsed.success) throw new Error('identity.safe_money_record_invalid');
  return parsed.data;
}

export type IdentitySafeMoneyResult =
  | { readonly state: 'read'; readonly data: IdentitySafeMoney }
  | { readonly state: 'unavailable'; readonly code: 'identity.safe_money_unavailable' };

export interface IdentitySafeMoneyPort {
  read(input: IdentitySafeMoneyInput): Promise<IdentitySafeMoneyResult>;
}
