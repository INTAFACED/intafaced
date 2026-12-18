import { explainRefusal, type RefusalView } from '@/lib/refusal-copy';

export function treasuryHolder(token: string): string | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sub?: unknown; userId?: unknown };
    const sub = typeof claims.userId === 'string' ? claims.userId : claims.sub;
    return typeof sub === 'string' ? sub.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function treasuryHolderRefusal(
  token: string,
  founderUserId: string,
): { readonly refusal: RefusalView; readonly status: 403 } | null {
  const holder = treasuryHolder(token);
  if (holder === null) return { refusal: explainRefusal('admin.treasury_holder_unreadable', 403, false), status: 403 };
  if (holder !== founderUserId.toLowerCase()) return { refusal: explainRefusal('admin.treasury_holder_mismatch', 403, false), status: 403 };
  return null;
}
