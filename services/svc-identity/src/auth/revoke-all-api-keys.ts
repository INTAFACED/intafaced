import type { Queryable } from '@intafaced/db';
import type { ApiKeyRevokedBy } from '@intafaced/contracts/api-keys';

export class RevokeAllApiKeysError extends Error {
  constructor(
    message: string,
    readonly code: 'auth.user_id_missing',
  ) {
    super(message);
    this.name = 'RevokeAllApiKeysError';
  }
}

export function requireUserId(value: string | null | undefined): string {
  if (value === null || value === undefined) {
    throw new RevokeAllApiKeysError('userId is required', 'auth.user_id_missing');
  }
  if (typeof value === 'string' && value.trim() === '') {
    throw new RevokeAllApiKeysError('userId is required', 'auth.user_id_missing');
  }
  return value.trim();
}

export function revokeCauseOf(principal: {
  kid?: string | null | undefined;
  sub_account?: string | null | undefined;
}): 'owner' | 'delegate' {
  return principal.kid || principal.sub_account ? 'delegate' : 'owner';
}

export async function revokeAllApiKeys(
  sql: Queryable,
  principalUserId: string | null | undefined,
  namedUserId: string | null | undefined,
  cause: Extract<ApiKeyRevokedBy, 'owner' | 'delegate' | 'support'> = 'owner',
): Promise<{ userId: string; revoked: number }> {
  const named = requireUserId(namedUserId);
  const principal = requireUserId(principalUserId);
  if (named !== principal) {
    return { userId: named, revoked: 0 };
  }
  const rows =
    cause === 'support'
      ? await sql<Array<{ id: string }>>`
          UPDATE api_keys
          SET revoked = true, revoked_at = now(), revoked_cause = 'support'
          WHERE user_id = ${named} AND revoked = false
          RETURNING id
        `
      : cause === 'delegate'
        ? await sql<Array<{ id: string }>>`
          UPDATE api_keys
          SET revoked = true, revoked_at = now(), revoked_cause = 'delegate'
          WHERE user_id = ${named} AND revoked = false
          RETURNING id
        `
        : await sql<Array<{ id: string }>>`
          UPDATE api_keys
          SET revoked = true, revoked_at = now(), revoked_cause = 'owner'
          WHERE user_id = ${named} AND revoked = false
          RETURNING id
        `;
  return { userId: named, revoked: rows.length };
}
