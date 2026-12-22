import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PUBLIC_ORIGIN, VIEWER_HEADER, appRequestHeaders, publicLocation, viewerFromAccess, viewerToken } from './beta-front.mjs';
import { viewerRows } from './beta-host.mjs';
import { TOKEN_RE, agentsInvite } from './beta-invited.mjs';
import { contractRecords } from '../scripts/contract-records.mjs';

const ownBetaDir = () => mkdtempSync(join(tmpdir(), 'beta-front-own-'));

test('the public origin becomes the stack loopback origin; any other origin passes unchanged, so Edge still refuses it', () => {
  assert.equal(appRequestHeaders({ origin: PUBLIC_ORIGIN, host: 'beta.intafaced.com' }).origin, 'http://localhost:6210');
  assert.equal(appRequestHeaders({ origin: 'https://evil.example' }).origin, 'https://evil.example');
  assert.equal(appRequestHeaders({ origin: `${PUBLIC_ORIGIN}.evil.example` }).origin, `${PUBLIC_ORIGIN}.evil.example`);
  assert.equal(appRequestHeaders({ origin: 'http://beta.intafaced.com' }).origin, 'http://beta.intafaced.com');
  assert.equal(appRequestHeaders({}).host, 'localhost:6210');
  assert.equal(appRequestHeaders({ referer: `${PUBLIC_ORIGIN}/trade` }).referer, 'http://localhost:6210/trade');
  assert.equal(appRequestHeaders({ referer: `${PUBLIC_ORIGIN}.evil.example/x` }).referer, `${PUBLIC_ORIGIN}.evil.example/x`);
});

test("Cloudflare Access's token never reaches the stack; the app's own cookies do", () => {
  const h = appRequestHeaders({ 'cf-access-jwt-assertion': 'jwt', cookie: 'CF_Authorization=jwt; ifc_rt=r' });
  assert.equal(h['cf-access-jwt-assertion'], undefined);
  assert.equal(h.cookie, 'ifc_rt=r');
  assert.equal(appRequestHeaders({ cookie: 'CF_Authorization=jwt' }).cookie, undefined);
});

test('hop-by-hop headers are dropped, except on a WebSocket handshake', () => {
  assert.equal(appRequestHeaders({ connection: 'keep-alive', upgrade: 'websocket' }).upgrade, undefined);
  assert.equal(appRequestHeaders({ connection: 'Upgrade', upgrade: 'websocket' }, { upgrade: true }).upgrade, 'websocket');
});

test('a Location on the loopback origin points at the public origin; others stay', () => {
  assert.equal(publicLocation('http://localhost:6210/home'), `${PUBLIC_ORIGIN}/home`);
  assert.equal(publicLocation('http://127.0.0.1:6210'), PUBLIC_ORIGIN);
  assert.equal(publicLocation('https://evil.example/x'), 'https://evil.example/x');
  assert.equal(publicLocation('http://localhost:62100/x'), 'http://localhost:62100/x');
});

test("the mailbox's viewer comes from the Access token's email; without a token there is no viewer", () => {
  const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  assert.equal(viewerToken('Alice@Gmail.com'), viewerToken('alice@gmail.com'));
  assert.match(viewerToken('alice@gmail.com'), /^alice-gmail-com-[0-9a-f]{10}$/);
  assert.equal(viewerToken('no at sign'), null);
  assert.equal(viewerFromAccess({ 'cf-access-jwt-assertion': jwt({ email: 'alice@gmail.com' }) }), viewerToken('alice@gmail.com'));
  assert.equal(viewerFromAccess({ cookie: `x=1; CF_Authorization=${jwt({ email: 'bob@x.io' })}` }), viewerToken('bob@x.io'));
  assert.equal(viewerFromAccess({}), null);
  assert.equal(viewerFromAccess({ 'cf-access-jwt-assertion': 'not-a-jwt' }), null);
  assert.equal(viewerFromAccess({ 'cf-access-jwt-assertion': jwt({ sub: 'no email' }) }), null);
  assert.equal(VIEWER_HEADER, 'x-beta-viewer');
});

test("each viewer sees only the mail of the TEST addresses they created; no token reaches another viewer's", () => {
  const people = ['alice@gmail.com', 'alice@gmail.com.au', 'john.smith@outlook.com', 'john_smith@outlook.com', 'a.b@x.io', 'a@b.x.io'];
  const tokens = people.map(viewerToken);
  assert.equal(new Set(tokens).size, people.length, 'one token per email');
  const rows = tokens.flatMap((t, i) => [
    { email: `${t}@local-test.invalid`, code: `${i}a` },
    { email: `${t}.2@local-test.invalid`, code: `${i}b` },
  ]);
  rows.push({ email: 'nino1@local-test.invalid', code: 'old' });
  tokens.forEach((t, i) =>
    assert.deepEqual(
      viewerRows(rows, t).map((r) => r.code),
      [`${i}a`, `${i}b`],
      people[i],
    ),
  );
  assert.deepEqual(viewerRows(rows, ''), []);
  assert.deepEqual(viewerRows(rows, null), []);
});

test("an Access service token is the walk's one viewer, which sees only its own TEST addresses' mail; no token is still no viewer", () => {
  const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const service = (clientId) => ({ 'cf-access-jwt-assertion': jwt({ common_name: clientId, sub: '', type: 'app' }) });
  const walker = viewerFromAccess(service('e11ea159be0e5834de06e78022aa59f1.access'));
  assert.ok(walker, 'a service token names a viewer');
  assert.match(walker, TOKEN_RE, "a viewer token's shape, so the mailbox records it");
  assert.ok(agentsInvite(walker), "the agents' own walk: its wallets stay at the TEST provider");
  assert.equal(
    viewerFromAccess(service('0123456789abcdef0123456789abcdef.access')),
    walker,
    "a later run's service token reads the same mail",
  );
  assert.equal(viewerFromAccess({ cookie: `CF_Authorization=${jwt({ common_name: 'x.access' })}` }), walker);
  const people = ['alice@gmail.com', 'zenyoda@gmail.com', 'zenyoda-service-walk@x.io'];
  for (const p of people) assert.notEqual(viewerToken(p), walker, p);
  const alice = viewerToken('alice@gmail.com');
  const rows = [
    { email: `${walker}.pubmx23rgr9@local-test.invalid`, code: 'walk' },
    { email: `${alice}.1@local-test.invalid`, code: 'alice' },
    { email: 'pubmx23rgr9@local-test.invalid', code: 'box' },
    { email: `${walker}x.1@local-test.invalid`, code: 'lookalike' },
  ];
  assert.deepEqual(
    viewerRows(rows, walker).map((r) => r.code),
    ['walk'],
  );
  assert.deepEqual(
    viewerRows(rows, alice).map((r) => r.code),
    ['alice'],
  );
  assert.equal(viewerFromAccess({}), null, 'no Access token, no viewer');
  assert.equal(
    viewerFromAccess({ 'cf-access-jwt-assertion': jwt({ sub: '', type: 'app' }) }),
    null,
    'a token naming neither email nor client',
  );
  assert.equal(viewerFromAccess({ 'cf-access-jwt-assertion': jwt({ common_name: '  ' }) }), null);
});

test("through the front, a service token's mailbox holds only the walk's mail, and the walk signs up only under its token", async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const http = await import('node:http');
  const { frontApp, frontMail } = await import('./beta-front.mjs');
  const { betaPaths, serveMailbox } = await import('./beta-host.mjs');
  const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const listening = (server) =>
    new Promise((r) => (server.listening ? r(server.address().port) : server.on('listening', () => r(server.address().port))));
  const paths = betaPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-walk-')));
  fs.mkdirSync(paths.state, { recursive: true });
  const walkJwt = jwt({ common_name: 'e11ea159be0e5834de06e78022aa59f1.access', sub: '', type: 'app' });
  const walker = viewerFromAccess({ 'cf-access-jwt-assertion': walkJwt });
  const alice = viewerToken('alice@gmail.com');
  const expires = '2099-01-01T00:00:00.000Z';
  const line = (email, code) => `LOCAL-TEST purpose=signup-code email=${email} code=${code} expires=${expires}`;
  fs.writeFileSync(
    path.join(paths.state, 'email-outbox.log'),
    `${[line(`${walker}.pubx@local-test.invalid`, '111111'), line(`${alice}.1@local-test.invalid`, '222222'), line('pubx@local-test.invalid', '333333')].join('\n')}\n`,
  );
  const mailbox = serveMailbox(paths, 0, { walletProvider: 'turnkey' });
  const mailPort = await listening(mailbox);
  const front = frontMail({ upstream: mailPort }).listen(0, '127.0.0.1');
  const port = await listening(front);
  const ask = (p, { method = 'GET', path: at = '/', headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: p, method, path: at, headers }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      });
      r.on('error', reject);
      r.end(body);
    });
  const view = (headers) => ask(port, { headers: { host: 'beta-mail.intafaced.com', ...headers } });
  const seen = [];
  const stack = http.createServer((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"result":{"data":{"accepted":true}}}');
  });
  stack.listen(0, '127.0.0.1');
  const app = frontApp({ upstream: await listening(stack), dir: ownBetaDir(), statusFile: '/nonexistent/status.json' }).listen(
    0,
    '127.0.0.1',
  );
  const appPort = await listening(app);
  const signUp = (email) => {
    const body = JSON.stringify({ channel: 'email', handle: 'pubx', email, password: 'x', country: 'DE', dateOfBirth: '1990-01-01' });
    return ask(appPort, {
      method: 'POST',
      body,
      path: '/api/identity/trpc/auth.signUpFinish',
      headers: {
        host: 'beta.intafaced.com',
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        'cf-access-jwt-assertion': walkJwt,
      },
    });
  };
  try {
    const walk = await view({ 'cf-access-jwt-assertion': walkJwt });
    assert.equal(walk.status, 200);
    assert.ok(walk.text.includes('111111'), "the walk's own code");
    assert.ok(!walk.text.includes('222222') && !walk.text.includes('333333'), "no one else's");
    assert.ok(walk.text.includes(`<code id="signup-address">${walker}.1@local-test.invalid</code>`), 'names the address to sign up with');
    const person = await view({ cookie: `CF_Authorization=${jwt({ email: 'alice@gmail.com' })}` });
    assert.ok(person.text.includes('222222') && !person.text.includes('111111') && !person.text.includes('333333'));
    const none = await view({});
    assert.equal(none.status, 403);
    assert.match(none.text, /sign in through the beta login first/);
    const other = await signUp('pubx@local-test.invalid');
    assert.equal(other.status, 400, 'an address outside its token is refused, so its code never goes where it cannot read');
    assert.match(JSON.parse(other.text).error.message, new RegExp(`${walker}\\.1@local-test\\.invalid`));
    assert.equal(seen.length, 0);
    assert.equal((await signUp(`${walker}.pubx@local-test.invalid`)).status, 200);
    assert.equal(seen.length, 1);
  } finally {
    for (const s of [front, mailbox, app, stack]) s.close();
  }
});

