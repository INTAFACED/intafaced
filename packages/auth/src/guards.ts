import { AuthError, type Principal } from './tokens.js';
import { PERSON_ONLY_SCOPES, SESSION_MFA_SCOPES, hasScope, isKeyForbiddenScope, type Scope } from './scopes.js';

export function requireScope(principal: Principal, scope: Scope): void {
  if (!hasScope(principal.scopes, scope)) {
    throw new AuthError(`Scope "${scope}" is required`, 'scope.denied');
  }

  if (isApiKeyPrincipal(principal) && isKeyForbiddenScope(scope)) {
    throw new AuthError(`Scope "${scope}" requires an interactive session and cannot be used from an API key`, 'scope.interactive_only');
  }
  if (principal.sub_account && (PERSON_ONLY_SCOPES as readonly string[]).includes(scope)) {
    throw new AuthError(`Scope "${scope}" is the person's own and cannot be used from a key or a sub-account`, 'scope.interactive_only');
  }

  if ((SESSION_MFA_SCOPES as readonly string[]).includes(scope) && !principal.mfa) {
    throw new AuthError(`Scope "${scope}" requires two-factor authentication`, 'mfa.required');
  }
}

export function isApiKeyPrincipal(principal: Principal): boolean {
  return typeof principal.kid === 'string' && principal.kid.length > 0;
}

/** For what only the person does themselves, whichever door it comes through: what they limited, and what our service does with a permission of theirs. */
export function refuseKeys(principal: Principal): void {
  if (isApiKeyPrincipal(principal)) throw new AuthError('An API key cannot do this. Change this in the app.', 'scope.interactive_only');
}

export function requireMfa(principal: Principal): void {
  if (!principal.mfa) throw new AuthError('This action requires two-factor authentication', 'mfa.required');
}

export const TIER_ORDER = { none: 0, basic: 1, full: 2, institutional: 3 } as const;

export function requireTier(principal: Principal, tier: Principal['tier']): void {
  if (TIER_ORDER[principal.tier] < TIER_ORDER[tier]) {
    throw new AuthError(`Verification tier "${tier}" is required`, 'tier.insufficient');
  }
}

export function tradeTier(principal: Pick<Principal, 'tier' | 'trd'>): Principal['tier'] {
  return principal.tier === 'none' && principal.trd === true ? 'basic' : principal.tier;
}

export function requireTradeTier(principal: Principal, tier: Principal['tier']): void {
  if (TIER_ORDER[tradeTier(principal)] < TIER_ORDER[tier]) {
    throw new AuthError(`Verification tier "${tier}" is required`, 'tier.insufficient');
  }
}

export function requireOwnership(principal: Principal, ownerUserId: string): void {
  if (principal.userId !== ownerUserId) {
    throw new AuthError('This resource belongs to another account', 'ownership.denied');
  }
}

export function bearerToken(header: string | undefined | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}
