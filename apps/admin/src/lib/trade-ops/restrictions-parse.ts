import {
  accountControlResultSchema,
  accountControlStateSchema,
  type AccountControlResult,
  type AccountControlState,
} from '@intafaced/contracts';

export function parseState(raw: unknown): AccountControlState | null | undefined {
  if (raw === null) return null;
  const r = accountControlStateSchema.safeParse(raw);
  return r.success ? r.data : undefined;
}

export function parseHistory(raw: unknown): AccountControlResult[] | null {
  if (!Array.isArray(raw)) return null;
  const rows: AccountControlResult[] = [];
  for (const item of raw) {
    const r = accountControlResultSchema.safeParse(item);
    if (!r.success) return null;
    rows.push(r.data);
  }
  return rows;
}
