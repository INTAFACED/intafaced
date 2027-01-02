import { describe, expect, it } from 'vitest';
import {
  assertDelegatableScopes,
  FOUNDER_SCOPE_INVALID,
  FOUNDER_SESSION_SCOPE_ALLOWLIST,
  FounderScopeInvalidError,
  hasScope,
  INTERACTIVE_ONLY_SCOPES,
  parseFounderSessionScopes,
  SCOPES,
  scopesForFounderSession,
  SESSION_MFA_SCOPES,
  SESSION_SCOPES,
  type Scope,
} from './scopes.js';

const CONFIGURED: Scope[] = ['admin:compliance'];

describe('founder desk scopes', () => {
  it('leaves an ordinary session on SESSION_SCOPES', () => {
    expect(scopesForFounderSession([...SESSION_SCOPES], { founder: false, mfa: true, configured: CONFIGURED })).toEqual([
      ...SESSION_SCOPES,
    ]);
  });

  it('a founder without MFA, a sub-account, or an API key gets none of the configured scopes', () => {
    const base = [...SESSION_SCOPES];
    for (const opts of [
      { founder: true, mfa: false, configured: [...FOUNDER_SESSION_SCOPE_ALLOWLIST] },
      { founder: true, mfa: true, subAccount: true, configured: [...FOUNDER_SESSION_SCOPE_ALLOWLIST] },
      { founder: true, mfa: true, apiKey: true, configured: [...FOUNDER_SESSION_SCOPE_ALLOWLIST] },
    ] as const) {
      const scopes = scopesForFounderSession(base, opts);
      for (const scope of FOUNDER_SESSION_SCOPE_ALLOWLIST) expect(scopes, JSON.stringify(opts)).not.toContain(scope);
    }
  });

  it('an MFA founder gets only the configured allowlist scopes, never treasury', () => {
    const scopes = scopesForFounderSession([...SESSION_SCOPES], {
      founder: true,
      mfa: true,
      configured: ['admin:compliance', 'admin:treasury'],
    });
    expect(scopes).toContain('admin:compliance');
    expect(scopes).not.toContain('admin:treasury');
    expect(scopes).not.toContain('admin:write');
  });

  it('gives a founder the stop of the books and nothing else of the treasury, and only with a second factor', () => {
    const founder = (mfa: boolean) =>
      scopesForFounderSession([...SESSION_SCOPES], { founder: true, mfa, configured: parseFounderSessionScopes('admin:read,ledger:ops') });
    expect(hasScope(founder(true), 'ledger:ops')).toBe(true);
    expect(hasScope(founder(true), 'admin:treasury')).toBe(false);
    expect(hasScope(founder(false), 'ledger:ops')).toBe(false);
    expect(SESSION_MFA_SCOPES).toContain('ledger:ops');
  });

  it('classifies every founder and operator desk scope as interactive-only', () => {
    const fromNames = SCOPES.filter((scope) => scope.startsWith('admin:') || scope.endsWith(':ops'));
    const fromFounderGrant = scopesForFounderSession([...SESSION_SCOPES], {
      founder: true,
      mfa: true,
      configured: [...FOUNDER_SESSION_SCOPE_ALLOWLIST],
    }).filter((scope) => !(SESSION_SCOPES as readonly string[]).includes(scope));
    const desk = [...new Set<Scope>([...fromNames, ...fromFounderGrant])];

    expect(desk).toEqual(
      expect.arrayContaining([
        'admin:read',
        'admin:write',
        'admin:treasury',
        'admin:compliance',
        'support:ops',
        'support:lookup',
        'market:ops',
        'campaigns:ops',
        'ledger:ops',
      ]),
    );
    expect(desk).toHaveLength(9);

    for (const scope of desk) {
      expect(INTERACTIVE_ONLY_SCOPES, scope).toContain(scope);
      expect(() => assertDelegatableScopes([scope], [scope])).toThrow(/cannot be granted to an API key/);
    }

    for (const scope of SESSION_MFA_SCOPES) {
      expect(INTERACTIVE_ONLY_SCOPES, scope).toContain(scope);
    }
    for (const scope of [
      'admin:read',
      'admin:write',
      'admin:compliance',
      'support:ops',
      'support:lookup',
      'market:ops',
      'campaigns:ops',
    ] as const) {
      expect(SESSION_MFA_SCOPES, scope).not.toContain(scope);
    }
  });

  it('refuses admin:treasury, a pay scope, and a typo at parse', () => {
    expect(parseFounderSessionScopes(undefined)).toEqual([]);
    expect(parseFounderSessionScopes('')).toEqual([]);
    expect(parseFounderSessionScopes('  ')).toEqual([]);
    expect(parseFounderSessionScopes('admin:compliance, admin:read')).toEqual(['admin:compliance', 'admin:read']);
    for (const raw of [
      'admin:treasury',
      'trade:withdraw',
      'bank:card',
      'pay:read',
      'pay:payout',
      'admin:reed',
      'tax:read',
      'admin:read,',
    ]) {
      expect(() => parseFounderSessionScopes(raw), raw).toThrow(FounderScopeInvalidError);
      try {
        parseFounderSessionScopes(raw);
      } catch (err) {
        expect((err as FounderScopeInvalidError).code, raw).toBe(FOUNDER_SCOPE_INVALID);
      }
    }
  });
});
