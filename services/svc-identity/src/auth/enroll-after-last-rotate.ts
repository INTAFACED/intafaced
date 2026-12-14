import type { Queryable } from '@intafaced/db';
import type { ApiKeyMinter } from './mint-api-key-ip.js';
import { requireVerifiedPasskey } from './mint-api-key-passkey.js';
import { rotateApiKeyAfterPasskey } from './rotate-api-key-passkey.js';
import type { RotatedApiKey } from './rotate-api-key.js';

export function newlyEnrolledPasskeyRotates(raw: unknown): void {
  requireVerifiedPasskey(raw);
}

export async function rotateApiKeyAfterNewlyEnrolledPasskey(
  minter: ApiKeyMinter,
  sql: Queryable,
  input: { userId: string; keyId: string; grantorScopes: readonly string[]; grantorKid?: string | null },
): Promise<RotatedApiKey> {
  return rotateApiKeyAfterPasskey(minter, sql, input);
}
