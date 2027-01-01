import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { askedList, askedText, readAsked } from './beta-asked.mjs';
import { signedJwt, testLogin } from './beta-login.test-util.mjs';
import { ASKED_PATH, askedEvent, frontApp, WATCH_SCRIPT } from './beta-front.mjs';

// Catches: an amount, an address, a name's e-mail or the words that open a wallet kept on the beta's machine (project-state#6018).
test('what is kept of a request has no amount, address or long secret in it', () => {
  const kept = (words) => askedEvent(JSON.stringify({ words }))?.words ?? null;
  assert.equal(kept('Heatmap for ETH'), 'heatmap for eth');
  assert.equal(kept('twap $10,000 over 2 hours'), 'twap # over # hours');
  assert.equal(kept('watch 0x52908400098527886E0F7030069857D2E4169EE7'), 'watch (address)');
  assert.equal(kept('write to ann@example.com'), 'write to (address)');
  assert.equal(kept('import abcdefghijklmnopqrstuvwx'), 'import (address)');
  assert.equal(kept('one two three four five six seven eight nine ten eleven twelve'), null);
  assert.equal(kept('recovery code abcd-efgh'), 'recovery code (taken out)');
  assert.equal(kept('password Sunflower'), 'password (taken out)');
  assert.equal(kept('reset password'), 'reset password');
  assert.equal(kept('change my password please'), 'change my password please');
  assert.equal(kept('one-two-three-four-five-six-seven-eight-nine-ten-eleven-twelve'), null);
  for (const none of ['', '123', '0x52908400098527886E0F7030069857D2E4169EE7', 7, null, 'x'.repeat(900)]) assert.equal(kept(none), null);
  assert.equal(askedEvent('not json'), null);
});

test('the page sends the words to the front, which keeps them for a signed-in tester alone, without saying who', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-asked-')),
    front = frontApp({
      ...testLogin,
      upstream: 1,
      dir,
      statusFile: '/nonexistent/status.json',
      eventsFile: path.join(dir, 'front-events.log'),
    });
  const port = await new Promise((resolve) => front.listen(0, '127.0.0.1', () => resolve(front.address().port))),
    jwt = signedJwt({ email: 'alice@gmail.com' });
  const send = (body, cookie = `CF_Authorization=${jwt}`) =>
    new Promise((resolve, reject) => {
      const headers = { host: 'beta.intafaced.com', 'content-length': Buffer.byteLength(body), ...(cookie ? { cookie } : {}) };
      const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: ASKED_PATH, headers }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      r.on('error', reject);
      r.end(body);
    });
  try {
    const listeners = {},
      sent = [],
      page = {
        fetch: async () => ({ json: async () => ({}) }),
        setInterval: () => 1,
        clearInterval() {},
        location: { reload() {}, origin: 'https://beta.intafaced.com', pathname: '/desk' },
        navigator: { sendBeacon: (url, body) => sent.push([url, body]) },
        addEventListener: (type, fn) => (listeners[type] = fn),
      };
    vm.runInNewContext(WATCH_SCRIPT, page);
    listeners['intafaced:unanswered']({ detail: 'heat map' });
    assert.deepEqual(sent, [[ASKED_PATH, '{"words":"heat map"}']]);
    assert.equal(await send(sent[0][1]), 204);
    assert.equal(await send('{"words":"not signed in"}', null), 403);
    assert.equal(await send('{"words":"12 34"}'), 400);
    const file = path.join(dir, 'asked.log');
    assert.deepEqual(
      readAsked(file).map(({ time, ...one }) => (assert.ok(time > 0), one)),
      [{ words: 'heat map' }],
    );
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  } finally {
    front.close();
    fs.rmSync(dir, { recursive: true });
  }
});

test('the list says what was asked most, with the same request in other small words as one', () => {
  const now = Date.UTC(2027, 0, 2, 12),
    list = askedList(
      [
        { time: now - 5, words: 'news' },
        { time: now - 60_000, words: 'heat map' },
        { time: now - 1_000, words: 'show me the heat map?' },
        { time: now - 9 * 86_400_000, words: 'old one' },
        { time: 'x', words: 'broken' },
      ],
      { now, days: 7 },
    );
  assert.deepEqual(
    list.map((x) => [x.words, x.times]),
    [
      ['show me the heat map?', 2],
      ['news', 1],
    ],
  );
  assert.match(askedText(list), /^ {3}2 × {2}show me the heat map\? {2}\(last 2027-01-02 11:59\)\n/);
  assert.match(askedText([]), /Nobody/);
});
