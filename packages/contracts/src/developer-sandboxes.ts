import { z } from 'zod';
import { apiKeyCreateInputSchema, apiKeyRecordSchema, apiKeyRequestIdSchema } from './api-keys.js';

export const SANDBOX_NAME_MAX = 40;
export const SANDBOX_KEY_SCOPES = ['pay:read', 'pay:write'] as const;
export type SandboxKeyScope = (typeof SANDBOX_KEY_SCOPES)[number];

export const isSandboxKeyScope = (scope: string): scope is SandboxKeyScope => (SANDBOX_KEY_SCOPES as readonly string[]).includes(scope);

export const SANDBOX_CREATE_REFUSALS = [
  'identity.sandbox_name_invalid',
  'identity.sandbox_name_taken',
  'identity.sandbox_cap_unset',
  'identity.sandbox_cap_reached',
  'identity.sandbox_request_conflict',
] as const;
export type SandboxCreateRefusal = (typeof SANDBOX_CREATE_REFUSALS)[number];

export const SANDBOX_KEY_REFUSALS = ['env.scope_not_sandboxable', 'identity.sandbox_not_found'] as const;
export type SandboxKeyRefusal = (typeof SANDBOX_KEY_REFUSALS)[number];

const isoInstant = z.string().refine((value) => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}, 'ISO instant');

export const sandboxCreateInputSchema = z
  .object({
    requestId: apiKeyRequestIdSchema,
    name: z.string().max(SANDBOX_NAME_MAX * 4),
  })
  .strict();
export type SandboxCreateInput = z.infer<typeof sandboxCreateInputSchema>;

export const sandboxRecordSchema = z
  .object({
    id: z.string().guid(),
    name: z.string(),
    createdAt: isoInstant,
  })
  .strict();
export type SandboxRecord = z.infer<typeof sandboxRecordSchema>;

export const sandboxCreateOutputSchema = z.object({ sandbox: sandboxRecordSchema, replayed: z.boolean() }).strict();
export type SandboxCreateOutput = z.infer<typeof sandboxCreateOutputSchema>;

export const sandboxCapSchema = z.object({ limit: z.number().int().min(0).nullable(), held: z.number().int().min(0) }).strict();
export type SandboxCap = z.infer<typeof sandboxCapSchema>;

const baseUrlSchema = z.string().url().nullable();

export const sandboxListOutputSchema = z
  .object({ sandboxes: z.array(sandboxRecordSchema).max(200), cap: sandboxCapSchema, baseUrl: baseUrlSchema })
  .strict();
export type SandboxList = z.infer<typeof sandboxListOutputSchema>;

export const sandboxGetInputSchema = z.object({ sandboxId: z.string().guid() }).strict();
export const sandboxGetOutputSchema = z
  .object({ sandbox: sandboxRecordSchema, keys: z.array(apiKeyRecordSchema).max(200), baseUrl: baseUrlSchema })
  .strict();
export type SandboxDetail = z.infer<typeof sandboxGetOutputSchema>;

export const sandboxKeyCreateInputSchema = apiKeyCreateInputSchema.extend({ sandboxId: z.string().guid() }).strict();
export type SandboxKeyCreateInput = z.infer<typeof sandboxKeyCreateInputSchema>;

export const sandboxKeyCreateOutputSchema = z
  .object({
    record: apiKeyRecordSchema,
    key: z.string().nullable(),
    replayed: z.boolean(),
    baseUrl: baseUrlSchema,
  })
  .strict();
export type SandboxKeyCreateOutput = z.infer<typeof sandboxKeyCreateOutputSchema>;

export const SANDBOX_FUND_ASSET = 'USDT';
export const SANDBOX_FUND_REFUSALS = [
  'pay.sandbox_funds_unset',
  'pay.sandbox_reset_cap_unset',
  'pay.sandbox_reset_cap_reached',
  'pay.sandbox_request_conflict',
] as const;
export type SandboxFundRefusal = (typeof SANDBOX_FUND_REFUSALS)[number];

