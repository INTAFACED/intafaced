import { describe, expect, it } from 'vitest';
import { checkCreate, DeveloperKeyError } from './developer-keys.js';

describe('portfolio-scoped and organisation keys (J-developer-15 #2)', () => {
  const now = new Date('2026-10-23T00:00:00.000Z');
  const session = ['identity:read', 'trade:read'];
  const ORG = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  it('refuses an organisation key that names no account, before anything is read', () => {
    const refusal = (() => {
      try {
        checkCreate({ name: 'org-bot', scopes: ['trade:read'], orgId: ORG }, session, now);
      } catch (err) {
        return err;
      }
    })();
    expect(refusal).toBeInstanceOf(DeveloperKeyError);
    expect((refusal as DeveloperKeyError).code).toBe('identity.key_account_required');
  });

  // Catches: a key made with no permission named, which would take whatever a later default gives it; the record's schema lets an empty list through
  // so that the person gets this refusal by name.
  it('refuses a key that names no permission', () => {
    expect(() => checkCreate({ name: 'bot-1', scopes: [] }, session, now)).toThrow(expect.objectContaining({ code: 'auth.scope_empty' }));
  });
});

describe('agent keys (J-developer-15 #5): tagged and restricted at create', () => {
  const now = new Date('2026-10-23T00:00:00.000Z');
  const session = ['identity:read', 'identity:write', 'trade:read', 'pay:write'];
  const refusalOf = (input: Parameters<typeof checkCreate>[0]) => {
    try {
      checkCreate(input, session, now);
    } catch (err) {
      return err as DeveloperKeyError;
    }
    return null;
  };

  it('refuses a refund, payout, withdrawal or settings permission on an agent key, naming the agent restriction', () => {
    for (const scope of ['identity:write', 'pay:write', 'pay:payout', 'pay:refund', 'trade:withdraw']) {
      const refusal = refusalOf({ name: 'agent-1', scopes: ['trade:read', scope], kind: 'agent' });
      expect(refusal, scope).toBeInstanceOf(DeveloperKeyError);
      expect(refusal?.code, scope).toBe('auth.agent_scope_forbidden');
    }
  });
});
