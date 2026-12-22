import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sharedSecrets, testerServiceEnv } from './local-test-compose-env.mjs';

test('testerServiceEnv: only the LOCAL TEST settings no compose service sets, never the host, a shared secret or the TEST age door', () => {
  const stack = {
    IDENTITY_EMAIL_CONFIRM_TTL_SECONDS: '600',
    JWT_ACCESS_SECRET: 'the-stack-own-secret',
    HOME: '/home/me',
    PATH: '/usr/bin',
    EMPTY: '',
    EDGE_URL: 'http://127.0.0.1:14500',
    BREACHED: '/repo/tooling/data/breached.txt',
    OUTBOX: '/state/email-outbox.log',
    TEST_AGE_DOOR: 'on',
  };
  const composeKeys = new Set(['JWT_ACCESS_SECRET', 'HTTP_PORT']);
  const opts = { root: '/repo', state: '/state' };
  assert.deepEqual(testerServiceEnv(stack, composeKeys, { ...opts, mountsState: true }), {
    IDENTITY_EMAIL_CONFIRM_TTL_SECONDS: '600',
    OUTBOX: '/state/email-outbox.log',
  });
  assert.deepEqual(testerServiceEnv(stack, composeKeys, { ...opts, mountsState: false }), { IDENTITY_EMAIL_CONFIRM_TTL_SECONDS: '600' });
});

test("sharedSecrets: the stack's own internal and token secrets, each refused when missing or short", () => {
  const secrets = { internal: 'i'.repeat(64), jwt: 'j'.repeat(64) };
  assert.deepEqual(sharedSecrets(secrets), {
    INTERNAL_SERVICE_SECRET: 'i'.repeat(64),
    JWT_ACCESS_SECRET: 'j'.repeat(64),
  });
  assert.throws(() => sharedSecrets({ ...secrets, internal: undefined }), /INTERNAL_SERVICE_SECRET/);
  assert.throws(() => sharedSecrets({ ...secrets, jwt: 'short' }), /JWT_ACCESS_SECRET/);
});