test('the front sends the caller address from Cf-Connecting-Ip and drops every forwarding header a caller sent', () => {
  const h = appRequestHeaders(
    {
      'cf-connecting-ip': '203.0.113.10',
      'x-forwarded-for': '192.0.2.1',
      'x-real-ip': '192.0.2.1',
      forwarded: 'for=192.0.2.1',
      'x-forwarded-host': 'evil.example',
    },
    { peer: '127.0.0.1' },
  );
  assert.equal(h['x-forwarded-for'], '203.0.113.10');
  assert.equal(h['x-real-ip'], undefined);
  assert.equal(h.forwarded, undefined);
  assert.equal(h['x-forwarded-host'], undefined);
  assert.equal(appRequestHeaders({ 'x-forwarded-for': '192.0.2.1' }, { peer: '127.0.0.1' })['x-forwarded-for'], '127.0.0.1');
  assert.equal(appRequestHeaders({ 'cf-connecting-ip': 'not-an-ip' }, { peer: '127.0.0.1' })['x-forwarded-for'], '127.0.0.1');
  assert.equal(
    appRequestHeaders({ 'cf-connecting-ip': '2001:db8::1' }, { upgrade: true, peer: '127.0.0.1' })['x-forwarded-for'],
    '2001:db8::1',
  );
});

test("two callers through the front get two of Edge's rate-limit buckets; a spoofed forwarded header is ignored", async () => {
  const { createRequire } = await import('node:module');
  const http = await import('node:http');
  const { frontApp } = await import('./beta-front.mjs');
  const { forwardedFor } = await import('../scripts/local-test-stack.mjs');
  const edgeRequire = createRequire(new URL('../../services/svc-edge/package.json', import.meta.url));
  const Fastify = edgeRequire('fastify');
  const rateLimit = edgeRequire('@fastify/rate-limit');
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

  const edgeDefs = (await import('../scripts/local-stack-services/edge.mjs')).default;
  const edgeEnv = (origin) =>
    edgeDefs({
      c: () => ({}),
      secrets: {},
      urlOf: () => 'http://127.0.0.1:1',
      PORTS: { edge: 1 },
      P: { data: '/x' },
      UNUSED: 'x',
      PUBLIC_ORIGIN: origin,
      EDGE_UPSTREAMS: {},
      EDGE_ABSENT: {},
    }).env();
  assert.equal(edgeEnv(null).EDGE_TRUST_PROXY, undefined, 'a stack reached directly trusts no forwarded header');
  const edge = Fastify({ trustProxy: edgeEnv('https://beta.intafaced.com').EDGE_TRUST_PROXY });
  await edge.register(rateLimit, { max: 1, timeWindow: 60_000 });
  edge.get('/api/x', async (req) => ({ ip: req.ip }));
  await edge.listen({ port: 0, host: '127.0.0.1' });
  const edgePort = edge.server.address().port;

  const customer = http.createServer((req, res) => {
    const headers = { ...req.headers, 'x-forwarded-for': forwardedFor(req.headers['x-forwarded-for'], req.socket.remoteAddress, true) };
    const up = http.request({ host: '127.0.0.1', port: edgePort, method: req.method, path: req.url, headers }, (ur) => {
      res.writeHead(ur.statusCode, ur.headers);
      ur.pipe(res);
    });
    req.pipe(up);
  });
  const customerPort = await listen(customer);
  const front = frontApp({ upstream: customerPort, dir: ownBetaDir(), statusFile: '/nonexistent/status.json' });
  const frontPort = await listen(front);

  const call = (headers) =>
    new Promise((resolve, reject) => {
      const r = http.request(
        {
          host: '127.0.0.1',
          port: frontPort,
          path: '/api/x',
          headers: { host: 'beta.intafaced.com', accept: 'application/json', ...headers },
        },
        (res) => {
          let body = '';
          res.on('data', (c) => (body += c));
          res.on('end', () => resolve({ status: res.statusCode, body }));
        },
      );
      r.on('error', reject);
      r.end();
    });
  try {
    const a1 = await call({ 'cf-connecting-ip': '203.0.113.10' });
    assert.equal(a1.status, 200);
    assert.equal(JSON.parse(a1.body).ip, '203.0.113.10');
    const b1 = await call({ 'cf-connecting-ip': '198.51.100.7' });
    assert.equal(b1.status, 200, 'a second caller has a bucket of its own');
    assert.equal(JSON.parse(b1.body).ip, '198.51.100.7');
    const a2 = await call({ 'cf-connecting-ip': '203.0.113.10', 'x-forwarded-for': '192.0.2.99', 'x-real-ip': '192.0.2.99' });
    assert.equal(a2.status, 429);
  } finally {
    front.close();
    customer.close();
    await edge.close();
  }
});

