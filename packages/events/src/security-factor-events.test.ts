import { describe, expect, it } from 'vitest';
import { EVENT_CATALOG } from './catalog.js';

const base = () => ({
  userId: crypto.randomUUID(),
  change: 'totp_added',
  changedAt: new Date().toISOString(),
  noticeKey: 'factor-changed:u:1',
});

describe('I-signin-sessions-08 sign-in factor change event', () => {
  it('needs the business key, and carries no secret or credential on the bus', () => {
    const { noticeKey: _k, ...noKey } = base();
    expect(EVENT_CATALOG.securityFactorChanged.schema.safeParse(noKey).success).toBe(false);
    const parsed = EVENT_CATALOG.securityFactorChanged.schema.parse({ ...base(), secret: 'JBSWY3DP', credentialId: 'cred-1' });
    expect(parsed).not.toHaveProperty('secret');
    expect(parsed).not.toHaveProperty('credentialId');
  });
});
