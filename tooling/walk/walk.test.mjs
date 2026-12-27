import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { test } from 'node:test';
import { toSend } from './walk.mjs';

// A step becomes a public commit, and what is pushed once stays. Nothing private may leave, and no step may reach our own box.
test('a step leaves this computer only when it holds nothing private', () => {
  process.env.WALK_PRIVATE = '\\b(somebody)\\b';
  try {
    assert.throws(() => toSend("print('for Somebody')"), /may not go into a public walk/);
  } finally {
    delete process.env.WALK_PRIVATE;
  }
  assert.equal(toSend(`await page.screenshot({ path: '${os.homedir()}/a.png' })`), "await page.screenshot({ path: '/tmp/home/a.png' })");
});

test('no step opens the beta or another room of our box', () => {
  assert.equal(toSend("page.goto('https://beta.intafaced.com/money')"), "page.goto('https://app.local-test.invalid/money')");
  assert.equal(toSend('page.waitForURL(/beta\\.intafaced\\.com/)'), 'page.waitForURL(/app\\.local-test\\.invalid/)');
  assert.throws(() => toSend("page.goto('https://beta.intafaced.com/?try=abc')"), /--branch/);
  assert.throws(() => toSend("page.goto('https://beta-mail.intafaced.com/')"), /only on our own box/);
  // The runner's browser knows one name, and it leads to its own machine.
  assert.match(readFileSync(new URL('./kit.mjs', import.meta.url), 'utf8'), /HOST = 'app\.local-test\.invalid'/);
});
