import { formatAmount } from '@intafaced/ledger-client';

export function businessPayload(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value, (_, v: unknown) => (typeof v === 'bigint' ? formatAmount(v) : v))) as Record<string, unknown>;
}
