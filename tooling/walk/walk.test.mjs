import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ROOMS } from '../beta/beta-rooms-list.mjs';
import { teller, unspoken, why } from './kit.mjs';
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

test('public step output hides every temporary tester, even after a retry, without losing contract addresses', () => {
  const wallets = new Set();
  const { print, said } = teller(wallets);
  const first = '0x' + 'ab'.repeat(20);
  const second = '0x' + 'cd'.repeat(20);
  const contract = '0x' + 'ef'.repeat(20);
  wallets.add(first);
  print('error ' + first);
  wallets.add(second);
  print({ owner: second.toUpperCase(), token: contract, previous: first });
  assert.equal(said(), `error [tester]\n{"owner":"[tester]","token":"${contract}","previous":"[tester]"}\n`);
});

test('the printed screen hides the three abbreviated forms of the tester, not other addresses', () => {
  const owner = '0x' + 'ab'.repeat(20);
  const { print, said } = teller(new Set([owner]));
  for (const [left, right] of [
    [6, 4],
    [8, 6],
    [10, 6],
  ]) {
    print({ shown: owner.slice(0, left).toUpperCase() + '…' + owner.slice(-right), other: '0xabcd…1234' });
  }
  assert.equal(said(), '{"shown":"[tester]","other":"0xabcd…1234"}\n'.repeat(3));
});

// A request that fails tells its headers in its message, and what a walk says is public. The tokens here are made up.
test('an error in a walk never says a header or a token, whole or cut off', () => {
  const part = (text) => Buffer.from(text).toString('base64url');
  const token = [part('{"alg":"none"}'), part('{"made":"up for this test"}'), part('made up signature')].join('.');
  const other = 'madeUpOpaqueValue0123456789';
  const failed = (cut) =>
    new Error(
      [
        'route.fetch: getaddrinfo ENOTFOUND app.local-test.invalid',
        'Call log:',
        '  - → POST https://app.local-test.invalid/api/orders',
        '    - accept: */*',
        `    - cookie: session=${other}; other=${other}`,
        `    - X-Api-Key: ${other}`,
        `    - authorization: Bearer ${token.slice(0, cut)}`,
      ].join('\n'),
    );
  for (const cut of [token.length, 45, 12, 4]) {
    const e = failed(cut);
    const { print, said } = teller();
    print(`ERROR ${e.message}`);
    // As a step prints what it caught, alone and inside something else.
    print(String(e));
    print([String(e)], { seen: { why: e.message } });
    print({ accessToken: token.slice(0, cut), refresh_token: other, password: other });
    print(`it had ${token}`);
    const text = said();
    for (const piece of [token.slice(0, Math.min(cut, 12)), part('{"made"').slice(0, 8), other])
      assert.ok(!text.includes(piece), `${cut}: ${text}`);
    // What went wrong is still said, and to which address.
    assert.equal(text.match(/ENOTFOUND app\.local-test\.invalid/g).length, 4);
    assert.equal(text.match(/POST https:\/\/app\.local-test\.invalid\/api\/orders/g).length, 4);
    assert.match(text, /accept: \*\/\*/);
  }
  assert.ok(!why(new Error(`refused: authorization: Bearer ${token}`)).includes(token.slice(0, 12)));
  // What walks print all day stays as it is.
  for (const usual of [
    '{"token":"0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238","wallet":"9960"}',
    'The bearer of this link gets $5',
    'New password: type it twice',
  ])
    assert.equal(unspoken(usual), usual);
});

