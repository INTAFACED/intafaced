import { createHash } from 'node:crypto';
import {
  accountLimitOverrideClearInputSchema,
  accountLimitOverrideSetInputSchema,
  type AccountLimitOverrideClearInput,
  type AccountLimitOverrideSetInput,
} from '@intafaced/contracts';

function keyUuid(key: string): string {
  const hex = createHash('sha256').update(key).digest('hex');
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function exactKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => key in value)
  );
}

function readingOf(raw: unknown): string | null {
  if (!exactKeys(raw, ['version', 'after'])) return null;
  if (typeof raw.version !== 'string' || !/^(?:0|[1-9]\d{0,39})$/.test(raw.version)) return null;
  if (raw.after !== null && (typeof raw.after !== 'string' || !UUID.test(raw.after))) return null;
  return `v${raw.version}:after:${(raw.after as string | null)?.toLowerCase() ?? 'none'}`;
}

function reasonKey(reason: unknown): string {
  return createHash('sha256').update(String(reason).trim()).digest('hex').slice(0, 16);
}

export function readLimitSetForm(raw: unknown, founderId: string): AccountLimitOverrideSetInput | null {
  if (!exactKeys(raw, ['userId', 'rail', 'assetId', 'perTx', 'rolling24h', 'expiresAt', 'reason', 'basis'])) return null;
  const reading = readingOf(raw.basis);
  if (reading === null || typeof raw.userId !== 'string' || typeof raw.expiresAt !== 'string' || Number.isNaN(Date.parse(raw.expiresAt)))
    return null;
  const userId = raw.userId.toLowerCase();
  const expiresAt = new Date(raw.expiresAt).toISOString();
  const key = [
    founderId.toLowerCase(),
    userId,
    String(raw.rail),
    String(raw.assetId),
    reading,
    String(raw.perTx ?? 'base'),
    String(raw.rolling24h ?? 'base'),
    expiresAt,
    reasonKey(raw.reason),
  ];
  const input = accountLimitOverrideSetInputSchema.safeParse({
    requestId: keyUuid(`console:limit-set:${key.join(':')}`),
    userId,
    rail: raw.rail,
    assetId: raw.assetId,
    perTx: raw.perTx,
    rolling24h: raw.rolling24h,
    expiresAt,
    reason: raw.reason,
    expectedVersion: (raw.basis as { version: string }).version,
  });
  return input.success ? input.data : null;
}

export function readLimitClearForm(raw: unknown, founderId: string): AccountLimitOverrideClearInput | null {
  if (!exactKeys(raw, ['userId', 'rail', 'assetId', 'reason', 'basis'])) return null;
  const reading = readingOf(raw.basis);
  if (reading === null || typeof raw.userId !== 'string') return null;
  const userId = raw.userId.toLowerCase();
  const key = [founderId.toLowerCase(), userId, String(raw.rail), String(raw.assetId), reading, reasonKey(raw.reason)];
  const input = accountLimitOverrideClearInputSchema.safeParse({
    requestId: keyUuid(`console:limit-clear:${key.join(':')}`),
    userId,
    rail: raw.rail,
    assetId: raw.assetId,
    reason: raw.reason,
    expectedVersion: (raw.basis as { version: string }).version,
  });
  return input.success ? input.data : null;
}
