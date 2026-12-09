import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openIdentityMail } from './local-mail.js';

describe('openIdentityMail', () => {
  const file = path.join(tmpdir(), 'email-outbox.log');

  // Staging and prod refuse to boot with no transport: gateway-mail.test.ts, 'mail transport at boot'.
  it('stays unwired in dev and test when no transport is selected', () => {
    expect(openIdentityMail({ appEnv: 'test', transport: undefined, outboxPath: file })).toBeUndefined();
    expect(openIdentityMail({ appEnv: 'dev', transport: '  ', outboxPath: file })).toBeUndefined();
  });
});
