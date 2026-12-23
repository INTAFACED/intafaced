import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./validate-env.mjs', import.meta.url));
const validate = (money = '') =>
  spawnSync(process.execPath, [script], {
    env: { ...process.env, VITE_MONEY: money },
    encoding: 'utf8',
  });

test('a build is test money unless it says real, and any other money value stops it', () => {
  assert.match(validate().stdout, /test money, TEST banner on/);
  assert.match(validate('test').stdout, /test money, TEST banner on/);
  assert.match(validate('real').stdout, /real money, no TEST banner/);
  for (const money of ['REAL', 'live', 'production', '1']) {
    const result = validate(money);
    assert.equal(result.status, 1, money);
    assert.match(result.stderr, /VITE_MONEY must be blank, "test" or "real"/);
  }
});
