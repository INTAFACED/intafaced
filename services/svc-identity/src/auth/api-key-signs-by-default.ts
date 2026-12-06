import { expandScopes } from '@intafaced/auth';
import { SIGNING_REQUIRED_SCOPE } from '@intafaced/contracts/api-keys';
import { TRPCError } from '@intafaced/contracts/trpc';
import { userCopy } from '../user-copy.js';

/** Whether a key with these scopes signs every request by default (DV-auth-01): a key that may place orders does. */
export function signsByDefault(scopes: readonly string[]): boolean {
  return expandScopes(scopes).has(SIGNING_REQUIRED_SCOPE);
}

const ORDER_KEY_SCOPES = [SIGNING_REQUIRED_SCOPE, 'copy:lead', 'copy:follow'] as const;

const ORDER_KEY_LEGACY_DOOR_CODE = 'identity.use_developer_keys_create' as const;

export function assertNotOrderKeyOnLegacyDoor(scopes: readonly string[]): void {
  const expanded = expandScopes(scopes);
  if (ORDER_KEY_SCOPES.some((scope) => expanded.has(scope))) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `${userCopy(ORDER_KEY_LEGACY_DOOR_CODE)} [${ORDER_KEY_LEGACY_DOOR_CODE}]`,
      cause: { code: ORDER_KEY_LEGACY_DOOR_CODE },
    });
  }
}
