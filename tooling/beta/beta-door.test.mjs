import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { outerLoginKey } from '../scripts/short-way-in.mjs';
import { ownTemp } from '../scripts/own-temp.test-util.mjs';
import { DOOR_HOST, doorClaims, doorCommand, doorPaths, isGuest } from './beta-door.mjs';
import { signedJwt, testLogin } from './beta-login.test-util.mjs';
import { frontApp, frontDoor, frontMail, viewerToken } from './beta-front.mjs';

const home = ownTemp();
process.env.TMPDIR = home;
const ORIGIN = `https://${DOOR_HOST}`;
const port = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

/** The entrance before the real front of the app, and a stack behind it that writes down what reaches it. */
async function open(t, { opened = true } = {}) {
  const dir = fs.mkdtempSync(path.join(home, 'door-'));
  const secrets = { internal: 'TEST-internal-secret' };
  fs.mkdirSync(path.join(dir, 'state'));
  fs.writeFileSync(path.join(dir, 'state', 'secrets.json'), JSON.stringify(secrets));
  const seen = [];
  const stack = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      if (req.url === '/moves') res.writeHead(302, { location: 'http://localhost:6210/elsewhere' });
      else res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'ifc_rt=r; Path=/; HttpOnly' });
      res.end('{}');
    });
  });
  stack.on('upgrade', (_req, socket) => {
    socket.on('error', () => undefined);
    socket.on('end', () => socket.end());
    socket.resume();
    socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
  });
  const upstream = await port(stack);
  const app = frontApp({ upstream, mailUpstream: upstream, dir, cacheMs: 0, ...testLogin });
  const mail = frontMail({ upstream, ...testLogin });
  const to = await port(app);
  const paths = doorPaths(dir);
  let now = Date.now();
  const door = frontDoor({ to, paths, now: () => now });
  const at = await port(door);
  t.after(() => {
    for (const server of [door, app, mail, stack]) {
      server.closeAllConnections();
      server.close();
    }
  });
  const said = [];
  const command = (...argv) => doorCommand(argv, { paths, now, say: (line) => said.push(line) });
  if (opened) command('open');
  const make = (...argv) => {
    command('make', ...argv);
    const file = /only in (.+?)\. Nothing was sent/.exec(said.at(-1))[1];
    return fs
      .readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split('\t')[1].slice(ORIGIN.length));
  };
  const ask = (url, { method = 'GET', headers = {}, body = '', to: other = at } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: other, method, path: url, headers: { host: DOOR_HOST, accept: 'text/html', ...headers } },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  /** A browser that keeps its cookies. */
  const browser = () => {
    const jar = new Map();
    let policy = '';
    const go = async (url, { headers = {}, ...options } = {}) => {
      const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
      const res = await ask(url, { ...options, headers: { ...(cookie ? { cookie } : {}), ...headers } });
      for (const line of res.headers['set-cookie'] ?? []) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
        jar.set(name, value);
      }
      if (/<form/.test(res.text)) policy = res.headers['referrer-policy'];
      return res;
    };
    // External: the Fetch standard. A browser names the page that pressed only where that page's own policy lets it.
    const press = (url, headers = { origin: policy === 'no-referrer' ? 'null' : ORIGIN }) => go(url, { method: 'POST', headers });
    return { jar, go, press };
  };
  const addressOf = async (who) => {
    await who.go('/api/identity/trpc/auth.outerLogin', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: '{}',
    });
    const { ticket } = JSON.parse(seen.at(-1).body);
    if (!ticket) return null;
    const [body, seal] = ticket.split('.');
    assert.equal(seal, createHmac('sha256', outerLoginKey(secrets)).update(`outer-login:${body}`).digest('base64url'));
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')).email;
  };
  return { dir, paths, seen, at, to, mail, said, command, make, ask, browser, addressOf, later: (ms) => (now += ms) };
}