test("a sign-up with any address but the viewer's TEST address or own Access email is refused at the front, naming the address and the mailbox", async () => {
  const http = await import('node:http');
  const { frontApp, MAILBOX_URL } = await import('./beta-front.mjs');
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const seen = [];
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ url: req.url, body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"result":{"data":{"accepted":true}}}');
    });
  });
  const upPort = await listen(upstream);
  const front = frontApp({ upstream: upPort, dir: ownBetaDir(), statusFile: '/nonexistent/status.json' });
  const frontPort = await listen(front);
  const token = viewerToken('alice@gmail.com');
  const signUp = (input, headers = {}) =>
    new Promise((resolve, reject) => {
      const body = JSON.stringify(input);
      const r = http.request(
        {
          host: '127.0.0.1',
          port: frontPort,
          method: 'POST',
          path: '/api/identity/trpc/auth.signUpFinish',
          headers: {
            host: 'beta.intafaced.com',
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
            ...headers,
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      r.on('error', reject);
      r.end(body);
    });
  const alice = { cookie: `CF_Authorization=${jwt({ email: 'alice@gmail.com' })}` };
  const form = { channel: 'email', handle: 'alice1', password: 'x', country: 'DE', dateOfBirth: '1990-01-01', accountType: 'individual' };
  try {
    for (const email of [
      'alice@work.example',
      `${viewerToken('bob@x.io')}.1@local-test.invalid`,
      `${token}.1@example.com`,
      `${token}x@local-test.invalid`,
    ]) {
      const answer = await signUp({ ...form, email }, alice);
      assert.equal(answer.status, 400, email);
      const error = JSON.parse(answer.text).error;
      assert.equal(error.data.code, 'beta.signup_address_not_yours', email);
      assert.ok(error.message.includes(`${token}.1@local-test.invalid`), `names the address to use: ${error.message}`);
      assert.ok(error.message.includes(MAILBOX_URL), `names the mailbox: ${error.message}`);
    }
    assert.equal(seen.length, 0, 'a refused sign-up never reaches the stack');
    for (const email of [
      `${token}.1@local-test.invalid`,
      `${token}@local-test.invalid`,
      `${token.toUpperCase()}.Two@Local-Test.Invalid`,
      'alice@gmail.com',
      ' Alice@Gmail.com',
    ]) {
      const answer = await signUp({ ...form, email }, alice);
      assert.equal(answer.status, 200, email);
      assert.equal(JSON.parse(seen.at(-1).body).email, email, 'the body reaches the stack unchanged');
    }
    assert.equal((await signUp({ ...form, email: 'alice@gmail.com' })).status, 200);
    assert.equal(seen.length, 6);
    const bobOwn = await signUp({ ...form, email: 'bob@x.io' }, alice);
    assert.equal(JSON.parse(bobOwn.text).error.data.code, 'beta.signup_address_not_yours', "another viewer's Access email stays refused");
    const bobAsAlice = await signUp({ ...form, email: 'alice@gmail.com' }, { cookie: `CF_Authorization=${jwt({ email: 'bob@x.io' })}` });
    assert.equal(bobAsAlice.status, 400, "nobody signs up as another viewer's Access email");
    assert.equal(seen.length, 6);
  } finally {
    front.close();
    upstream.close();
  }
});

test("the front names when the viewer's account changed, and an open tab reloads once when it moves", async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const http = await import('node:http');
  const vm = await import('node:vm');
  const { frontApp, WATCH_SCRIPT } = await import('./beta-front.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-changed-'));
  const changedFile = path.join(dir, 'changed.json');
  const alice = viewerToken('alice@gmail.com');
  fs.writeFileSync(changedFile, JSON.stringify({ tokens: { [alice]: '2026-11-28T01:00:00.000Z' } }));
  const front = frontApp({ upstream: 1, dir, statusFile: path.join(dir, 'status.json'), changedFile, cacheMs: 0 });
  const port = await new Promise((resolve) => front.listen(0, '127.0.0.1', () => resolve(front.address().port)));
  const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const state = (headers = {}) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: '/__beta/state', headers: { host: 'beta.intafaced.com', ...headers } }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
        })
        .on('error', reject);
    });
  try {
    assert.deepEqual(await state({ cookie: `CF_Authorization=${jwt({ email: 'alice@gmail.com' })}` }), {
      hold: null,
      changed: '2026-11-28T01:00:00.000Z',
    });
    assert.deepEqual(await state({ cookie: `CF_Authorization=${jwt({ email: 'bob@x.io' })}` }), { hold: null, changed: null });
    assert.deepEqual(await state(), { hold: null, changed: null });
  } finally {
    front.close();
  }

  const run = (answers, edits = []) => {
    let reloads = 0;
    let tick = null;
    let i = 0;
    const sandbox = {
      document: { querySelectorAll: () => edits },
      addEventListener: (type, fn) => {
        if (type === 'input') for (const target of edits) fn({ target });
      },
      fetch: async () => ({ json: async () => answers[Math.min(i++, answers.length - 1)] }),
      setInterval: (fn, ms) => {
        if (ms === 15000) tick = fn;
        return ms;
      },
      clearInterval: () => (tick = null),
      location: { reload: () => reloads++ },
    };
    vm.runInNewContext(WATCH_SCRIPT, sandbox);
    return { tick: async () => tick?.(), reloads: () => reloads, settle: () => new Promise((r) => setImmediate(r)) };
  };
  const asked = [];
  const on = {};
  let look = null;
  vm.runInNewContext(WATCH_SCRIPT, {
    document: { querySelectorAll: () => [] },
    addEventListener: (type, fn) => (on[type] ??= []).push(fn),
    fetch: async (url) => (asked.push(url), { json: async () => ({ hold: null, changed: null }) }),
    setInterval: (fn, ms) => (ms === 15000 && (look = fn), ms),
    clearInterval: () => {},
    location: { reload: () => {} },
  });
  await look();
  for (const type of ['pointerdown', 'keydown', 'wheel']) {
    for (const fn of on[type]) fn({ target: {} });
    await look();
    await look();
  }
  const idle = '/__beta/state';
  const touched = `${idle}?used=1`;
  assert.deepEqual(
    asked,
    [idle, idle, touched, idle, touched, idle, touched, idle],
    'a tap, key or scroll is told once, with the next look',
  );
  const quiet = run([{ hold: null, changed: null }]);
  for (let n = 0; n < 3; n++) await quiet.tick();
  await quiet.settle();
  assert.equal(quiet.reloads(), 0, 'nothing changed: no reload');
  const approved = run([
    { hold: null, changed: null },
    { hold: null, changed: null },
    { hold: null, changed: '2026-11-28T01:00:00.000Z' },
  ]);
  await approved.settle();
  await approved.tick();
  await approved.settle();
  assert.equal(approved.reloads(), 0);
  await approved.tick();
  await approved.settle();
  assert.equal(approved.reloads(), 1, 'approved or funded: one reload');
  await approved.tick();
  await approved.settle();
  assert.equal(approved.reloads(), 1, 'and only one');
  const fields = [{ value: 'unsaved note' }];
  const editing = run(
    [
      { hold: null, changed: null },
      { hold: null, changed: 'funded' },
    ],
    fields,
  );
  await editing.settle();
  await editing.tick();
  assert.equal(editing.reloads(), 0, 'a routine funding update must not destroy a draft');
  fields.length = 0;
  await editing.tick();
  assert.equal(editing.reloads(), 1, 'leaving the editor lets the pending update through');
  const held = run(
    [
      { hold: null, changed: null },
      { hold: 'updating', changed: null },
    ],
    [{ value: 'draft' }],
  );
  await held.settle();
  await held.tick();
  assert.equal(held.reloads(), 1, 'a mandatory hold takes precedence over edits');
  const loadedAfter = run([{ hold: null, changed: '2026-11-28T01:00:00.000Z' }]);
  await loadedAfter.settle();
  await loadedAfter.tick();
  await loadedAfter.settle();
  assert.equal(loadedAfter.reloads(), 0, 'a page loaded after the change is already current');
  const updating = run([
    { hold: null, changed: null },
    { hold: 'updating', changed: null },
  ]);
  await updating.settle();
  await updating.tick();
  await updating.settle();
  assert.equal(updating.reloads(), 1, 'the beta updating still reloads onto its page');
});

const ADDRESS_FIELD = /(^|[a-z])(email|Email)$|^identifier$/;
const NOT_OWN = new Set(['scope', 'service']);

async function routerAddressCalls() {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = path.join(import.meta.dirname, '..', '..');
  const calls = new Map();
  const add = (p, caller, fields) => {
    if (NOT_OWN.has(caller) || fields.length === 0) return;
    calls.set(p, new Set([...(calls.get(p) ?? []), ...fields]));
  };
  const keys = (o) => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => [k, ...keys(v)]) : []);
  const schemaFields = (o) =>
    o && typeof o === 'object'
      ? Object.entries(o).flatMap(([k, v]) => [...(k === 'properties' ? Object.keys(v) : []), ...schemaFields(v)])
      : [];
  const { records, procedureJsonSchema } = await contractRecords();
  for (const r of records)
    if (r.service === 'svc-identity' && r.transport === 'trpc')
      add(
        r.path,
        r.access.caller,
        [...new Set(schemaFields(procedureJsonSchema(r).input))].filter((k) => ADDRESS_FIELD.test(k)),
      );
  const dir = path.join(root, 'services/svc-identity/src');
  const golden = JSON.parse(fs.readFileSync(path.join(dir, 'wire-replay.golden.json'), 'utf8'));
  const callerOf = new Map(golden.callers.map((c) => [c.path, c.caller]));
  for (const shard of golden.shards ?? fs.readdirSync(path.join(dir, 'wire-replay.golden'))) {
    const { inputs } = JSON.parse(
      fs.readFileSync(path.join(dir, 'wire-replay.golden', shard.endsWith('.json') ? shard : `${shard}.json`), 'utf8'),
    );
    for (const [p, samples] of Object.entries(inputs)) {
      if (!callerOf.has(p)) continue;
      const fields = Object.values(samples).flatMap((s) => keys(JSON.parse(s)));
      add(
        p,
        callerOf.get(p),
        [...new Set(fields)].filter((k) => ADDRESS_FIELD.test(k)),
      );
    }
  }
  return calls;
}

test("the front checks every address-taking identity call svc-identity's router has, and every field it names", async () => {
  const { ADDRESS_CALLS, ADDRESS_FIELDS } = await import('./beta-front.mjs');
  const calls = await routerAddressCalls();
  for (const must of ['auth.signUpFinish', 'auth.loginCodeRequest', 'auth.login', 'auth.requestPasswordReset', 'account.email.begin'])
    assert.ok(calls.has(must), `the router list reads ${must}`);
  const missing = [...calls.keys()].filter((p) => !Object.hasOwn(ADDRESS_CALLS, p));
  assert.deepEqual(missing, [], 'beta-front.mjs ADDRESS_CALLS is missing these address-taking calls');
  const fields = [...new Set([...calls.values()].flatMap((f) => [...f]))].filter((f) => !ADDRESS_FIELDS.includes(f));
  assert.deepEqual(fields, [], 'beta-front.mjs ADDRESS_FIELDS is missing these address fields');
});

