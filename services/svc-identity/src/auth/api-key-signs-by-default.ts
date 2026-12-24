import { expandScopes } from '@intafaced/auth';
import { SIGNING_REQUIRED_SCOPE } from '@intafaced/contracts/api-keys';

export function signsByDefault(scopes: readonly string[]): boolean {
  return expandScopes(scopes).has(SIGNING_REQUIRED_SCOPE);
}
