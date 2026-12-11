import { explainRefusal, type RefusalView } from '@/lib/refusal-copy';

/**
 * Whose treasury credential this console holds.
 *
 * Every treasury write goes out on one server-held credential (`ADMIN_TREASURY_TOKEN`), and the service behind it records that
 * credential's holder as the founder who made the change. So a write goes out only while the signed-in founder is that holder:
 * otherwise founder B would use founder A's treasury authority without their own step-up, and the record would name A. The one
 * check lives in the treasury write transport (`treasuryWriteTransport`), which every treasury write takes. Pure.
 */

/** The founder a treasury credential was issued to (its `userId` or `sub`), or null when it names none this console can read. */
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

/** Why a treasury write by this founder must not go out on this credential, with the HTTP status to answer it with; or null. */
export function treasuryHolderRefusal(
  token: string,
  founderUserId: string,
): { readonly refusal: RefusalView; readonly status: 403 } | null {
  const holder = treasuryHolder(token);
  if (holder === null) return { refusal: explainRefusal('admin.treasury_holder_unreadable', 403, false), status: 403 };
  if (holder !== founderUserId.toLowerCase()) return { refusal: explainRefusal('admin.treasury_holder_mismatch', 403, false), status: 403 };
  return null;
}