test("every address-taking identity call is refused at the front for any address but the viewer's TEST address or own Access email", async () => {
  const http = await import('node:http');
  const { frontApp, MAILBOX_URL, REFUSED_CALLS } = await import('./beta-front.mjs');
  const calls = await routerAddressCalls();
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const seen = [];
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ url: req.url, body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"result":{"data":{"accepted":true}}}');
    });
  });
  const upPort = await listen(upstream);
  const front = frontApp({ upstream: upPort, dir: ownBetaDir(), statusFile: '/nonexistent/status.json' });
  const frontPort = await listen(front);
  const token = viewerToken('alice@gmail.com');
  const alice = { cookie: `CF_Authorization=${jwt({ email: 'alice@gmail.com' })}` };
  const post = (procedure, body, headers = alice) =>
    new Promise((resolve, reject) => {
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      const r = http.request(
        {
          host: '127.0.0.1',
          port: frontPort,
          method: 'POST',
          path: `/api/identity/trpc/${procedure}`,
          headers: {
            host: 'beta.intafaced.com',
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(text),
            ...headers,
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      r.on('error', reject);
      r.end(text);
    });
  const refused = (answer, what) => {
    assert.equal(answer.status, 400, what);
    const error = JSON.parse(answer.text).error;
    assert.match(error.data.code, /^beta\.(signup_)?address_not_yours$/, what);
    assert.ok(error.message.includes(`${token}.1@local-test.invalid`), `${what} names the address to use: ${error.message}`);
    assert.ok(error.message.includes(MAILBOX_URL), `${what} names the mailbox: ${error.message}`);
    return error;
  };
  const notYours = [
    'alice@work.example',
    `${viewerToken('bob@x.io')}.1@local-test.invalid`,
    `${token}.1@example.com`,
    `${token}x@local-test.invalid`,
  ];
  try {
    for (const [procedure, fields] of [...calls].filter(([procedure]) => !REFUSED_CALLS.includes(procedure)))
      for (const field of fields) {
        const before = seen.length;
        for (const email of notYours) refused(await post(procedure, { [field]: email }), `${procedure} ${field} ${email}`);
        assert.equal(seen.length, before, `a refused ${procedure} never reaches the stack`);
        for (const email of [`${token}.1@local-test.invalid`, `${token.toUpperCase()}.Two@Local-Test.Invalid`, 'Alice@gmail.com']) {
          const answer = await post(procedure, { [field]: email });
          assert.equal(answer.status, 200, `${procedure} ${field} ${email}`);
          assert.equal(JSON.parse(seen.at(-1).body)[field], email, 'the body reaches the stack unchanged');
        }
      }
    const passed = seen.length;

    const code = refused(await post('auth.loginCodeRequest', { identifier: 'alice@work.example' }), 'code sign-in');
    assert.ok(code.message.includes('the email you signed in to the beta with'), code.message);
    const signUp = refused(await post('auth.signUpFinish', { channel: 'email', email: 'alice@work.example' }), 'sign-up');
    assert.equal(signUp.data.code, 'beta.signup_address_not_yours');
    assert.ok(signUp.message.startsWith('On the beta, sign up with the email you signed in to the beta with'), signUp.message);
    refused(await post('auth.signUpFinish', { channel: 'email' }), 'a sign-up by email with no address');

    refused(await post('auth.signUpFinish,auth.loginCodeRequest?batch=1', { 1: { identifier: 'alice@work.example' } }), 'a batch');
    refused(await post('auth.loginCode%52equest', { identifier: 'alice@work.example' }), 'an escaped name');
    refused(
      await post('auth.signUpFinish%2Cauth.login?batch=1', {
        0: { email: `${token}.1@local-test.invalid` },
        1: { identifier: 'alice@work.example' },
      }),
      'an escaped batch',
    );
    refused(await post('account.email.begin', { change: { newEmail: 'alice@work.example' } }), 'a nested field');
    refused(await post('auth.login', `﻿${JSON.stringify({ identifier: 'alice@work.example' })}`), 'a body with a byte-order mark');
    refused(await post('auth.login', `${JSON.stringify({ identifier: 'alice@work.example' })}x`), 'a body the front cannot read');
    assert.equal(seen.length, passed, 'none of them reaches the stack');

    assert.equal((await post('auth.loginCodeRequest', { identifier: 'alice1' })).status, 200);
    assert.equal((await post('auth.loginCodeRequest', { identifier: 'alice@gmail.com' }, {})).status, 200);
    assert.equal((await post('users.searchPayees', { email: 'bob@x.io' })).status, 200);
    assert.equal(seen.length, passed + 3);
  } finally {
    front.close();
    upstream.close();
  }
});

test('#12399: failed identity calls, signed out included, and app crashes are logged by viewer at the front; only a touched page marks the viewer seen', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const http = await import('node:http');
  const vm = await import('node:vm');
  const { frontApp, WATCH_SCRIPT, BEACON_PATH, FRONT_EVENT } = await import('./beta-front.mjs');
  const { readFrontEvents } = await import('./beta-testers.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-events-'));
  const eventsFile = path.join(dir, 'front-events.log');
  const seenFile = path.join(dir, 'seen.json');
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const token = viewerToken('alice@gmail.com');
  const upstream = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url.startsWith('/api/identity/trpc/auth.signUpFinish')) {
        res.writeHead(500, { 'content-type': 'application/json' });
        return void res.end(
          '{"error":{"message":"boom","code":-32603,"data":{"code":"INTERNAL_SERVER_ERROR","appCode":"identity.signup_failed"}}}',
        );
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  const upPort = await listen(upstream);
  const front = frontApp({ upstream: upPort, dir, statusFile: '/nonexistent/status.json', eventsFile, seenFile });
  const port = await listen(front);
  const send = (method, p, body, cookie = `CF_Authorization=${jwt({ email: 'alice@gmail.com' })}`) =>
    new Promise((resolve, reject) => {
      const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
      const r = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: p,
          headers: {
            host: 'beta.intafaced.com',
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(text),
            ...(cookie ? { cookie } : {}),
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        },
      );
      r.on('error', reject);
      r.end(text);
    });
  try {
    assert.equal(
      await send('POST', '/api/identity/trpc/auth.signUpFinish?x=alice%40gmail.com', { email: `${token}.1@local-test.invalid` }),
      500,
    );
    assert.equal(await send('POST', '/api/identity/trpc/auth.signUpFinish', { email: 'alice@work.example' }), 400);
    assert.equal(await send('POST', '/api/identity/trpc/auth.me', {}), 200);
    assert.equal(
      await send('POST', BEACON_PATH, {
        kind: 'error',
        message: 'TypeError: x is undefined at alice@gmail.com',
        where: '/signup?email=a@b.c',
      }),
      204,
    );
    assert.equal(
      await send('POST', BEACON_PATH, {
        kind: 'rejection',
        message: 'ResizeObserverLoopError: bad code 482913 for session eyJhbGciOiJIUzI1NiJ9abc_-',
        where: '/',
      }),
      204,
    );
    assert.equal(await send('POST', BEACON_PATH, 'not json'), 400);
    assert.equal(await send('POST', BEACON_PATH, { kind: 'error', message: 'no viewer' }, null), 403, 'no Access token, no beacon');

    const events = readFrontEvents(eventsFile);
    assert.deepEqual(
      events.map(({ time: _t, ...e }) => e),
      [
        { msg: FRONT_EVENT.identity, viewer: token, call: 'auth.signUpFinish', status: 500, code: 'identity.signup_failed' },
        { msg: FRONT_EVENT.identity, viewer: token, call: 'auth.signUpFinish', status: 400, code: 'beta.signup_address_not_yours' },
        { msg: FRONT_EVENT.client, viewer: token, kind: 'error', message: 'TypeError: x is undefined at <address>', where: '/signup' },
        {
          msg: FRONT_EVENT.client,
          viewer: token,
          kind: 'rejection',
          message: 'ResizeObserverLoopError: bad code <code> for session <secret>',
          where: '/',
        },
      ],
    );
    assert.ok(events.every((e) => Number.isFinite(e.time)));
    assert.ok(!fs.readFileSync(eventsFile, 'utf8').includes('alice@gmail.com'), 'never an address in the log');
    assert.equal(fs.statSync(eventsFile).mode & 0o777, 0o600);
    await send('GET', '/__beta/state');
    assert.equal(fs.existsSync(seenFile), false, 'a tab nobody touches asks every 15 s, and marks nobody');
    await send('GET', '/__beta/state?used=1');
    assert.ok(
      Date.parse(JSON.parse(fs.readFileSync(seenFile, 'utf8')).tokens[token]) > Date.now() - 60_000,
      'a touch marks the viewer seen',
    );
  } finally {
    front.close();
    upstream.close();
  }

  const beacons = [];
  const listeners = {};
  const sandbox = {
    fetch: async () => ({ json: async () => ({ hold: null, changed: null }) }),
    setInterval: () => 1,
    clearInterval: () => {},
    location: { reload: () => {}, origin: 'https://beta.intafaced.com', pathname: '/trade' },
    navigator: { sendBeacon: (url, body) => beacons.push({ url, body: JSON.parse(body) }) },
    addEventListener: (type, fn) => (listeners[type] = fn),
  };
  sandbox.window = sandbox;
  vm.runInNewContext(WATCH_SCRIPT, sandbox);
  listeners.error({ message: 'Uncaught TypeError: boom', filename: 'https://beta.intafaced.com/assets/index.js', lineno: 3, colno: 9 });
  listeners.error({ message: 'extension noise', filename: 'chrome-extension://abc/x.js' });
  listeners.unhandledrejection({ reason: new Error('fetch failed') });
  assert.deepEqual(
    beacons.map((b) => [b.url, b.body.kind, b.body.message, b.body.where]),
    [
      [BEACON_PATH, 'error', 'Uncaught TypeError: boom (index.js:3:9)', '/trade'],
      [BEACON_PATH, 'rejection', 'Error: fetch failed', '/trade'],
    ],
  );
  fs.rmSync(dir, { recursive: true });
});

async function frontHarness(options = {}) {
  const http = await import('node:http');
  const { frontApp } = await import('./beta-front.mjs');
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const seen = [];
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ url: req.url, body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"result":{"data":{"accepted":true}}}');
    });
  });
  const front = frontApp({ upstream: await listen(upstream), dir: ownBetaDir(), statusFile: '/nonexistent/status.json', ...options });
  const port = await listen(front);
  const ask = (at, { method = 'POST', body, headers = {} } = {}) =>
    new Promise((resolve, reject) => {
      const text = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
      const r = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: at,
          headers: {
            host: 'beta.intafaced.com',
            ...(text === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) }),
            ...headers,
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      r.on('error', reject);
      r.end(text);
    });
  return { seen, ask, close: () => (front.close(), upstream.close()) };
}
const accessCookie = (email) => ({ cookie: `CF_Authorization=h.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.s` });

test('the code-less auth.register door is refused at the front, by every route, whoever asks (#12398)', async () => {
  const h = await frontHarness();
  const token = viewerToken('alice@gmail.com');
  const body = { handle: 'alice9', email: `${token}.9@local-test.invalid`, password: 'x', country: 'DE', dateOfBirth: '1990-01-01' };
  try {
    for (const at of [
      '/api/identity/trpc/auth.register',
      '/api/identity/trpc/auth.regist%65r',
      '/api/identity/trpc/auth.signUpFinish,auth.register?batch=1',
      '/api/identity/trpc/auth.signUpFinish%2Cauth.register?batch=1',
      '/api/identity%2Ftrpc/auth.register',
      '/api/identity/trpc%2Fauth.register',
      '/api%2Fidentity%2Ftrpc%2Fauth.register',
    ])
      for (const headers of [accessCookie('alice@gmail.com'), {}]) {
        const answer = await h.ask(at, { body, headers });
        assert.equal(answer.status, 400, at);
        assert.equal(JSON.parse(answer.text).error.data.code, 'beta.register_refused', at);
      }
    assert.equal(h.seen.length, 0, 'no code-less sign-up reaches the stack');
    assert.equal(
      (
        await h.ask('/api/identity/trpc/auth.signUpFinish', {
          body: { channel: 'email', ...body },
          headers: accessCookie('alice@gmail.com'),
        })
      ).status,
      200,
    );
  } finally {
    h.close();
  }
});