const sandboxDecimalSchema = z.string().regex(/^\d{1,20}(\.\d{1,18})?$/);

export const sandboxBalanceInputSchema = z.object({ sandboxId: z.string().guid() }).strict();
export type SandboxBalanceInput = z.infer<typeof sandboxBalanceInputSchema>;
export const sandboxBalanceOutputSchema = z
  .object({
    sandboxId: z.string().guid(),
    label: z.literal('TEST'),
    asset: z.literal(SANDBOX_FUND_ASSET),
    amount: sandboxDecimalSchema,
    version: z.number().int().nonnegative(),
    fundAmount: sandboxDecimalSchema.nullable(),
    resetsPerDay: z.number().int().positive().nullable(),
    resetsToday: z.number().int().nonnegative(),
  })
  .strict();
export type SandboxBalance = z.infer<typeof sandboxBalanceOutputSchema>;
const sandboxChangeOutputSchema = sandboxBalanceOutputSchema.extend({ replayed: z.boolean() }).strict();
export type SandboxChange = z.infer<typeof sandboxChangeOutputSchema>;

export const sandboxFundInputSchema = z.object({ sandboxId: z.string().guid(), requestId: apiKeyRequestIdSchema }).strict();
export type SandboxFundInput = z.infer<typeof sandboxFundInputSchema>;
export const sandboxFundOutputSchema = sandboxChangeOutputSchema;
export const sandboxResetInputSchema = sandboxFundInputSchema;
export type SandboxResetInput = z.infer<typeof sandboxResetInputSchema>;
export const sandboxResetOutputSchema = sandboxChangeOutputSchema;

export const SANDBOX_CARD_TEST_VALUES = [
  { id: 'decline', token: 'tok_decline', status: 'failed', failureCode: 'card.declined' },
  { id: 'acquirer_outage', token: 'tok_rail_error', status: 'failed', failureCode: 'acquirer.unavailable' },
  { id: 'funds_held', token: 'tok_funds_held', status: 'authorized', failureCode: null },
  { id: 'unlisted_reason', token: 'tok_decline_unlisted', status: 'failed', failureCode: 'pay.failed' },
] as const;
export type SandboxCardTestValue = (typeof SANDBOX_CARD_TEST_VALUES)[number];

function digest(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const unit of new TextEncoder().encode(text)) {
    hash ^= BigInt(unit);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

export function sandboxCreateRequestId(userId: string, listed: readonly { id: string }[], name: string): string {
  const seen = listed
    .map((sandbox) => sandbox.id)
    .sort()
    .join(',');
  return `sandbox-create:${userId.toLowerCase()}:${digest(seen)}:${digest(name.trim().toLowerCase())}`;
}

export function sandboxFundRequestId(userId: string, sandboxId: string, version: number): string {
  return `sandbox-fund:${userId.toLowerCase()}:${sandboxId.toLowerCase()}:v${version}`;
}

export function sandboxResetRequestId(userId: string, sandboxId: string, version: number): string {
  return `sandbox-reset:${userId.toLowerCase()}:${sandboxId.toLowerCase()}:v${version}`;
}

export function sandboxKeyCreateRequestId(
  userId: string,
  sandboxId: string,
  listed: readonly { id: string; revoked: boolean }[],
  input: { name: string; scopes: readonly string[]; ips?: readonly string[]; expiresAt?: string },
): string {
  const seen = [...listed]
    .map((key) => `${key.id}:${key.revoked ? 1 : 0}`)
    .sort()
    .join(',');
  const asked = JSON.stringify([input.name, [...input.scopes].sort(), [...(input.ips ?? [])].sort(), input.expiresAt ?? null]);
  return `sandbox-key-create:${userId.toLowerCase()}:${sandboxId.toLowerCase()}:${digest(seen)}:${digest(asked)}`;
}