test('one person comes in by their link and is somebody of their own to the app', async (t) => {
  const { make, browser, addressOf, seen, dir, paths } = await open(t);
  const [mine, hers] = make('2', '--group', 'https://beta.intafaced.com/join/F3VgSKeCTZf1anc5');
  const [me, her] = [browser(), browser()];
  // A chat that opens the link to draw a picture of it uses nothing up.
  assert.equal((await browser().go(mine)).status, 200);
  assert.match((await me.go(mine)).text, /Come in/);
  const into = await me.press(mine);
  assert.deepEqual([into.status, into.headers.location], [303, '/join/F3VgSKeCTZf1anc5']);
  await her.go(hers);
  await her.press(hers);
  const [a, b] = [await addressOf(me), await addressOf(her)];
  assert.match(a, /^guest-[a-z2-9]{12}@local-test\.invalid$/);
  assert.notEqual(a, b);
  assert.ok(isGuest(viewerToken(a)));
  const invited = JSON.parse(fs.readFileSync(path.join(dir, 'invited.json'), 'utf8'));
  assert.deepEqual(Object.values(invited.emails).sort(), [a, b].sort(), 'both get their test money like any tester');
  // The stack reads its own names and no word of this door.
  const got = seen.at(-1).headers;
  assert.deepEqual([got.host, got.origin], ['localhost:6210', 'http://localhost:6210']);
  assert.equal(got['cf-access-jwt-assertion'], undefined);
  assert.doesNotMatch(String(got.cookie), /intafaced_in/);
  assert.equal((await me.go('/moves')).headers.location, `${ORIGIN}/elsewhere`);
  // Neither file nor screen ever holds a code.
  assert.ok(!fs.readFileSync(paths.file, 'utf8').includes(mine.slice(4)));
});

// Catches: a link passed on that opens the first person's account, two at the same moment, and a press whose answer got lost.
test('a link is used up by the first who presses, and only their browser may press again', async (t) => {
  const { make, browser, addressOf } = await open(t);
  const [link] = make('1');
  const people = [browser(), browser(), browser()];
  for (const one of people) await one.go(link);
  const statuses = (await Promise.all(people.map((one) => one.press(link)))).map((r) => r.status);
  assert.deepEqual([...statuses].sort(), [303, 409, 409]);
  const first = people[statuses.indexOf(303)],
    other = people[statuses.indexOf(409)];
  const address = await addressOf(first);
  first.jar.delete('__Host-intafaced_in');
  assert.equal((await first.press(link)).status, 303);
  assert.equal(await addressOf(first), address);
  assert.match((await other.go(link)).text, /was used/);
  assert.equal((await other.go('/')).status, 403);
});

// The attempt to get in, or further in, without being asked.
test('nobody gets in without a link of their own, nor behind what the outer login protects', async (t) => {
  const { make, browser, ask, seen, mail, to, addressOf } = await open(t);
  const [link] = make('1');
  const me = browser();
  await me.go(link);
  for (const headers of [{}, { origin: 'https://evil.example' }, { origin: 'https://beta.intafaced.com' }])
    assert.equal((await me.press(link, headers)).status, 403, 'pressed by another page');
  await me.press(link);
  const address = await addressOf(me);
  const before = seen.length;
  const [guest, seal] = me.jar.get('__Host-intafaced_in').split('.');
  const planted = [
    `guest-aaaaaaaaaaaa.${seal}`,
    `${guest}.${createHmac('sha256', 'guessed').update(guest).digest('base64url')}`,
    guest,
    `${guest}.${seal}.x`,
  ];
  for (const value of planted) assert.equal((await ask('/', { headers: { cookie: `__Host-intafaced_in=${value}` } })).status, 403, value);
  const login = signedJwt({ email: 'victim@example.com' });
  assert.equal((await ask('/', { headers: { 'cf-access-jwt-assertion': login, cookie: `CF_Authorization=${login}` } })).status, 403);
  for (const url of [
    '/__tour/on',
    '/__tour/tour.js',
    '/__beta/rewind',
    '/__beta/full-way',
    '/__beta/try.js?try=x',
    '/film/',
    '/%5f_tour/on',
    '/x/../__tour/on',
    '//evil.example',
  ])
    assert.equal((await me.go(url)).status, 404, url);
  assert.equal(seen.length, before, 'none of it reached the stack');
  assert.equal((await ask('/', { headers: { host: 'beta.intafaced.com', cookie: `__Host-intafaced_in=${guest}.${seal}` } })).status, 404);
  // A build that is tried out needs its name in the address or a cookie: neither gets through.
  await me.go('/?try=x&a=1', { headers: { cookie: `__Host-intafaced_in=${guest}.${seal}; intafaced_try=x; intafaced_tour=1; keep=1` } });
  assert.deepEqual([seen.at(-1).url, seen.at(-1).headers.cookie], ['/?a=1', 'keep=1']);
  // Who they say they are beside it counts for nothing.
  await me.go('/api/x', { headers: { 'cf-access-jwt-assertion': login, 'x-beta-viewer': 'victim', 'x-forwarded-for': '9.9.9.9' } });
  assert.equal(seen.at(-1).headers['x-forwarded-for'], '127.0.0.1');
  assert.equal(await addressOf(me), address);
  // Words made up in this door's manner, straight at the front and at the mailbox.
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const text = `${part({ alg: 'HS256', kid: 'own-door' })}.${part({ email: 'victim@example.com', exp: 9_999_999_999 })}`;
  const made = `${text}.${createHmac('sha256', 'guessed').update(text).digest('base64url')}`;
  assert.equal(doorClaims(made), null);
  const own = '/__beta/code?for=victim@example.com';
  assert.equal((await ask(own, { to, headers: { host: 'beta.intafaced.com', 'cf-access-jwt-assertion': made } })).status, 403);
  const mailbox = await port(mail);
  assert.equal(
    (await ask('/', { to: mailbox, headers: { host: 'beta-mail.intafaced.com', 'cf-access-jwt-assertion': made } })).status,
    403,
  );
  // Another person's address in a sign-in is refused, as behind the login.
  const body = JSON.stringify({ email: 'victim@example.com' });
  const res = await me.go('/api/identity/trpc/auth.loginCodeRequest', {
    method: 'POST',
    body,
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
  });
  assert.match(res.text, /beta\.address_not_yours/);
});