test('the front refuses a request whose raw path is not its normal form, so a dot segment cannot skip the address check (#12398)', async () => {
  const h = await frontHarness();
  const alice = accessCookie('alice@gmail.com');
  const body = { channel: 'email', email: 'alice@work.example' };
  try {
    for (const at of [
      '/api/trade/../identity/trpc/auth.signUpFinish',
      '/api/trade/%2e%2e/identity/trpc/auth.signUpFinish',
      '/api/trade/%2E%2E/identity/trpc/auth.signUpFinish',
      '/api/trade/.%2e/identity/trpc/auth.signUpFinish',
      '/api/identity/./trpc/auth.signUpFinish',
      '/api/identity/%2e/trpc/auth.signUpFinish',
      '/api/x/../identity/trpc/auth.register',
      '/api\\identity/trpc/auth.signUpFinish',
      '/api/trade/..\\identity/trpc/auth.signUpFinish',
    ]) {
      const answer = await h.ask(at, { body, headers: alice });
      assert.equal(answer.status, 400, at);
      assert.match(answer.text, /path/, at);
    }
    assert.equal((await h.ask('/a/../index.html', { method: 'GET', headers: { accept: 'text/html' } })).status, 400, 'a page too');
    for (const at of ['/api/identity%2Ftrpc/auth.signUpFinish', '/api/identity/trpc%2Fauth.signUpFinish']) {
      const answer = await h.ask(at, { body, headers: alice });
      assert.equal(answer.status, 400, at);
      assert.equal(JSON.parse(answer.text).error.data.code, 'beta.signup_address_not_yours', at);
    }
    assert.equal(h.seen.length, 0, 'none reaches the stack');
    for (const at of [
      '/api/trade/trpc/orders.list?input=%7B%22a%22%3A%22..%2F..%22%7D',
      '/api/v1/orders/BTC%2FUSDT',
      '/',
      '/assets/app.1.js',
    ])
      assert.equal((await h.ask(at, { method: 'GET' })).status, 200, at);
  } finally {
    h.close();
  }
});

test('a revoked tester gets nothing from the front: no app, no call; everyone else is served (#12398)', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { revokeInvited } = await import('./beta-invited.mjs');
  const invitedFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-revoked-')), 'invited.json');
  revokeInvited(invitedFile, viewerToken('alice@gmail.com'));
  const h = await frontHarness({ invitedFile, cacheMs: 0 });
  try {
    for (const at of ['/', '/api/identity/trpc/auth.login', '/api/trade/trpc/orders.list'])
      assert.equal((await h.ask(at, { method: 'GET', headers: accessCookie('alice@gmail.com') })).status, 403, at);
    assert.equal(h.seen.length, 0);
    assert.equal((await h.ask('/', { method: 'GET', headers: accessCookie('bob@x.io') })).status, 200);
  } finally {
    h.close();
  }
});

test("the closing question: a tester's answer is kept by the front, read back, replaced by a new one, and counted", async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const http = await import('node:http');
  const { frontApp, ANSWER_PATH } = await import('./beta-front.mjs');
  const { moveCount, testerView, viewText } = await import('./beta-testers.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-answers-'));
  const answersFile = path.join(dir, 'answers.json');
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const as = (claims) => `CF_Authorization=${jwt(claims)}`;
  const alice = as({ email: 'alice@gmail.com' });
  const upstream = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => (res.writeHead(404), res.end()));
  });
  const front = frontApp({
    upstream: await listen(upstream),
    dir,
    statusFile: '/nonexistent/status.json',
    eventsFile: path.join(dir, 'front-events.log'),
    seenFile: path.join(dir, 'seen.json'),
    answersFile,
  });
  const port = await listen(front);
  const send = (method, body, cookie = alice) =>
    new Promise((resolve, reject) => {
      const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
      const r = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: ANSWER_PATH,
          headers: {
            host: 'beta.intafaced.com',
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(text),
            ...(cookie ? { cookie } : {}),
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const t = Buffer.concat(chunks).toString('utf8');
            let json = null;
            try {
              json = JSON.parse(t);
            } catch {}
            resolve({ status: res.statusCode, json });
          });
        },
      );
      r.on('error', reject);
      r.end(text);
    });
  try {
    assert.deepEqual((await send('GET')).json, { answer: null }, 'nothing kept before an answer');
    assert.equal((await send('POST', { answer: 'maybe' })).status, 400, 'only yes, not-yet or no');
    assert.equal((await send('POST', 'not json')).status, 400);
    assert.equal((await send('POST', { answer: 'yes' }, null)).status, 403, 'no Access token, no answer');
    assert.equal((await send('POST', { answer: 'not-yet', why: '  Fees first.\n Then  yes. ' })).status, 200);
    let back = (await send('GET')).json;
    assert.equal(back.answer, 'not-yet');
    assert.equal(back.why, 'Fees first. Then yes.');
    assert.equal((await send('POST', { answer: 'yes', why: 'x'.repeat(5000) })).status, 413, 'a body past the cap is refused');
    assert.equal((await send('POST', { answer: 'yes', why: 'The fills.' })).status, 200);
    back = (await send('GET')).json;
    assert.deepEqual([back.answer, back.why], ['yes', 'The fills.'], 'a new answer replaces the first');
    assert.ok(Date.parse(back.at) > Date.now() - 60_000);
    assert.equal((await send('POST', { answer: 'no' }, as({ email: 'bob@gmail.com' }))).status, 200);
    assert.equal((await send('POST', { answer: 'yes' }, as({ common_name: 'walk.access' }))).status, 200, "the agents' walk answers too");
    assert.equal(fs.statSync(answersFile).mode & 0o777, 0o600);
    assert.ok(!fs.readFileSync(answersFile, 'utf8').includes('@'), 'kept by viewer token, never an address');

    const answers = JSON.parse(fs.readFileSync(answersFile, 'utf8'));
    const move = moveCount(answers);
    assert.deepEqual(move, { yes: 1, 'not-yet': 0, no: 1, answered: 2 });
    const token = viewerToken('alice@gmail.com');
    const user = { id: 'aaaaaaaa-0000-4000-8000-000000000001', email: `${token}.1@local-test.invalid`, createdAt: '2026-12-02T09:00:00Z' };
    const rows = testerView({
      users: [user],
      tokens: new Set([token]),
      granted: {},
      testnet: [],
      calls: new Map(),
      now: Date.now(),
      answers,
    });
    assert.deepEqual([rows[0].moveAnswer.answer, rows[0].moveAnswer.why], ['yes', 'The fills.']);
    const text = viewText(rows, { callLines: 1, logFile: 'edge.log', move });
    assert.match(text, /Would you move your trading here\? 2 answered: 1 yes, 0 not yet, 1 no/);
    assert.match(text, /would move {3}yes .*: "The fills\."/);
  } finally {
    front.close();
    upstream.close();
    fs.rmSync(dir, { recursive: true });
  }
});

