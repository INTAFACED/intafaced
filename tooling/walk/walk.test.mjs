import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { ROOMS } from '../beta/beta-rooms-list.mjs';
import { WALK_ORIGIN } from '../scripts/local-test-facts.mjs';
import { caughtUp, hearsAsking, here, HOST, PUBLIC, teller, unspoken, why, wrong, ZONE } from './kit.mjs';
import { everyday } from './steps.mjs';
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
// The pretend bank and card company open only at the beta's address and at this one. Under another name a walk loses whole rooms of Money without a word.
test('the stack knows a walk by the address it stands at', () => assert.equal(PUBLIC, WALK_ORIGIN));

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

// The walk's own door, as machine.mjs opens it: a name that only the browser can find, and a certificate of its own.
test('holding back one answer of a bundle leaves the others, and a walk that cannot do it fails', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'walk-door-'));
  const [key, cert] = [path.join(dir, 'key.pem'), path.join(dir, 'cert.pem')];
  const made = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-keyout', key, '-out', cert];
  execFileSync('openssl', ['req', '-x509', ...made, '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:*.${ZONE}`], {
    stdio: 'ignore',
  });
  const got = [];
  let whole = 200;
  const server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    got.push({ host: req.headers.host, url: req.url, authorization: req.headers.authorization, cookie: req.headers.cookie });
    const answers = new URL(req.url, PUBLIC).searchParams.getAll('ask').map((ask) => ({ status: 200, body: { ask } }));
    res.writeHead(whole, { 'content-type': 'application/json', 'x-request-id': 'r1' }).end(JSON.stringify({ answers }));
  });
  await new Promise((up) => server.listen(0, '127.0.0.1', up));
  Object.assign(here, { door: `127.0.0.1:${server.address().port}`, cert: readFileSync(cert, 'utf8') });
  const asks = ['/api/v1/venue/balances', '/api/v1/venue/fills?limit=5', '/api/v1/venue/positions'];
  const bundle = `${PUBLIC}/api/v1/together?${asks.map((ask) => `ask=${ask}`).join('&')}`;
  let handler = null;
  const page = {
    route: async (_, one) => void (handler = one),
    unroute: async () => {},
    isClosed: () => false,
    context: () => ({ cookies: async () => [{ name: 'seat', value: 'made-up' }] }),
  };
  const { holdBack } = everyday({ page, size: 'laptop' }, () => null);
  /** What the page gets for one question, as Playwright would hand it on. */
  const asked = async (url, gaveUp = null) => {
    let out = null;
    const request = {
      url: () => url,
      method: () => 'GET',
      headers: () => ({ authorization: 'made-up' }),
      postDataBuffer: () => null,
      failure: () => gaveUp,
      frame: () => ({ page: () => page }),
    };
    await handler({
      request: () => request,
      // What Playwright answers in a walk, whose names only the browser knows.
      fetch: async () => Promise.reject(new Error(`route.fetch: getaddrinfo ENOTFOUND ${HOST}`)),
      fulfill: async (answer) => void (out = answer),
      fallback: async () => void (out = 'passed on'),
      abort: async () => void (out = 'aborted'),
    });
    return out;
  };
  const answersOf = (out) => JSON.parse(out.body).answers;
  const came = (ask) => ({ status: 200, body: { ask } });
  try {
    const failing = await holdBack('fills', { fail: 503 });
    const first = await asked(bundle);
    assert.equal(first.status, 200);
    assert.equal(first.headers['x-request-id'], 'r1');
    assert.equal(answersOf(first)[1].status, 503);
    assert.deepEqual([answersOf(first)[0], answersOf(first)[2]], [came(asks[0]), came(asks[2])]);
    assert.deepEqual(got, [{ host: HOST, url: bundle.slice(PUBLIC.length), authorization: 'made-up', cookie: 'seat=made-up' }]);
    assert.equal(await asked(`${PUBLIC}/api/v1/together?ask=${asks[0]}`), 'passed on');
    assert.equal(await failing.letGo(), 'fills was held back 1 times');

    const late = await holdBack('fills');
    assert.deepEqual(answersOf(await asked(bundle)), [came(asks[0]), null, came(asks[2])]);
    // Refused as a whole, it reaches the page as it came.
    whole = 401;
    const refused = await asked(bundle);
    assert.equal(refused.status, 401);
    await late.letGo();
    assert.deepEqual(wrong, []);

    await new Promise((down) => server.close(down));
    const broken = await holdBack('fills', { fail: 503 });
    // A page that has gone on by itself is no fault.
    await asked(bundle, { errorText: 'net::ERR_ABORTED' });
    assert.deepEqual(wrong, []);
    assert.equal(await asked(bundle), 'aborted');
    await asked(bundle);
    assert.equal(wrong.length, 1, 'said once, however often it is asked');
    await assert.rejects(broken.letGo(), /^Error: holding back fills: .*ECONNREFUSED/);
  } finally {
    wrong.length = 0;
    Object.assign(here, { door: null, cert: null });
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches: the first press of a step lost on a button that is off while the page reads again what got too old during the pause (#23410).
test('a page that stood still has caught up only when what it then asks for has come', async (t) => {
  const page = Object.assign(new EventEmitter(), { evaluate: async (look) => look() });
  globalThis.document = { fonts: { status: 'loaded' }, getAnimations: () => [] };
  try {
    hearsAsking(page);
    // The pause, in which nothing is asked.
    const now = performance.now.bind(performance);
    t.mock.method(performance, 'now', () => now() + 15_000);
    let review = 'off';
    const read = {};
    setTimeout(() => page.emit('request', read), 30);
    setTimeout(() => ((review = 'on'), page.emit('requestfinished', read)), 200);
    await caughtUp(page, 3000);
    assert.equal(review, 'on');
  } finally {
    delete globalThis.document;
  }
});

// Git lets one fetch at a time write how deep a shallow copy goes, and turns the others away: they have to come again until each had its turn.
test('two runs of ten files started together on one computer all get their branches', async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'walks-'));
  const git = (...args) => execFileSync('git', args, { cwd: home, encoding: 'utf8' }).trim();
  try {
    git('init', '-q', '-b', 'main', 'theirs');
    git('-C', 'theirs', '-c', 'user.name=walk', '-c', 'user.email=walk@local-test.invalid', 'commit', '-q', '--allow-empty', '-m', 'one');
    git('-C', 'theirs', 'branch', 'walks/root');
    // Their answer takes a moment, as GitHub's does: meanwhile another fetch writes the depth this one has already read.
    writeFileSync(path.join(home, 'slow.sh'), '#!/bin/sh\nsleep 0.3\nexec "$@"\n', { mode: 0o755 });
    const far = `#!/bin/sh\nexec git -c uploadpack.packObjectsHook=${home}/slow.sh upload-pack "$@"\n`;
    writeFileSync(path.join(home, 'far.sh'), far, { mode: 0o755 });
    git('init', '-q', '--bare', 'repo.git');
    git('-C', 'repo.git', 'remote', 'add', 'origin', `file://${home}/theirs`);
    git('-C', 'repo.git', 'config', 'remote.origin.uploadpack', path.join(home, 'far.sh'));
    const run = `const { fetchRefs } = await import(${JSON.stringify(new URL('./walk.mjs', import.meta.url).href)});
      const all = await Promise.allSettled(Array.from({ length: 10 }, () => fetchRefs(['walks/root', 'main'])));
      console.log(JSON.stringify(all.filter((one) => one.reason).map((one) => one.reason.message)));`;
    const two = await Promise.all(
      [1, 2].map(() =>
        promisify(execFile)(process.execPath, ['--input-type=module', '-e', run], { env: { ...process.env, WALKS_HOME: home } }),
      ),
    );
    assert.deepEqual(
      two.flatMap((one) => JSON.parse(one.stdout)),
      [],
    );
    assert.equal(git('-C', 'repo.git', 'rev-parse', 'refs/remotes/origin/main'), git('-C', 'theirs', 'rev-parse', 'main'));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
