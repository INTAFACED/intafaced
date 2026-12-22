import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanEnvFile } from './owner-settings.mjs';

test('a code whose area has an underscore is found', () => {
  const src = '/** Lifetime. NO DEFAULT. Refuses `action_approval.ttl_unset`. */\n  IDENTITY_ACTION_APPROVAL_TTL_SECONDS: z.string(),';
  assert.deepEqual(scanEnvFile(src, 'svc-identity')[0].codes, ['action_approval.ttl_unset']);
});
