import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { signedJwt as jwt, testLogin } from './beta-login.test-util.mjs';
import { PUBLIC_ORIGIN, VIEWER_HEADER, appRequestHeaders, viewerFromAccess, viewerToken } from './beta-front.mjs';
import { viewerRows } from './beta-host.mjs';
import { TOKEN_RE, agentsInvite } from './beta-invited.mjs';
import { contractRecords } from '../scripts/contract-records.mjs';
import { ownTemp } from '../scripts/own-temp.test-util.mjs';

process.env.TMPDIR = ownTemp();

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

test("the mailbox's viewer comes from the Access token's email; without a token there is no viewer", () => {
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
  const front = frontMail({ upstream: mailPort, ...testLogin }).listen(0, '127.0.0.1');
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
  const app = frontApp({
    ...testLogin,
    upstream: await listening(stack),
    dir: ownBetaDir(),
    statusFile: '/nonexistent/status.json',
  }).listen(0, '127.0.0.1');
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
      PUBLIC_ORIGIN: origin,
      EDGE_UPSTREAMS: {},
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
  const front = frontApp({ ...testLogin, upstream: customerPort, dir: ownBetaDir(), statusFile: '/nonexistent/status.json' });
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
  const front = frontApp({ ...testLogin, upstream: upPort, dir: ownBetaDir(), statusFile: '/nonexistent/status.json' });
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
  const front = frontApp({ ...testLogin, upstream: 1, dir, statusFile: path.join(dir, 'status.json'), changedFile, cacheMs: 0 });
  const port = await new Promise((resolve) => front.listen(0, '127.0.0.1', () => resolve(front.address().port)));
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

  const run = (answers, edits = [], sheet = () => null, may = () => true) => {
    let reloads = 0;
    let tick = null;
    let i = 0;
    const sandbox = {
      document: { querySelectorAll: () => edits, querySelector: () => sheet() },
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
      CustomEvent: class {},
      dispatchEvent: () => may(),
    };
    vm.runInNewContext(WATCH_SCRIPT, sandbox);
    return { tick: async () => tick?.(), reloads: () => reloads, settle: () => new Promise((r) => setImmediate(r)) };
  };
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
  // A review filled with the 50% button has no field that was typed in, and on the desk it is no dialog.
  let begun = true;
  const review = run(
    [
      { hold: null, changed: null },
      { hold: null, changed: 'funded' },
    ],
    [],
    () => null,
    () => !begun,
  );
  await review.settle();
  await review.tick();
  assert.equal(review.reloads(), 0, 'first dollars never close an open review');
  begun = false;
  await review.tick();
  assert.equal(review.reloads(), 1, 'once it is done the page loads');
  const held = run(
    [
      { hold: null, changed: null },
      { hold: 'closed', changed: null },
    ],
    [{ value: 'draft' }],
  );
  await held.settle();
  await held.tick();
  assert.equal(held.reloads(), 1, 'a mandatory hold takes precedence over edits');
  // A tester's order was filled in, or its review open, and the page went away under it three times in an hour.
  for (const [edits, open] of [
    [[{ value: '200' }], null],
    [[], {}],
  ]) {
    let review = open;
    const order = run(
      [
        { hold: null, changed: null },
        { hold: 'updating', changed: null },
      ],
      edits,
      () => review,
    );
    await order.settle();
    await order.tick();
    await order.tick();
    assert.equal(order.reloads(), 0, 'an unsent order stays while the beta updates');
    edits.length = 0;
    review = null;
    await order.tick();
    assert.equal(order.reloads(), 1, 'once it is put away the tab goes to the updating page');
  }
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

/** Read once, and begun while the first tests run: two tests below ask for the same list. */
const addressCalls = readRouterAddressCalls();
addressCalls.catch(() => undefined); // told by the tests that ask for it
const routerAddressCalls = () => addressCalls;

async function readRouterAddressCalls() {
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
  const front = frontApp({ ...testLogin, upstream: upPort, dir: ownBetaDir(), statusFile: '/nonexistent/status.json' });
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
    assert.ok(code.message.includes('your beta login email. The app fills in the code automatically.'), code.message);
    const signUp = refused(await post('auth.signUpFinish', { channel: 'email', email: 'alice@work.example' }), 'sign-up');
    assert.equal(signUp.data.code, 'beta.signup_address_not_yours');
    assert.ok(signUp.message.startsWith('Sign up with your beta login email. The app fills in the code automatically.'), signUp.message);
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

test('#12399: failed identity calls, signed out included, and app crashes are logged by viewer at the front', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const http = await import('node:http');
  const vm = await import('node:vm');
  const { frontApp, WATCH_SCRIPT, BEACON_PATH, FRONT_EVENT } = await import('./beta-front.mjs');
  const { readFrontEvents } = await import('./beta-testers.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-events-'));
  const eventsFile = path.join(dir, 'front-events.log');
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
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
  const front = frontApp({ ...testLogin, upstream: upPort, dir, statusFile: '/nonexistent/status.json', eventsFile });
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
  const front = frontApp({
    ...testLogin,
    upstream: await listen(upstream),
    dir: ownBetaDir(),
    statusFile: '/nonexistent/status.json',
    ...options,
  });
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
  return { seen, ask, port, front, close: () => (front.close(), upstream.close()) };
}
const accessCookie = (email) => ({ cookie: `CF_Authorization=${jwt({ email })}` });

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

test('under the test runner a front refuses the live beta folder and names the fix; its own folder is served (#13727)', async () => {
  const { frontApp } = await import('./beta-front.mjs');
  assert.throws(() => frontApp(), /live beta's statusFile, changedFile, invitedFile, eventsFile, answersFile, secretsFile .*pass dir: /);
  assert.throws(
    () => frontApp({ dir: ownBetaDir(), eventsFile: join(homedir(), '.intafaced', 'beta', 'front-events.log') }),
    /live beta's eventsFile /,
  );
  const front = frontApp({ dir: ownBetaDir() });
  assert.equal(typeof front.listen, 'function');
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
    ...testLogin,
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

    const page = (typedAddress, { nextDoor = false } = {}) => {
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
            querySelector: (sel) => (nextDoor && sel === 'b' ? { textContent: typedAddress } : null),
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
      const field = new Input(nextDoor ? '' : 'code');
      const asked = [];
      const store = new Map();
      const world = {
        document: { querySelectorAll: (sel) => (sel.includes(nextDoor ? 'autocomplete="one-time-code"' : 'name="code"') ? [field] : []) },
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
      if (!nextDoor) for (const fn of listeners.input ?? []) fn({ target: { name: 'identifier', value: typedAddress } });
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
    // Catches: "We sent 6 digits to …" at the new front's door and an empty field, on a beta that sends no real mail.
    const next = page('alice@gmail.com', { nextDoor: true });
    await next.tick();
    assert.deepEqual([next.field.value, next.field.form.sent], ['123456', 0], 'her code is filled, and the field sends itself');
    const nextOther = page('alice@work.example', { nextDoor: true });
    await nextOther.tick();
    assert.equal(nextOther.field.value, '', 'and nothing for any other address');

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
  const front = frontApp({ ...testLogin, upstream: upstreamPort, dir: ownBetaDir(), statusFile: '/nonexistent/status.json' });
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

// Catches: the tour's code door answering without an Access token, trusting a viewer header the caller sends, or handing one
// tester another's sign-in code; the #14902 test drives a different door (`/__beta/code`).
test("the tour's code is the viewer's own newest, never another's; no Access token, no code", async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const http = await import('node:http');
  const { frontApp } = await import('./beta-front.mjs');
  const { betaPaths, serveMailbox } = await import('./beta-host.mjs');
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
  const stack = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{}');
  });
  stack.listen(0, '127.0.0.1');
  const front = frontApp({
    ...testLogin,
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
          res.on('end', () =>
            resolve({ status: res.statusCode, location: res.headers.location, text: Buffer.concat(chunks).toString('utf8') }),
          );
        })
        .on('error', reject);
    });
  const aliceAccess = `CF_Authorization=${jwt({ email: 'alice@gmail.com' })}`;
  const on = 'intafaced_tour=1';
  try {
    for (const odd of ['//evil.example/x', 'https://evil.example/', '/a/../b', '/\\evil.example']) {
      const { status, location } = await ask(`/__tour/on?next=${encodeURIComponent(odd)}`);
      assert.deepEqual({ status, location }, { status: 302, location: 'https://intafaced.com/' }, odd);
    }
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

test('while the beta updates, or after it was refused, a page load gets the hold page and never the app', async () => {
  const fs = await import('node:fs');
  for (const [state, title] of [
    ['updating', 'Updating the beta'],
    ['refused', 'The beta is resting'],
  ]) {
    const statusFile = join(ownBetaDir(), 'status.json');
    fs.writeFileSync(statusFile, JSON.stringify({ state, since: '2026-12-12T06:35:00Z' }));
    const h = await frontHarness({ statusFile, cacheMs: 0 });
    try {
      const page = await h.ask('/money', { method: 'GET', headers: { accept: 'text/html', ...accessCookie('alice@gmail.com') } });
      assert.equal(page.status, 503, state);
      assert.ok(page.text.includes(title), state);
      if (state === 'updating') {
        const call = await h.ask('/api/identity/trpc/auth.refresh', { body: {}, headers: accessCookie('alice@gmail.com') });
        assert.deepEqual([call.status, JSON.parse(call.text).sent], [503, false], 'a page that is open is told that nothing went out');
      }
      assert.equal(h.seen.length, 0, state);
    } finally {
      h.close();
    }
  }
});

// Catches: a white or dark page between the film's last picture and the app's first, because the sheet the page waits for came at once.
test('the sheet that keeps the film on the screen comes late, empty, and never from the app behind', async (t) => {
  const h = await frontHarness({});
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  try {
    const from = Date.now();
    const asked = new Promise((resolve) => h.front.once('request', (_req, res) => resolve(res)));
    const answer = h.ask('/hold.css', { method: 'GET', headers: accessCookie('alice@gmail.com') });
    const res = await asked;
    // It proves the login first; only after that does it begin to wait.
    for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setImmediate(resolve));
    // The clock moves only once the front has the question, so an answer that comes too soon is seen.
    t.mock.timers.tick(2_899);
    assert.equal(res.writableEnded, false, 'nothing is said before its time');
    t.mock.timers.runAll();
    const sheet = await answer;
    assert.ok(Date.now() - from >= 2_900);
    assert.deepEqual([sheet.status, sheet.text, h.seen.length], [200, '', 0]);
  } finally {
    h.close();
  }
});

// Catches: an order lost, or sent twice, because the beta changed its version just then.
test('while the beta switches versions an order waits and is sent once; whoever hung up meanwhile never gets it sent', async () => {
  const [fs, http] = await Promise.all([import('node:fs'), import('node:http')]);
  const pauseFile = join(ownBetaDir(), 'pause');
  const h = await frontHarness({ pauseFile });
  const place = { path: '/api/trade/trpc/orders.place', body: { side: 'buy' } };
  const order = () => h.ask(place.path, { body: place.body });
  // The front answers this one itself, so by then it has read everything sent before it.
  const read = () => h.ask('/__beta/state', { method: 'GET' });
  try {
    fs.writeFileSync(pauseFile, '');
    const gone = http.request({
      host: '127.0.0.1',
      port: h.port,
      method: 'POST',
      path: place.path,
      headers: { host: 'beta.intafaced.com' },
    });
    gone.on('error', () => {});
    gone.end('{}');
    const held = order();
    await read();
    assert.equal(h.seen.length, 0, 'nothing reaches a version that is leaving');
    gone.destroy();
    await read();
    fs.rmSync(pauseFile);
    assert.equal((await held).status, 200);
    await read();
    assert.equal(h.seen.length, 1, 'the one that waited, once');

    fs.writeFileSync(pauseFile, '');
    const long = new Date(Date.now() - 61_000);
    fs.utimesSync(pauseFile, long, long);
    assert.equal((await order()).status, 200, 'a pause a crash left behind holds nobody');
  } finally {
    h.close();
  }
});

// Catches: a call sent after the app gave up on it and said so, which a second press then doubles (#17295).
test('a call is never held longer than the app waits: it is answered as not sent, and never goes out', async () => {
  const fs = await import('node:fs');
  const { heldAtMost } = await import('./beta-front.mjs');
  assert.ok(heldAtMost('/api/v1/venue/submit') < 10_000);
  assert.ok(heldAtMost('/api/identity/trpc/auth.refresh') < 5_000);
  assert.equal(heldAtMost('/assets/app.js'), Infinity, 'a page and its files wait for as long as the browser does');

  const pauseFile = join(ownBetaDir(), 'pause');
  const h = await frontHarness({ pauseFile, heldMost: () => 100 });
  try {
    fs.writeFileSync(pauseFile, '');
    const held = ['/api/v1/venue/submit', '/api/bank/trpc/ownMoves.toWallet'].map((path) => h.ask(path, { body: { amount: '5' } }));
    for (const answer of await Promise.all(held)) {
      assert.equal(answer.status, 503);
      assert.deepEqual({ ...JSON.parse(answer.text), message: '' }, { code: 'edge.not_sent', message: '', sent: false });
    }
    fs.rmSync(pauseFile);
    assert.equal((await h.ask('/api/v1/venue/submit', { body: { amount: '6' } })).status, 200);
    assert.deepEqual(
      h.seen.map((one) => one.body),
      ['{"amount":"6"}'],
      'what was answered as not sent stays unsent once the door opens',
    );
  } finally {
    h.close();
  }
});

// Catches: a preview of an unmerged change shown to somebody who never opened it, its cookie reaching the stack, or its crash
// filed as the beta's own; the front's other tests know one build only.
// And, since nothing on the screen says which build it is: somebody who opens the beta and is left in a preview without knowing.
test('a preview shows only to whoever opened its link, never at the beta’s own address, and leaves no trace in what the beta reports', async () => {
  const [fs, http] = await Promise.all([import('node:fs'), import('node:http')]);
  const { frontApp } = await import('./beta-front.mjs');
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const dir = ownBetaDir();
  const make = (name, at) => {
    fs.mkdirSync(join(dir, 'tries', name, 'site', 'assets'), { recursive: true });
    fs.mkdirSync(join(dir, 'tries', name, 'site', 'brand'), { recursive: true });
    fs.mkdirSync(join(dir, 'tries', name, 'site', 'coins'), { recursive: true });
    fs.writeFileSync(join(dir, 'tries', name, 'try.json'), JSON.stringify({ at }));
    fs.writeFileSync(join(dir, 'tries', name, 'site', 'index.html'), `<html lang="en"><head></head><body>${name}</body></html>`);
    fs.writeFileSync(join(dir, 'tries', name, 'site', 'pay.html'), `<html><head></head><body>${name}, pay</body></html>`);
    fs.writeFileSync(join(dir, 'tries', name, 'site', 'assets', 'a.js'), name);
    fs.writeFileSync(join(dir, 'tries', name, 'site', 'brand', 'favicon.svg'), '<svg/>');
    fs.writeFileSync(join(dir, 'tries', name, 'site', 'coins', 'btc.svg'), '<svg/>');
    fs.writeFileSync(join(dir, 'tries', name, 'site', 'manifest.webmanifest'), '{}');
    fs.writeFileSync(join(dir, 'tries', name, 'site', 'push-sw.js'), '// sw');
  };
  make('one-1', new Date().toISOString());
  make('old-1', new Date(Date.now() - 3 * 86_400_000).toISOString());
  const seen = [];
  const session = { result: { data: { accessToken: 'a', userId: 'u' } } };
  const stack = http.createServer((req, res) => {
    seen.push(req.headers.cookie);
    if (req.url.startsWith('/api/identity/trpc/')) return res.end(JSON.stringify(session));
    res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "connect-src 'self'" });
    res.end('<html><head></head><body>the beta</body></html>');
  });
  const front = frontApp({ ...testLogin, upstream: await listen(stack), dir });
  const port = await listen(front);
  const ask = (path, cookie = '', { method = 'GET', body, says } = {}) =>
    new Promise((resolve, reject) => {
      const headers = {
        host: 'beta.intafaced.com',
        accept: 'text/html',
        cookie: `${accessCookie('alice@gmail.com').cookie}; ${cookie}`,
        ...says,
      };
      const r = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      });
      r.on('error', reject);
      r.end(body);
    });
  const crash = { method: 'POST', body: JSON.stringify({ kind: 'error', message: 'boom', where: '/trade' }) };
  try {
    const opened = await ask('/trade?try=one-1&pair=BTC');
    const cookie = opened.headers['set-cookie'][0].split(';')[0];
    const { text } = opened;
    assert.deepEqual(
      [opened.status, text.replace(/<script[^>]*><\/script>/g, '')],
      [200, '<html data-felt="on" data-feedback="" data-try="one-1" lang="en"><head></head><body>one-1</body></html>'],
    );
    assert.match(text, /<head><script src="\/__beta\/try\.js\?try=one-1"><\/script>/, 'before the first script of the app');
    // What a real browser says of a page: from where it was opened, and at which address the page before it stood.
    const typed = { 'sec-fetch-site': 'none', 'sec-fetch-dest': 'document' };
    const inApp = (from) => ({ 'sec-fetch-site': 'same-origin', referer: `https://beta.intafaced.com${from}` });
    assert.match((await ask('/trade?try=one-1', cookie, { says: typed })).text, /one-1<\/body>/, 'a reload stays in it');
    assert.match((await ask('/trade', cookie, { says: inApp('/?pair=BTC&try=one-1') })).text, /one-1<\/body>/);
    for (const says of [typed, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-origin' }, inApp('/trade')])
      assert.match((await ask('/', cookie, { says })).text, /<body>the beta/, JSON.stringify(says));
    assert.match((await ask('/trade', cookie)).text, /one-1<\/body>/, 'a browser that says nothing keeps to its last link');
    const file = await ask('/assets/a.js', cookie, {
      says: { 'sec-fetch-site': 'same-origin', referer: 'https://beta.intafaced.com/assets/b.js' },
    });
    assert.deepEqual([file.text, file.headers['content-security-policy']], ['one-1', "connect-src 'self'"]);
    assert.match(file.headers['cache-control'], /^private/, 'no shared cache hands it to anyone else');
    assert.equal(file.headers['cache-control'], 'private, max-age=31536000, immutable');
    for (const [staticPath, expectedCache] of [
      ['/brand/favicon.svg', 'private, max-age=3600'],
      ['/coins/btc.svg', 'private, max-age=3600'],
      ['/manifest.webmanifest', 'private, max-age=3600'],
      ['/push-sw.js', 'private, no-store'],
    ]) {
      const staticRes = await ask(staticPath, cookie, {
        says: { 'sec-fetch-site': 'same-origin', referer: 'https://beta.intafaced.com/?try=one-1' },
      });
      assert.equal(staticRes.status, 200, staticPath);
      assert.equal(staticRes.headers['cache-control'], expectedCache, staticPath);
    }
    const state = async (from) => JSON.parse((await ask('/__beta/state', cookie, { says: inApp(from) })).text).changed;
    assert.notEqual(await state('/?try=one-1'), await state('/'), 'a new build reloads the page that shows it, not the beta beside it');

    for (const other of ['', 'intafaced_try=old-1', 'intafaced_try=../one-1', 'intafaced_try=nobody'])
      assert.match((await ask('/trade', other)).text, /<body>the beta/, other);
    assert.match((await ask('/pay/abcdefghijkl', cookie)).text, /<body>one-1, pay<\/body>/, 'the page behind a link is its own');
    assert.match((await ask('/walk-away', cookie)).text, /<body>the beta/, 'the page that reads the real exchange stays the beta’s own');
    assert.equal((await ask('/?try=old-1')).status, 404);
    assert.match((await ask('/trade?try=off', cookie)).headers['set-cookie'][0], /^intafaced_try=; .*Max-Age=0/);
    assert.ok(!seen.join().includes('intafaced_try'), 'the stack never sees the cookie');

    const refresh = async (cookie) =>
      JSON.parse((await ask('/api/identity/trpc/auth.refresh', cookie, { method: 'POST', body: '{}' })).text);
    for (const any of ['', cookie, 'intafaced_try=nobody.x'])
      assert.deepEqual(await refresh(any), session, 'what the server says to a sign-in passes as it came, in a preview too');
    assert.equal((await ask('/__beta/try.js?try=old-1')).status, 404);

    await ask('/__beta/error', cookie, crash);
    assert.ok(!fs.existsSync(join(dir, 'front-events.log')));
    await ask('/__beta/error', '', crash);
    assert.match(fs.readFileSync(join(dir, 'front-events.log'), 'utf8'), /boom/);
  } finally {
    for (const s of [front, stack]) s.close();
  }
});

// Catches: a failing identity procedure inside a 207 Multi-Status (or all-error) tRPC batch disappearing from front-events.log and beta trouble reports.
test('beta front unpacks 207 and failed identity tRPC batch replies into per-procedure failure events', async () => {
  const [http, zlib] = await Promise.all([import('node:http'), import('node:zlib')]);
  const { frontApp, FRONT_EVENT } = await import('./beta-front.mjs');
  const { readFrontEvents } = await import('./beta-testers.mjs');
  const dir = ownBetaDir();
  const eventsFile = join(dir, 'front-events.log');
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const token = viewerToken('alice@gmail.com');

  const mixedBody = JSON.stringify([
    { result: { data: { handle: 'alice' } } },
    {
      error: {
        message: 'boom',
        code: -32603,
        data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, appCode: 'identity.devices_failed' },
      },
    },
    { error: { message: 'denied', code: -32003, data: { code: 'FORBIDDEN', httpStatus: 403, intafacedCode: 'scope.denied' } } },
  ]);
  const allFailBody = JSON.stringify([
    { error: { message: 'expired', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401, intafacedCode: 'token.expired' } } },
    { error: { message: 'expired', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401, intafacedCode: 'token.expired' } } },
  ]);

  const upstream = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url.includes('gzip=1')) {
        res.writeHead(207, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
        return void res.end(zlib.gzipSync(mixedBody));
      }
      if (req.url.includes('securityLog.list')) {
        res.writeHead(207, { 'content-type': 'application/json' });
        return void res.end(mixedBody);
      }
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(allFailBody);
    });
  });
  const front = frontApp({ ...testLogin, upstream: await listen(upstream), dir, statusFile: '/nonexistent/status.json', eventsFile });
  const port = await listen(front);
  const get = (p) =>
    new Promise((resolve, reject) => {
      const r = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'GET',
          path: p,
          headers: { host: 'beta.intafaced.com', cookie: `CF_Authorization=${jwt({ email: 'alice@gmail.com' })}` },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        },
      );
      r.on('error', reject);
      r.end();
    });

  try {
    assert.equal(await get('/api/identity/trpc/identity.me,devices.list,securityLog.list?batch=1'), 207);
    assert.equal(await get('/api/identity/trpc/identity.me,devices.list,securityLog.list?batch=1&gzip=1'), 207);
    assert.equal(await get('/api/identity/trpc/identity.me,sessions.list?batch=1'), 401);

    const events = readFrontEvents(eventsFile).map(({ time: _t, ...e }) => e);
    assert.deepEqual(events, [
      { msg: FRONT_EVENT.identity, viewer: token, call: 'devices.list', status: 500, code: 'identity.devices_failed' },
      { msg: FRONT_EVENT.identity, viewer: token, call: 'securityLog.list', status: 403, code: 'scope.denied' },
      { msg: FRONT_EVENT.identity, viewer: token, call: 'devices.list', status: 500, code: 'identity.devices_failed' },
      { msg: FRONT_EVENT.identity, viewer: token, call: 'securityLog.list', status: 403, code: 'scope.denied' },
      { msg: FRONT_EVENT.identity, viewer: token, call: 'identity.me', status: 401, code: 'token.expired' },
      { msg: FRONT_EVENT.identity, viewer: token, call: 'sessions.list', status: 401, code: 'token.expired' },
    ]);
  } finally {
    front.close();
    upstream.close();
  }
});