test('under the test runner a front refuses the live beta folder and names the fix; its own folder is served (#13727)', async () => {
  const { frontApp } = await import('./beta-front.mjs');
  assert.throws(() => frontApp(), /live beta's statusFile, changedFile, invitedFile, eventsFile, seenFile, answersFile .*pass dir: /);
  assert.throws(
    () => frontApp({ dir: ownBetaDir(), seenFile: join(homedir(), '.intafaced', 'beta', 'seen.json') }),
    /live beta's seenFile /,
  );
  const front = frontApp({ dir: ownBetaDir() });
  assert.equal(typeof front.listen, 'function');
});

test("the tour: turned on and off by its cookie; the page gets tour.js only with it; its code is the viewer's own newest, never another's", async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const http = await import('node:http');
  const { frontApp, tourScript, SITE_ORIGIN, TOUR_COOKIE } = await import('./beta-front.mjs');
  const { betaPaths, serveMailbox } = await import('./beta-host.mjs');
  const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const listening = (server) =>
    new Promise((r) => (server.listening ? r(server.address().port) : server.on('listening', () => r(server.address().port))));
  const paths = betaPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-tour-')));
  fs.mkdirSync(paths.state, { recursive: true });
  const alice = viewerToken('alice@gmail.com');
  const bob = viewerToken('bob@x.io');
  const soon = '2099-01-01T00:00:00.000Z';
  const gone = '2020-01-01T00:00:00.000Z';
  const line = (purpose, email, code, expires = soon) => `LOCAL-TEST purpose=${purpose} email=${email} expires=${expires} code=${code}`;
  fs.writeFileSync(
    path.join(paths.state, 'email-outbox.log'),
    `${[
      line('signup-code', `${alice}.tour1@local-test.invalid`, '111111'),
      line('new-device-code', `${alice}.tour1@local-test.invalid`, '444444', gone),
      line('signup-code', `${alice}.tour2@local-test.invalid`, '222222'),
      line('signup-code', `${bob}.tour1@local-test.invalid`, '333333'),
      line('new-device-code', `${bob}.tour1@local-test.invalid`, '555555'),
      `LOCAL-TEST purpose=password-reset email=${alice}.tour2@local-test.invalid expires=${soon} link=completePasswordReset?code=666666`,
    ].join('\n')}\n`,
  );
  const mailbox = serveMailbox(paths, 0, { walletProvider: 'turnkey' });
  const page = '<!doctype html><html><head><title>app</title></head><body></body></html>';
  const seen = [];
  const stack = http.createServer((req, res) => {
    seen.push({ url: req.url, cookie: req.headers.cookie });
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page);
  });
  stack.listen(0, '127.0.0.1');
  const front = frontApp({
    upstream: await listening(stack),
    mailUpstream: await listening(mailbox),
    dir: ownBetaDir(),
    statusFile: '/nonexistent/status.json',
  }).listen(0, '127.0.0.1');
  const port = await listening(front);
  const ask = (at, headers = {}) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: at, headers: { host: 'beta.intafaced.com', ...headers } }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
        })
        .on('error', reject);
    });
  const aliceAccess = `CF_Authorization=${jwt({ email: 'alice@gmail.com' })}`;
  const on = `${TOUR_COOKIE}=1`;
  const html = { accept: 'text/html' };
  try {
    const turnOn = await ask('/__tour/on', { cookie: aliceAccess });
    assert.equal(turnOn.status, 302);
    assert.equal(turnOn.headers.location, `${SITE_ORIGIN}/`, 'a new tester starts at the site');
    assert.match(turnOn.headers['set-cookie'][0], /^intafaced_tour=1; Path=\/; Max-Age=604800; SameSite=Lax; Secure$/);
    assert.equal((await ask('/__tour/on?next=%2Ftrade%3Fpair%3DBTC')).headers.location, `${PUBLIC_ORIGIN}/trade?pair=BTC`);
    for (const odd of ['//evil.example/x', 'https://evil.example/', '/a/../b', '/\\evil.example'])
      assert.equal((await ask(`/__tour/on?next=${encodeURIComponent(odd)}`)).headers.location, `${SITE_ORIGIN}/`, odd);
    const turnOff = await ask('/__tour/off', { cookie: `${aliceAccess}; ${on}` });
    assert.equal(turnOff.status, 302);
    assert.match(turnOff.headers['set-cookie'][0], /^intafaced_tour=; Path=\/; Max-Age=0;/);
    assert.equal(seen.length, 0, 'the stack never sees the switch');

    const plain = await ask('/', { ...html, cookie: aliceAccess });
    assert.equal(plain.text, page.replace('</head>', '<script src="/__beta/watch.js" defer></script></head>'));
    const toured = await ask('/', { ...html, cookie: `${aliceAccess}; ${on}; ifc_rt=r` });
    assert.equal(
      toured.text,
      page.replace('</head>', '<script src="/__beta/watch.js" defer></script><script src="/__tour/tour.js" defer></script></head>'),
    );
    assert.equal(seen.at(-1).cookie, 'ifc_rt=r', 'neither the Access token nor the tour cookie reaches the stack');
    assert.ok(!(await ask('/', { ...html, cookie: on })).text.includes('tour.js'), 'no viewer, no tour');

    const script = await ask('/__tour/tour.js', { cookie: `${aliceAccess}; ${on}` });
    assert.equal(script.status, 200);
    assert.match(script.headers['content-type'], /^text\/javascript/);
    assert.equal(script.text, tourScript(alice));
    assert.ok(script.text.includes(JSON.stringify(alice)) && !script.text.includes(bob));
    const before = seen.length;
    await ask('/__tour/tour.js', { cookie: aliceAccess });
    await ask('/__tour/code?purpose=signup-code', { cookie: aliceAccess });
    assert.deepEqual(
      seen.slice(before).map((r) => r.url),
      ['/__tour/tour.js', '/__tour/code?purpose=signup-code'],
      'without the cookie both pass to the stack as today',
    );

    const code = async (purpose, headers = {}) => {
      const r = await ask(`/__tour/code?purpose=${purpose}`, { cookie: `${aliceAccess}; ${on}`, ...headers });
      return { status: r.status, body: JSON.parse(r.text) };
    };
    assert.deepEqual(await code('signup-code,login-code'), {
      status: 200,
      body: { purpose: 'signup-code', email: `${alice}.tour2@local-test.invalid`, code: '222222', expires: soon },
    });
    assert.deepEqual(await code('new-device-code'), { status: 404, body: { code: null } }, "her expired code is not answered; bob's never");
    assert.deepEqual(await code('password-reset'), { status: 404, body: { code: null } }, 'only the codes a tour types');
    assert.equal(
      (await code('new-device-code', { [VIEWER_HEADER]: bob })).status,
      404,
      'a viewer header the caller sends is replaced by the Access viewer',
    );
    const bobs = await code('new-device-code', { cookie: `CF_Authorization=${jwt({ email: 'bob@x.io' })}; ${on}` });
    assert.equal(bobs.body.code, '555555', 'bob reads his own');
    const noAccess = await ask('/__tour/code?purpose=signup-code', { cookie: on });
    assert.equal(noAccess.status, 403, 'no Access token, no code');
    assert.ok(!noAccess.text.includes('11111') && !noAccess.text.includes('22222'));
  } finally {
    for (const s of [front, mailbox, stack]) s.close();
  }
});

test('the tour: each fresh browser and each Start over takes an address no earlier tour of that viewer used', async () => {
  const vm = await import('node:vm');
  const { tourScript } = await import('./beta-front.mjs');
  const alice = viewerToken('alice@gmail.com');
  const browser = (stored = {}, world = {}) => {
    const items = new Map(Object.entries(stored));
    const nodes = {};
    const node = (id) => (nodes[id] ??= { textContent: '', onclick: null });
    const root = { innerHTML: '', getElementById: node };
    const page = {
      localStorage: { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, String(v)) },
      document: {
        body: { appendChild() {} },
        createElement: () => ({ attachShadow: () => root }),
        querySelectorAll: () => [],
      },
      crypto: globalThis.crypto,
      setInterval() {},
      fetch: () => ({ catch: () => ({ finally: () => {} }) }),
      location: { href: '' },
      addEventListener() {},
      Event: class {},
      ...world,
    };
    const run = () => vm.runInNewContext(tourScript(alice), page);
    run();
    return {
      address: () => node('a').textContent,
      password: () => node('p').textContent,
      again: () => node('again').onclick(),
      run,
      items,
    };
  };
  const pattern = new RegExp(`^${alice}\\.tour[a-z0-9]+@local-test\\.invalid$`);
  const firsts = Array.from({ length: 50 }, () => browser().address());
  for (const a of firsts) assert.match(a, pattern);
  assert.equal(new Set(firsts).size, firsts.length, 'two fresh browsers never start at the same address');
  assert.ok(!firsts.includes(`${alice}.tour1@local-test.invalid`), 'never the first tour of the old counter');

  const one = browser();
  const first = one.address();
  one.run();
  assert.equal(one.address(), first, 'the same browser keeps its address across pages');
  const seen = new Set([first]);
  for (let i = 0; i < 20; i += 1) {
    one.again();
    one.run();
    assert.ok(!seen.has(one.address()), 'Start over takes an address no earlier tour used');
    seen.add(one.address());
  }
  assert.match(one.password(), /^Tour-[0-9a-f]{18}-Aa1$/, 'the chip still shows the password in use');

  const still = {
    Date: { now: () => 1_765_000_000_000 },
    crypto: { getRandomValues: (b) => b.fill(7) },
  };
  const fast = browser({}, still);
  const fastSeen = new Set([fast.address()]);
  for (let i = 0; i < 20; i += 1) {
    fast.again();
    fast.run();
    assert.match(fast.address(), pattern);
    assert.ok(!fastSeen.has(fast.address()), `Start over ${i + 1} in the same millisecond takes an address no earlier tour used`);
    fastSeen.add(fast.address());
  }

  const old = browser({ 'intafaced-tour': JSON.stringify({ n: 3, pw: 'Tour-0123456789abcdef01-Aa1', used: [] }) });
  assert.equal(old.address(), `${alice}.tour3@local-test.invalid`, 'a browser mid-tour by the old counter keeps its account');
});

test('the join front serves the invitation site at join.intafaced.com, with the app front rewrites, and refuses any other host', async () => {
  const http = await import('node:http');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { frontJoin, JOIN_PUBLIC_ORIGIN } = await import('./beta-front.mjs');
  const { revokeInvited } = await import('./beta-invited.mjs');
  const invitedFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-join-')), 'invited.json');
  revokeInvited(invitedFile, viewerToken('alice@gmail.com'));
  const seen = [];
  const site = http.createServer((req, res) => {
    seen.push(req.headers);
    if (req.url === '/away') res.writeHead(302, { location: 'http://localhost:6220/join' }).end();
    else res.writeHead(200, { 'content-type': 'text/html' }).end('<div id="app"></div>');
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const front = frontJoin({ upstream: site.address().port, invitedFile, cacheMs: 0 });
  await new Promise((r) => front.listen(0, '127.0.0.1', r));
  const ask = (path, headers) =>
    new Promise((resolve, reject) =>
      http
        .get({ host: '127.0.0.1', port: front.address().port, path, headers }, (res) => {
          let body = '';
          res.on('data', (c) => (body += c));
          res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location, body }));
        })
        .on('error', reject),
    );
  try {
    const host = new URL(JOIN_PUBLIC_ORIGIN).host;
    const page = await ask('/join', { host, origin: JOIN_PUBLIC_ORIGIN, 'cf-access-jwt-assertion': 'h.p.s', cookie: 'CF_Authorization=x' });
    assert.equal(page.status, 200);
    assert.match(page.body, /id="app"/);
    assert.equal(seen[0].host, 'localhost:6220');
    assert.equal(seen[0].origin, 'http://localhost:6220');
    assert.equal(seen[0]['cf-access-jwt-assertion'], undefined);
    assert.equal(seen[0].cookie, undefined);
    assert.equal((await ask('/away', { host })).location, `${JOIN_PUBLIC_ORIGIN}/join`);
    assert.equal((await ask('/join', { host: 'beta.intafaced.com' })).status, 403);
    assert.equal(seen.length, 2);
    assert.equal((await ask('/join', { host, ...accessCookie('alice@gmail.com') })).status, 403);
    assert.equal((await ask('/api/ops/trpc/x', { host, ...accessCookie('alice@gmail.com') })).status, 403);
    assert.equal((await ask('/a/../join', { host })).status, 400);
    assert.equal((await ask('/join', { host, ...accessCookie('bob@x.io') })).status, 200);
    assert.equal(seen.length, 3, 'only the one allowed request reached the site');
  } finally {
    front.close();
    site.close();
  }
});

