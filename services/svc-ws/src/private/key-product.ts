import { SCOPES } from '@intafaced/auth';

export const STREAM_PRODUCT = 'trade';

const PRODUCT_SET: ReadonlySet<string> = new Set(SCOPES.map((s) => s.slice(0, s.indexOf(':'))).filter((p) => p.length > 0));

function normalizeProduct(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.includes('*') || trimmed.includes(':')) return null;
  return PRODUCT_SET.has(trimmed) ? trimmed : null;
}

export function apiKeyProductAllowed(list: readonly string[], presented: string | null | undefined): boolean {
  if (list.length === 0) return true;
  const product = normalizeProduct(presented);
  if (!product) return false;
  for (const entry of list) {
    const allowed = normalizeProduct(entry);
    if (!allowed) continue;
    if (product === allowed) return true;
  }
  return false;
}
