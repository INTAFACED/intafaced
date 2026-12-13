import { describe, expect, it } from 'vitest';
import type { Principal } from './tokens.js';
import { issueAccessToken, verifyAccessToken, AuthError } from './tokens.js';
import { requireScope } from './guards.js';
import {
  assertDelegatableScopes,
  assertKeyScopesAllowed,
  PERSON_ONLY_SCOPES,
  isKeyForbiddenScope,
  expandScopes,
  hasScope,
  isScope,
  SCOPES,
  SESSION_SCOPES,
  WITHHELD_FROM_SESSION,
} from './scopes.js';

const config = {
  secret: 'a-test-signing-secret-that-is-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const USER = '33333333-3333-4333-8333-333333333333';
const SESSION = '44444444-4444-4444-8444-444444444444';

async function principal(overrides: Partial<Parameters<typeof issueAccessToken>[0]> = {}) {
  const { token } = await issueAccessToken({ userId: USER, sessionId: SESSION, scopes: ['trade:write'], ...overrides }, config);
  return verifyAccessToken(token, config);
}

describe('scopes', () => {
  it('never lets :write grant :read or :read grant :write', () => {
    for (const scope of SCOPES) {
      expect(hasScope([scope], scope), `${scope} stays granted`).toBe(true);
      const [module, action] = scope.split(':');
      if (action === 'write') {
        const read = `${module}:read`;
        if (isScope(read)) expect(hasScope([scope], read)).toBe(false);
      }
      if (action === 'read') {
        const write = `${module}:write`;
        if (isScope(write)) expect(hasScope([scope], write)).toBe(false);
      }
    }
    expect(hasScope(['admin:write'], 'admin:read')).toBe(false);
    expect(hasScope(['pay:refund'], 'pay:read')).toBe(false);
    expect(hasScope(['pay:payout'], 'pay:read')).toBe(false);
    expect(hasScope(['token:stake'], 'token:read')).toBe(false);
    expect(expandScopes(['trade:write', 'ledger:read'])).toEqual(new Set(['trade:write', 'ledger:read']));
    expect(expandScopes(['pay:refund'])).toEqual(new Set(['pay:refund']));
    expect(expandScopes(['pay:payout'])).toEqual(new Set(['pay:payout']));
    expect(expandScopes(['token:stake'])).toEqual(new Set(['token:stake']));
  });

  it('does not let bank:card, market:ops, agents:execute, or support:ops grant an unlisted :read', () => {
    expect(expandScopes(['bank:card'])).toEqual(new Set(['bank:card']));
    expect(hasScope(['bank:card'], 'bank:read')).toBe(false);
    expect(expandScopes(['market:ops'])).toEqual(new Set(['market:ops']));
    expect(hasScope(['market:ops'], 'market:read')).toBe(false);
    expect(expandScopes(['agents:execute'])).toEqual(new Set(['agents:execute']));
    expect(hasScope(['agents:execute'], 'agents:read')).toBe(false);
    expect(expandScopes(['support:ops'])).toEqual(new Set(['support:ops']));
    expect(hasScope(['support:ops'], 'support:read')).toBe(false);

    expect(expandScopes(['bank:card', 'bank:read'])).toEqual(new Set(['bank:card', 'bank:read']));
    expect(hasScope(['bank:card', 'bank:read'], 'bank:read')).toBe(true);
    expect(expandScopes(['market:ops', 'market:read'])).toEqual(new Set(['market:ops', 'market:read']));
    expect(hasScope(['market:ops', 'market:read'], 'market:read')).toBe(true);
    expect(expandScopes(['agents:execute', 'agents:read'])).toEqual(new Set(['agents:execute', 'agents:read']));
    expect(hasScope(['agents:execute', 'agents:read'], 'agents:read')).toBe(true);
    expect(expandScopes(['support:ops', 'support:read'])).toEqual(new Set(['support:ops', 'support:read']));
    expect(hasScope(['support:ops', 'support:read'], 'support:read')).toBe(true);

    expect(expandScopes(['admin:treasury'])).toEqual(new Set(['admin:treasury', 'admin:read']));
    expect(expandScopes(['admin:compliance'])).toEqual(new Set(['admin:compliance', 'admin:read']));
    expect(hasScope(['trade:write'], 'pay:write')).toBe(false);
  });
});

describe('what a session is issued', () => {
  it('issues no scope that implies one it withholds', () => {
    const granted = expandScopes([...SESSION_SCOPES]);
    for (const scope of granted) {
      expect(WITHHELD_FROM_SESSION, `${scope} is reachable by implication but listed as withheld`).not.toHaveProperty(scope);
    }
  });
});

describe('delegation — an API key cannot exceed the session that minted it', () => {
  it('refuses the self-verification escalation', () => {
    expect(() => assertDelegatableScopes(['admin:compliance'], [...SESSION_SCOPES])).toThrow(/cannot be granted to an API key/);
    expect(() => assertDelegatableScopes(['admin:write'], [...SESSION_SCOPES])).toThrow(/cannot be granted to an API key/);
  });

  it('does not treat :write as permission to delegate the matching :read', () => {
    expect(() => assertDelegatableScopes(['bank:read'], ['bank:write'])).toThrow(/does not hold/);
    expect(() => assertDelegatableScopes(['bank:write'], ['bank:read'])).toThrow(/does not hold/);
    expect(() => assertDelegatableScopes(['bank:write'], ['bank:write'])).not.toThrow();
    expect(() => assertDelegatableScopes(['bank:read'], ['bank:card'])).toThrow(/does not hold/);
    expect(() => assertDelegatableScopes(['bank:read'], ['bank:card', 'bank:read'])).not.toThrow();
  });

  it('delegates pay:refund and pay:payout only when the call says step-up and the token holds them', () => {
    expect(() => assertDelegatableScopes(['pay:refund'], ['pay:refund', ...SESSION_SCOPES])).toThrow(/step-up/);
    expect(() => assertDelegatableScopes(['pay:payout'], ['pay:payout'])).toThrow(/step-up/);
    expect(() => assertKeyScopesAllowed(['pay:refund', 'pay:payout'])).not.toThrow();
    expect(() => assertDelegatableScopes(['pay:refund'], ['pay:refund'], { payStepUp: true })).not.toThrow();
    expect(() => assertDelegatableScopes(['pay:payout', 'pay:read'], ['pay:payout'], { payStepUp: true })).toThrow(/does not hold/);
    expect(() => assertDelegatableScopes(['pay:refund'], [...SESSION_SCOPES], { payStepUp: true })).toThrow(/does not hold/);
  });
});

describe('guards', () => {
  it('allows a call the principal is scoped for', async () => {
    const p = await principal({ scopes: ['trade:write'] });
    expect(() => requireScope(p, 'trade:write')).not.toThrow();
    expect(() => requireScope(p, 'trade:read')).toThrow(AuthError);
  });

  it('refuses a key-authenticated request carrying admin:write', async () => {
    const keyed = await principal({
      scopes: ['admin:write', 'trade:read'],
      mfa: true,
      apiKeyId: '55555555-5555-4555-8555-555555555555',
    });
    expect(keyed.kid).toBe('55555555-5555-4555-8555-555555555555');

    expect(() => requireScope(keyed, 'admin:write')).toThrow(AuthError);
    try {
      requireScope(keyed, 'admin:write');
    } catch (err) {
      expect(err).toMatchObject({ code: 'scope.interactive_only' });
    }
    expect(() => requireScope(keyed, 'trade:read')).not.toThrow();
  });

  it('refuses desk scopes on a key even when the token claims MFA', async () => {
    const keyId = '66666666-6666-4666-8666-666666666666';
    for (const scope of [
      'admin:read',
      'admin:write',
      'admin:compliance',
      'admin:treasury',
      'support:ops',
      'support:lookup',
      'market:ops',
    ] as const) {
      const keyed = await principal({ scopes: [scope], mfa: true, apiKeyId: keyId });
      let thrown: unknown;
      try {
        requireScope(keyed, scope);
      } catch (err) {
        thrown = err;
      }
      expect(thrown, scope).toMatchObject({ code: 'scope.interactive_only' });
    }
  });

  it('lets a founder session use desk scopes interactively', async () => {
    const session = await principal({
      scopes: ['admin:read', 'admin:write', 'admin:treasury', 'support:ops', 'support:lookup', 'market:ops', 'admin:compliance'],
      mfa: true,
    });
    expect(session.kid).toBeUndefined();
    expect(() => requireScope(session, 'admin:write')).not.toThrow();
    expect(() => requireScope(session, 'admin:read')).not.toThrow();
    expect(() => requireScope(session, 'support:ops')).not.toThrow();
    expect(() => requireScope(session, 'support:lookup')).not.toThrow();
    expect(() => requireScope(session, 'admin:treasury')).not.toThrow();
    expect(() => requireScope(session, 'market:ops')).not.toThrow();
    expect(() => requireScope(session, 'admin:compliance')).not.toThrow();
  });

  it('still lets a founder read the desk before MFA', async () => {
    const session = await principal({ scopes: ['admin:read', 'support:ops', 'admin:treasury'], mfa: false });
    expect(() => requireScope(session, 'admin:read')).not.toThrow();
    expect(() => requireScope(session, 'support:ops')).not.toThrow();
    let thrown: unknown;
    try {
      requireScope(session, 'admin:treasury');
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toMatchObject({ code: 'mfa.required' });
  });

  it('keeps pay:onboard off a key and still demands 2FA on a session', async () => {
    const session = await principal({ scopes: ['pay:onboard'], mfa: false });
    let withoutMfa: unknown;
    try {
      requireScope(session, 'pay:onboard');
    } catch (err) {
      withoutMfa = err;
    }
    expect(withoutMfa).toMatchObject({ code: 'mfa.required' });

    const stepped = await principal({ scopes: ['pay:onboard'], mfa: true });
    expect(() => requireScope(stepped, 'pay:onboard')).not.toThrow();

    const keyed = await principal({
      scopes: ['pay:onboard'],
      mfa: true,
      apiKeyId: '77777777-7777-4777-8777-777777777777',
    });
    let fromKey: unknown;
    try {
      requireScope(keyed, 'pay:onboard');
    } catch (err) {
      fromKey = err;
    }
    expect(fromKey).toMatchObject({ code: 'scope.interactive_only' });
  });
});

describe('agents:execute never sits on an API key (OWNER 107, 29 Oct 2026)', () => {
  it('is refused on a key even from a session that holds it, and an API key cannot exercise it', () => {
    expect(PERSON_ONLY_SCOPES).toContain('agents:execute');
    expect(SESSION_SCOPES).toContain('agents:execute');
    expect(() => assertDelegatableScopes(['agents:read', 'agents:execute'], [...SESSION_SCOPES])).toThrow(
      /cannot be granted to an API key/,
    );
    expect(() => assertKeyScopesAllowed(['agents:execute'])).toThrow(/cannot be granted to an API key/);
    expect(() => assertDelegatableScopes(['agents:read', 'agents:execute'], ['agents:read', 'agents:execute'])).toThrow(
      /cannot be granted to an API key/,
    );
    expect(() => assertDelegatableScopes(['agents:read'], ['agents:read', 'agents:execute'])).not.toThrow();
    const key = {
      sub: 'u',
      userId: 'u',
      sid: 's',
      scopes: ['agents:execute'],
      tier: 'none',
      mfa: false,
      kid: 'k1',
    } as Principal;
    expect(() => requireScope(key, 'agents:execute')).toThrow(expect.objectContaining({ code: 'scope.interactive_only' }));
    const sub = { ...key, kid: undefined, sub_account: '77777777-7777-4777-8777-777777777777' } as Principal;
    expect(() => requireScope(sub, 'agents:execute')).toThrow(expect.objectContaining({ code: 'scope.interactive_only' }));
    expect(isKeyForbiddenScope('agents:execute')).toBe(true);
    expect(isKeyForbiddenScope('admin:write')).toBe(true);
    expect(isKeyForbiddenScope('agents:read')).toBe(false);
    const person = { ...key, kid: undefined } as Principal;
    expect(() => requireScope(person, 'agents:execute')).not.toThrow();
  });
});