// #14902: a listed tester signs up with the email Cloudflare Access verified, and handles no code but Access's own. The
// front lets that one address through, the watch script reads its mailed code from the front (which answers only for
// exactly that email), fills it and sends the form; that read records the viewer with their email, so the invited pass
// approves and funds that account and revoke ends it. Any other address answers nothing, as before.
// Catches: the front refusing a tester's own Access email again, the own-email code door answering another address's
// code, or the invite pass not counting that account; only this test drives the front, mailbox and watch script together.
test("#14902: a viewer's own Access email signs up with its code filled for them; no other address's code is ever answered", async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const http = await import('node:http');
  const vm = await import('node:vm');
  const { frontApp, OWN_CODE_PATH, OWN_EMAIL_HEADER, WATCH_SCRIPT } = await import('./beta-front.mjs');
  const { betaPaths, serveMailbox } = await import('./beta-host.mjs');
  const { invitedOwner, planPass, readInvited, revokeInvited, revokePlan } = await import('./beta-invited.mjs');
  const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const listening = (server) =>
    new Promise((r) => (server.listening ? r(server.address().port) : server.on('listening', () => r(server.address().port))));
  const paths = betaPaths(fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-own-email-')));
  fs.mkdirSync(paths.state, { recursive: true });
  const alice = viewerToken('alice@gmail.com');
  const bob = viewerToken('bob@x.io');
  const soon = '2099-01-01T00:00:00.000Z';
  const gone = '2020-01-01T00:00:00.000Z';
  const line = (purpose, email, code, expires = soon) => `LOCAL-TEST purpose=${purpose} email=${email} expires=${expires} code=${code}`;
  fs.writeFileSync(
    path.join(paths.state, 'email-outbox.log'),
    `${[
      line('login-code', 'alice@gmail.com', '999999', gone),
      line('signup-code', 'alice@gmail.com', '123456'),
      line('signup-code', `${alice}.1@local-test.invalid`, '222222'),
      line('signup-code', 'bob@x.io', '333333'),
    ].join('\n')}\n`,
  );
  const mailbox = serveMailbox(paths, 0, { walletProvider: 'turnkey' });
  const stack = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
  stack.listen(0, '127.0.0.1');
  const front = frontApp({
    upstream: await listening(stack),
    mailUpstream: await listening(mailbox),
    dir: ownBetaDir(),
    statusFile: '/nonexistent/status.json',
  }).listen(0, '127.0.0.1');
  const port = await listening(front);
  const ask = (at, headers = {}, to = port) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port: to, path: at, headers: { host: 'beta.intafaced.com', ...headers } }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
        })
        .on('error', reject);
    });
  const aliceAccess = { cookie: `CF_Authorization=${jwt({ email: 'alice@gmail.com' })}` };
  const bobAccess = { cookie: `CF_Authorization=${jwt({ email: 'bob@x.io' })}` };
  const code = async (address, headers = aliceAccess, purpose = 'signup-code,login-code') => {
    const r = await ask(`${OWN_CODE_PATH}?for=${encodeURIComponent(address)}&purpose=${purpose}`, headers);
    return { status: r.status, code: r.status === 200 || r.status === 404 ? JSON.parse(r.text).code : null };
  };
  try {
    assert.deepEqual(await code('bob@x.io'), { status: 404, code: null }, "another viewer's address answers nothing");
    assert.deepEqual(await code(`${alice}.1@local-test.invalid`), { status: 404, code: null }, 'a TEST address keeps its mailbox');
    assert.deepEqual(await code('alice@gmail.com', bobAccess), { status: 404, code: null }, "nobody reads another's own-email code");
    assert.equal((await code('alice@gmail.com', {})).status, 403, 'no Access token, no code');
    assert.equal(readInvited(paths.invited).size, 0);

    assert.deepEqual(await code('Alice@Gmail.com '), { status: 200, code: '123456' });
    assert.deepEqual(await code('alice@gmail.com', aliceAccess, 'new-device-code'), { status: 404, code: null });
    assert.deepEqual(await code('alice@gmail.com', { ...bobAccess, [OWN_EMAIL_HEADER]: 'alice@gmail.com' }), { status: 404, code: null });
    const spoofed = await ask(
      '/code?own=1&purpose=signup-code',
      { [VIEWER_HEADER]: bob, [OWN_EMAIL_HEADER]: 'alice@gmail.com' },
      await listening(mailbox),
    );
    assert.equal(spoofed.status, 404, "the mailbox never answers an email that is not the viewer's own");

    const page = (typedAddress) => {
      const listeners = {};
      const intervals = [];
      class Input {
        constructor(name) {
          this.name = name;
          this.v = '';
          this.disabled = false;
          this.form = {
            sent: 0,
            requestSubmit() {
              this.sent += 1;
            },
          };
        }
        get value() {
          return this.v;
        }
        set value(v) {
          this.v = v;
        }
        getClientRects() {
          return [{}];
        }
        dispatchEvent() {
          return true;
        }
      }
      const field = new Input('code');
      const asked = [];
      const store = new Map();
      const world = {
        document: { querySelectorAll: (sel) => (sel.includes('name="code"') ? [field] : []) },
        addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
        sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
        setInterval: (fn) => intervals.push(fn),
        clearInterval() {},
        setTimeout: (fn) => fn(),
        navigator: { sendBeacon() {} },
        location: { pathname: '/register', origin: 'https://beta.intafaced.com', reload() {} },
        Event: class {},
        fetch: (url) => {
          const answer = ask(url, aliceAccess).then((r) => ({ ok: r.status === 200, json: async () => JSON.parse(r.text) }));
          asked.push(answer);
          return answer;
        },
      };
      vm.runInNewContext(WATCH_SCRIPT, world);
      for (const fn of listeners.input ?? []) fn({ target: { name: 'identifier', value: typedAddress } });
      return {
        field,
        tick: async () => {
          for (const fn of intervals) fn();
          await Promise.all(asked);
          for (let i = 0; i < 10; i += 1) await Promise.resolve();
        },
      };
    };
    const own = page('alice@gmail.com');
    await own.tick();
    assert.equal(own.field.value, '123456', 'the code mailed to her Access email is filled for her');
    assert.equal(own.field.form.sent, 1, 'and the form is sent: she types no code');
    own.field.value = '';
    await own.tick();
    assert.equal(own.field.value, '', 'a code is filled once, never again');
    const other = page('alice@work.example');
    await other.tick();
    assert.equal(other.field.value, '', 'any other address gets nothing filled');
    assert.equal(other.field.form.sent, 0);

    const tokens = readInvited(paths.invited);
    assert.ok(tokens.has(alice));
    assert.equal(invitedOwner('ALICE@gmail.com', tokens), alice);
    assert.equal(invitedOwner('bob@x.io', tokens), null, 'only the email recorded for that token');
    assert.deepEqual([...tokens.emails], [['alice@gmail.com', alice]], "the spoofed header recorded no email for bob's token");
    const users = [
      { id: 'u1', email: 'alice@gmail.com' },
      { id: 'u2', email: 'alice@work.example' },
    ];
    const plan = planPass({
      users,
      approved: new Map([['u1', new Set(['full'])]]),
      pending: [
        { userId: 'u1', tier: 'full' },
        { userId: 'u2', tier: 'full' },
      ],
      tokens,
      granted: {},
    });
    assert.deepEqual(plan.approve, ['u1']);
    assert.deepEqual(
      plan.fund.map((f) => [f.userId, f.token]),
      [['u1', alice]],
    );
    assert.deepEqual(revokePlan({ users, token: alice, email: 'alice@gmail.com' }), ['u1']);
    revokeInvited(paths.invited, alice);
    assert.equal(invitedOwner('alice@gmail.com', readInvited(paths.invited)), null, 'revoked, her account is nobody invited');
  } finally {
    for (const s of [front, mailbox, stack]) s.close();
  }
});

// Catches: the page's beacon filing the browser's ResizeObserver loop notice as an app crash again (#14917); it is an
// ordinary error event from the page's own address, so the origin filter, types and the #12399 test all let it through.
test("#14917: the browser's ResizeObserver loop notice is no crash of the app's code, so the page's script sends no beacon for it", async () => {
  const vm = await import('node:vm');
  const { WATCH_SCRIPT, BEACON_PATH } = await import('./beta-front.mjs');
  const beacons = [];
  const listeners = {};
  const sandbox = {
    fetch: async () => ({ json: async () => ({ hold: null, changed: null }) }),
    setInterval: () => 1,
    clearInterval: () => {},
    location: { reload: () => {}, origin: 'https://beta.intafaced.com', pathname: '/trade/futures' },
    navigator: { sendBeacon: (url, body) => beacons.push({ url, body: JSON.parse(body) }) },
    addEventListener: (type, fn) => (listeners[type] = fn),
  };
  sandbox.window = sandbox;
  vm.runInNewContext(WATCH_SCRIPT, sandbox);
  const page = 'https://beta.intafaced.com/trade/futures';
  listeners.error({
    message: 'ResizeObserver loop completed with undelivered notifications.',
    filename: page,
    lineno: 0,
    colno: 0,
    error: null,
  });
  listeners.error({ message: 'ResizeObserver loop limit exceeded', filename: page, lineno: 0, colno: 0, error: null });
  listeners.error({ message: 'Uncaught TypeError: boom', filename: 'https://beta.intafaced.com/assets/index.js', lineno: 3, colno: 9 });
  assert.deepEqual(
    beacons.map((b) => [b.url, b.body.kind, b.body.message, b.body.where]),
    [[BEACON_PATH, 'error', 'Uncaught TypeError: boom (index.js:3:9)', '/trade/futures']],
  );
});