// The same headers and cookies as a step has them in hand. Every value here is made up.
test('a walk never says the value of a cookie or a header it prints as data, whole, nested or cut off', () => {
  const made = 'madeUpOpaqueValue0123456789';
  const forms = [
    { cookie: `session=${made}; quoted="${made}"; last=${made}` },
    { 'set-cookie': `session=${made}; Path=/` },
    { 'set-cookie': [`session=${made}; Path=/`, `other=${made}`, `ends=${made}\\`] },
    { authorization: `Basic ${made}` },
    { 'Proxy-Authorization': `Digest username="${made}", response="${made}"` },
    [{ name: 'session', value: made }],
    [{ name: 'ifc_rt', value: made, domain: 'app.local-test.invalid', path: '/' }],
    [{ name: 'ifc_rt', value: '48213', domain: 'app.local-test.invalid', path: '/' }],
    [{ name: 'Cookie', value: `ifc_rt=${made}` }],
    [{ name: 'set-cookie', value: `session=${made}; Path=/` }],
    [{ name: 'authorization', value: `Basic ${made}` }],
    [['cookie', `session=${made}`]],
  ];
  const quiet = (text, of) => {
    for (const piece of [made.slice(0, 4), '48213', made.slice(-4)]) assert.ok(!text.includes(piece), `${of}\n${text}`);
    assert.ok(text.includes('(left out)'), `${of}\n${text}`);
  };
  for (const form of forms) {
    const beside = Array.isArray(form) ? [...form, { name: 'accept', value: '*/*' }] : { ...form, accept: '*/*' };
    const json = JSON.stringify(beside);
    const { print, said } = teller();
    print(beside);
    print(json);
    print(JSON.stringify(beside, null, 2));
    print('it had', { seen: beside, after: 'still said' });
    print({ seen: json, after: 'still said' });
    print({ seen: JSON.stringify({ deeper: JSON.stringify(beside, null, 2) }), after: 'still said' });
    quiet(said(), json);
    // Only the value goes: what stands beside and after it is still said, and the first line is still JSON.
    assert.equal(said().match(/\*\/\*/g).length, 6, said());
    assert.equal(said().match(/still said/g).length, 3, said());
    assert.deepEqual(Object.keys(JSON.parse(said().split('\n')[0])), Object.keys(beside));
    quiet(why(new Error(`refused: ${json}`)), json);
    // Cut anywhere inside the value, alone and inside something else.
    for (let cut = json.search(/madeUp|48213/) + 4; cut < json.search(/\*\/\*/); cut += 3) {
      const { print, said } = teller();
      print(json.slice(0, cut));
      print({ seen: json.slice(0, cut), after: 'still said' });
      print({ seen: JSON.stringify({ deeper: json }).slice(0, cut + 20) });
      quiet(said(), `${cut}: ${json}`);
    }
  }
  quiet(unspoken(`{ 'set-cookie': 'session=${made}', cookies: [ { name: 'ifc_rt', value: '${made}' } ] }`), 'as node shows it');
  // What walks print all day stays as it is.
  for (const usual of [
    { accept: '*/*', 'content-type': 'application/json', 'x-request-id': '7f3a' },
    [
      { name: 'content-type', value: 'application/json; charset=utf-8' },
      { name: 'size', value: '0.0125' },
      { name: 'coin', value: 'Bitcoin', seen: true },
      { name: 'Take profit', value: '$71,250.50' },
      { name: 'note', value: 'nothing of yours is open' },
      { name: 'wallet', value: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' },
      { name: 'value', type: 'uint256' },
    ],
    { cookie: '', cookies: 2, signedIn: true, buttons: ['Accept cookies', 'Decline'] },
  ]) {
    const { print, said } = teller();
    print(usual);
    print({ seen: JSON.stringify(usual, null, 2) });
    assert.equal(said(), `${JSON.stringify(usual)}\n${JSON.stringify({ seen: JSON.stringify(usual, null, 2) })}\n`);
  }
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

// The ready steps press what the app's recorded walks press. Whoever renames one of those helpers hears it here and not from a walk that stops.
test('every helper the ready steps take from the recorded walks is there', () => {
  const steps = readFileSync(new URL('./steps.mjs', import.meta.url), 'utf8');
  const taken = [...steps.matchAll(/recorded\('([\w.-]+)'\)\)\s*\.(\w+)/g)].map(([, file, name]) => [file, name]);
  for (const [, name] of steps.matchAll(/(?<!-)\bfront\.(\w+)/g)) taken.push(['next-front.mjs', name]);
  assert.ok(taken.length > 8, `only ${taken.length} found`);
  for (const [file, name] of taken) {
    const text = readFileSync(new URL(`../../apps/customer/tests/real-app/${file}`, import.meta.url), 'utf8');
    assert.ok(new RegExp(`export (async )?(function|const) ${name}\\b`).test(text), `${file} has no ${name}`);
  }
});

test('every page beside the app on the beta opens in a walk too', () => {
  assert.deepEqual(ROOMS.flatMap((room) => room.host ?? []).sort(), BESIDE.map((name) => `${name}.intafaced.com`).sort());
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
