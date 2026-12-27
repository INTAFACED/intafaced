import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ROOMS } from '../beta/beta-rooms-list.mjs';
import { BESIDE, toSend } from './walk.mjs';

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
  // The runner's browser knows names of one kind, and they lead to its own machine.
  const kit = readFileSync(new URL('./kit.mjs', import.meta.url), 'utf8');
  assert.match(kit, /ZONE = 'local-test\.invalid'/);
  assert.match(kit, /MAP \*\.intafaced\.com 127\.0\.0\.1:1/);
  assert.equal(toSend("t.page.goto('https://desks.intafaced.com/#x')"), "t.page.goto('https://desks.local-test.invalid/#x')");
  assert.equal(toSend('page.goto(`https://${name}.intafaced.com/`)'), 'page.goto(`https://${name}.local-test.invalid/`)');
  assert.equal(toSend('/payouts\\.intafaced\\.com\\/desk/'), '/payouts\\.local-test\\.invalid\\/desk/');
});

test('every page beside the app on the beta opens in a walk too', () => {
  assert.deepEqual(ROOMS.map((room) => room.host).sort(), BESIDE.map((name) => `${name}.intafaced.com`).sort());
});

// Two chats on one computer: the first's machine ended, the second got its number, and the first then stopped the second's machine.
test("a walk stops its own machine and never the next one's", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'walks-'));
  process.env.WALKS_HOME = home;
  try {
    const { claim, stopOwn } = await import('./walk.mjs?own');
    const first = await claim();
    stopOwn(first);
    assert.ok(!existsSync(path.join(home, first, 'held')));
    const next = await claim();
    assert.notEqual(next, first, 'a number just given back goes to nobody while another one is free');
    writeFileSync(path.join(home, next, 'held'), 'another process');
    stopOwn(next);
    assert.ok(existsSync(path.join(home, next, 'held')));
  } finally {
    delete process.env.WALKS_HOME;
    rmSync(home, { recursive: true, force: true });
  }
});