// Catches: an edit to the hold page's script that its CSP hash no longer allows, so the countdown and local time
// silently never run in a browser; no type or lint reads a header against an inline script.
test('while the beta updates, a page load gets the drawn hold page, read from the box, and its own CSP lets only its one script run (#15411)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const http = await import('node:http');
  const { createHash } = await import('node:crypto');
  const { frontApp } = await import('./beta-front.mjs');
  const dir = ownBetaDir();
  const statusFile = path.join(dir, 'status.json');
  fs.writeFileSync(statusFile, JSON.stringify({ state: 'updating', phase: 'going-live', since: '2026-12-12T06:35:00Z', took: 250 }));
  const front = frontApp({ upstream: 1, dir, statusFile, cacheMs: 0 });
  const port = await new Promise((resolve) => front.listen(0, '127.0.0.1', () => resolve(front.address().port)));
  try {
    const { status, headers, body } = await new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: '/money', headers: { host: 'beta.intafaced.com', accept: 'text/html' } }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
        })
        .on('error', reject);
    });
    assert.equal(status, 503);
    assert.match(body, /<h1 id="hold-title">Updating the beta<\/h1>/);
    assert.match(body, /<li class="done">Built<\/li><li class="now" aria-current="step">Going live<\/li><li class="todo">Back<\/li>/);
    assert.match(body, /<dt>Usually takes<\/dt><dd>About 4 minutes<\/dd>/);
    assert.match(body, /<dt>Started<\/dt><dd><time datetime="2026-12-12T06:35:00.000Z" data-local>06:35 UTC<\/time><\/dd>/);
    assert.match(body, /<svg class="lockup"/, "the app's own lockup, read from its file");
    const scripts = [...body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.equal(scripts.length, 1);
    const allowed = `'sha256-${createHash('sha256').update(scripts[0]).digest('base64')}'`;
    assert.match(String(headers['content-security-policy']), new RegExp(`script-src ${allowed.replace(/[+/]/g, '\\$&')};`));
    assert.match(String(headers['content-security-policy']), /default-src 'none'/);
    assert.match(body, /<body data-system="app">/, 'the mark every page of the app system carries');
    assert.doesNotMatch(body, /class="testbar"/, 'no visible amber testbar strip on hold pages');
    assert.match(body, /id="local-test-stack-banner" hidden aria-hidden="true" data-money-mode="test"/, 'keeps non-visual test marker');
    const face = /@font-face\{font-family:'Manrope Variable';[^}]*url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\)/.exec(body)?.[1] ?? '';
    assert.equal(Buffer.from(face, 'base64').subarray(0, 4).toString('latin1'), 'wOF2', "the app's own typeface travels inside the page");
    assert.match(String(headers['content-security-policy']), /font-src data:;/, 'and the page may use it');
  } finally {
    front.close();
  }
});

// Catches: ifc_rt and ifc_dk proxied to https://beta.intafaced.com without Secure because upstream sees loopback Host (#4973); preserves all cookie attributes, multiple Set-Cookie headers, logout clears, and loopback HTTP behavior.
test('public HTTPS beta responses mark upstream Set-Cookie headers Secure while preserving attributes, multiple headers, logout clear, and loopback HTTP (#4973)', async () => {
  const http = await import('node:http');
  const { frontApp } = await import('./beta-front.mjs');
  const loginCookies = [
    'ifc_rt=SecureTok; HttpOnly; SameSite=Strict; Path=/api/identity/trpc/auth.refresh; Max-Age=2592000',
    'ifc_rt=SecureTok; HttpOnly; SameSite=Strict; Path=/api/identity/trpc/auth.logout; Max-Age=2592000',
    'ifc_dk=dev-key-1; HttpOnly; SameSite=Strict; Path=/api/identity/trpc; Max-Age=34560000',
    'ifc_already=ok; HttpOnly; Secure; SameSite=Strict; Path=/api/identity/trpc; Max-Age=60',
  ];
  const logoutCookies = [
    'ifc_rt=; HttpOnly; SameSite=Strict; Path=/api/identity/trpc/auth.refresh; Max-Age=0',
    'ifc_rt=; HttpOnly; SameSite=Strict; Path=/api/identity/trpc/auth.logout; Max-Age=0',
  ];
  const upstream = http.createServer((req, res) => {
    const cookies = req.url?.includes('auth.logout') ? logoutCookies : loginCookies;
    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': cookies });
    res.end('{"result":{"data":{"ok":true}}}');
  });
  const upstreamPort = await new Promise((resolve) => upstream.listen(0, '127.0.0.1', () => resolve(upstream.address().port)));
  const front = frontApp({ upstream: upstreamPort, dir: ownBetaDir(), statusFile: '/nonexistent/status.json' });
  const port = await new Promise((resolve) => front.listen(0, '127.0.0.1', () => resolve(front.address().port)));
  const ask = (reqPath, host) =>
    new Promise((resolve, reject) => {
      const r = http.request(
        { host: '127.0.0.1', port, method: 'POST', path: reqPath, headers: { host, 'content-type': 'application/json' } },
        (res) => {
          res.resume();
          res.on('end', () => resolve({ status: res.statusCode, setCookie: res.headers['set-cookie'] }));
        },
      );
      r.on('error', reject);
      r.end('{}');
    });
  try {
    const login = await ask('/api/identity/trpc/auth.refresh', 'beta.intafaced.com');
    assert.equal(login.status, 200);
    assert.deepEqual(login.setCookie, [
      'ifc_rt=SecureTok; HttpOnly; SameSite=Strict; Path=/api/identity/trpc/auth.refresh; Max-Age=2592000; Secure',
      'ifc_rt=SecureTok; HttpOnly; SameSite=Strict; Path=/api/identity/trpc/auth.logout; Max-Age=2592000; Secure',
      'ifc_dk=dev-key-1; HttpOnly; SameSite=Strict; Path=/api/identity/trpc; Max-Age=34560000; Secure',
      'ifc_already=ok; HttpOnly; Secure; SameSite=Strict; Path=/api/identity/trpc; Max-Age=60',
    ]);
    for (const line of login.setCookie) assert.doesNotMatch(line, /;\s*Domain=/i, 'host-only ownership preserved');

    const logout = await ask('/api/identity/trpc/auth.logout', 'beta.intafaced.com');
    assert.equal(logout.status, 200);
    assert.deepEqual(logout.setCookie, [
      'ifc_rt=; HttpOnly; SameSite=Strict; Path=/api/identity/trpc/auth.refresh; Max-Age=0; Secure',
      'ifc_rt=; HttpOnly; SameSite=Strict; Path=/api/identity/trpc/auth.logout; Max-Age=0; Secure',
    ]);

    const loopback = await ask('/api/identity/trpc/auth.refresh', '127.0.0.1:6211');
    assert.equal(loopback.status, 200);
    assert.deepEqual(loopback.setCookie, loginCookies, 'loopback HTTP keeps upstream Set-Cookie attributes unchanged');
  } finally {
    front.close();
    upstream.close();
  }
});

// Catches: the beta's own update going live (status "updating") stops the app, an open tab's auth.refresh then
// finds nothing on the upstream port, and the front filed that declared hold as a tester's identity failure (#16069).
test('an identity call the app drops while a hold is declared is not a tester failure; outside a hold it still is (#16069)', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const http = await import('node:http');
  const { frontApp, FRONT_EVENT } = await import('./beta-front.mjs');
  const { readFrontEvents } = await import('./beta-testers.mjs');
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  /** External: IANA assigns port 4 to nothing and no system hands it out, so no parallel test's server is ever on it. fetch() tries it, and refuses 1, 7 and 9 before it connects. */
  const deadPort = 4;
  const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
  const refreshOn = async (state) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-hold-'));
    const eventsFile = path.join(dir, 'front-events.log');
    const statusFile = path.join(dir, 'status.json');
    fs.writeFileSync(statusFile, JSON.stringify(state));
    const front = frontApp({ upstream: deadPort, dir, statusFile, cacheMs: 0, eventsFile, seenFile: path.join(dir, 'seen.json') });
    const port = await listen(front);
    try {
      const status = await new Promise((resolve, reject) => {
        const r = http.request(
          {
            host: '127.0.0.1',
            port,
            method: 'POST',
            path: '/api/identity/trpc/auth.refresh',
            headers: {
              host: 'beta.intafaced.com',
              'content-type': 'application/json',
              'content-length': 2,
              cookie: `CF_Authorization=${jwt({ email: 'alice@gmail.com' })}`,
            },
          },
          (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode));
          },
        );
        r.on('error', reject);
        r.end('{}');
      });
      return { status, events: fs.existsSync(eventsFile) ? readFrontEvents(eventsFile) : [] };
    } finally {
      front.close();
    }
  };
  const updating = await refreshOn({ state: 'updating', phase: 'going-live', since: '2026-12-17T20:12:12Z' });
  assert.equal(updating.status, 502);
  assert.deepEqual(updating.events, [], 'the update going live is the hold, not a tester failure');
  const down = await refreshOn({ state: 'down', at: '2026-12-17T20:12:12Z' });
  assert.deepEqual(down.events, [], 'the beta down is the hold, not a tester failure');
  const up = await refreshOn({ state: 'up' });
  assert.equal(up.status, 502);
  assert.deepEqual(
    up.events.map(({ time: _t, ...e }) => e),
    [
      {
        msg: FRONT_EVENT.identity,
        viewer: viewerToken('alice@gmail.com'),
        call: 'auth.refresh',
        status: 502,
        code: 'beta.app_unreachable',
      },
    ],
    'an app unreachable while the beta says it is up is still a tester failure',
  );
});