test('it has a most and an end, and one that is taken back is out at once, its open line too', { timeout: 60_000 }, async (t) => {
  const { make, command, browser, at, said, later, addressOf } = await open(t);
  const [mine, hers] = make('2', '--days', '3', '--most', '3');
  assert.throws(() => command('make', '2'), /2 of at most 3 stand already/);
  const [me, her] = [browser(), browser()];
  for (const [who, link] of [
    [me, mine],
    [her, hers],
  ]) {
    await who.go(link);
    await who.press(link);
  }
  const line = net.connect(at, '127.0.0.1');
  const closed = new Promise((resolve) => line.on('close', () => resolve(true)));
  line.on('error', () => undefined);
  line.write(
    `GET /ws HTTP/1.1\r\nHost: ${DOOR_HOST}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nCookie: __Host-intafaced_in=${me.jar.get('__Host-intafaced_in')}\r\n\r\n`,
  );
  assert.match(String(await new Promise((resolve) => line.once('data', resolve))), /^HTTP\/1\.1 101/);
  const address = await addressOf(me);
  assert.equal(command('back', '1'), address, 'whose sign-ins are to be ended');
  assert.equal(await closed, true);
  assert.equal((await me.go('/')).status, 403);
  assert.match((await me.go(mine)).text, /is over/);
  assert.equal((await me.press(mine)).status, 404);
  assert.equal((await her.go('/')).status, 200);
  later(4 * 86_400_000);
  assert.equal((await her.go('/')).status, 403, 'the end counts for who is in as well');
  command();
  assert.ok(!said.join('\n').includes('@') && !/\/in\/[a-z2-9]{20}/.test(said.join('\n')), 'the commands name nobody and show no link');
});

test('a second device of the same person comes in by a link that lasts ten minutes and works once', async (t) => {
  const { make, browser, addressOf, later } = await open(t);
  const [link] = make('1');
  const [laptop, phone, thief] = [browser(), browser(), browser()];
  await laptop.go(link);
  await laptop.press(link);
  assert.equal((await phone.press('/in/another')).status, 403, 'only who is in makes one');
  const pair = async () => /\/in\/[a-z2-9]{20}/.exec((await laptop.press('/in/another')).text)[0];
  const old = await pair();
  later(11 * 60_000);
  await phone.go(old);
  assert.equal((await phone.press(old)).status, 404);
  const next = await pair();
  for (const one of [phone, thief]) await one.go(next);
  assert.equal((await phone.press(next)).status, 303);
  assert.equal((await thief.press(next)).status, 404);
  assert.equal(await addressOf(phone), await addressOf(laptop));
});

test('until it is opened it answers nobody, and a file that can’t be read opens nothing', async (t) => {
  const { make, browser, command, paths, ask } = await open(t, { opened: false });
  const [link] = make('1');
  const me = browser();
  assert.equal((await me.go(link)).status, 404);
  command('open');
  await me.go(link);
  await me.press(link);
  assert.equal((await me.go('/')).status, 200);
  command('shut');
  assert.equal((await me.go('/')).status, 404);
  command('open');
  fs.writeFileSync(paths.file, '{');
  assert.equal((await me.go('/')).status, 404);
  assert.throws(() => command('make', '1'), /can't be read/);
  assert.equal((await ask(link)).status, 404);
});

test('guessing is stopped', async (t) => {
  const { ask, browser, make } = await open(t);
  const [link] = make('1');
  for (let i = 0; i < 21; i++) await ask(`/in/${'a'.repeat(20)}`);
  assert.equal((await ask(link)).status, 429);
  const elsewhere = browser();
  assert.equal((await elsewhere.go(link, { headers: { 'cf-connecting-ip': '203.0.113.9' } })).status, 200);
});
