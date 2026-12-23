import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./build-wrap.mjs', import.meta.url));
const verify = (origin) =>
  spawnSync(process.execPath, [script, '--verify'], {
    env: { ...process.env, MOBILE_CUSTOMER_ORIGIN: origin },
    encoding: 'utf8',
  });

test('native staging refuses an absent API/customer origin before touching assets', () => {
  const result = verify('');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /MOBILE_CUSTOMER_ORIGIN.*required/);
});

test('native staging refuses an unreachable HTTPS deployment', () => {
  const result = verify('https://127.0.0.1:1');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /verify.*customer deployment/);
});

test('native staging rejects unsafe origins without making HTTP requests', () => {
  for (const origin of [
    'http://localhost:8090',
    'https://name:secret@customer.invalid',
    'https://customer.invalid/bank',
    'https://customer.invalid?x=1',
    'https://customer.invalid#x',
  ]) {
    const result = verify(origin);
    assert.equal(result.status, 1, origin);
    assert.match(result.stderr, /HTTPS origin/);
  }
});
