import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { plantedJwt, signedJwt, testLogin } from './beta-login.test-util.mjs';
import {
  FULL_WAY_PATH,
  OWN_CODE_PATH,
  SHORT_WAY_PATH,
  VIEWER_HEADER,
  accessAppOf,
  frontApp,
  frontMail,
  outerLoginReader,
  outerLoginTicket,
  viewerFromAccess,
  viewerToken,
} from './beta-front.mjs';
import { outerLoginKey } from '../scripts/short-way-in.mjs';

const AUD = 'a'.repeat(64);
const TUNNEL = `ingress:
  - hostname: beta.intafaced.com
    path: ^/customer-deployment\\.json$
    service: http://127.0.0.1:6211
  - hostname: beta.intafaced.com
    service: http://127.0.0.1:6211
    originRequest:
      access:
        required: true
        teamName: some-team
        audTag:
          - ${AUD}
  - hostname: beta-mail.intafaced.com
    service: http://127.0.0.1:6291
    originRequest:
      access: { required: true }
        teamName: some-team
        audTag: [${'b'.repeat(64)}]
`;
const ISSUER = 'https://some-team.cloudflareaccess.com';
const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
const login = pair();
const jwk = (keys, kid) => ({ ...keys.publicKey.export({ format: 'jwk' }), kid, alg: 'RS256' });
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const seconds = () => Math.floor(Date.now() / 1000);
const claimsOf = (over) => ({ iss: ISSUER, aud: [AUD], email: 'New@Example.com', exp: seconds() + 600, nbf: seconds() - 5, ...over });
const token = (over = {}, { keys = login, head = { alg: 'RS256', kid: 'one' } } = {}) => {
  const signed = `${part(head)}.${part(claimsOf(over))}`;
  return `${signed}.${sign('RSA-SHA256', Buffer.from(signed), keys.privateKey).toString('base64url')}`;
};
const asHeader = (jwt) => ({ 'cf-access-jwt-assertion': jwt });

test("the login in front of the app is read from cloudflared's own settings, for that name only", () => {
  assert.deepEqual(accessAppOf(TUNNEL), { issuer: ISSUER, audiences: [AUD] });
  assert.deepEqual(accessAppOf(TUNNEL, 'beta-mail.intafaced.com')?.audiences, ['b'.repeat(64)]);
  assert.equal(accessAppOf(TUNNEL, 'join.intafaced.com'), null);
  assert.equal(accessAppOf(''), null);
});

test('only a token that the login itself signed, for this app, and that is not over names somebody', async () => {
  const other = pair();
  const read = outerLoginReader({ app: () => accessAppOf(TUNNEL), certs: async () => [jwk(login, 'one')] });
  assert.equal(await read(asHeader(token())), 'new@example.com');
  assert.equal(await read({ cookie: `x=1; CF_Authorization=${token()}` }), 'new@example.com');
  const [head, , signature] = token().split('.');
  const planted = {
    'a bare claim nobody signed': `h.${part({ email: 'victim@example.com' })}.s`,
    'another address under a real signature': `${head}.${part(claimsOf({ email: 'victim@example.com' }))}.${signature}`,
    'signed by somebody else': token({}, { keys: other }),
    'no signature at all': `${part({ alg: 'none', kid: 'one' })}.${part(claimsOf())}.`,
    'the published key used as a shared secret': (() => {
      const text = `${part({ alg: 'HS256', kid: 'one' })}.${part(claimsOf())}`;
      const secret = login.publicKey.export({ format: 'pem', type: 'spki' });
      return `${text}.${createHmac('sha256', secret).update(text).digest('base64url')}`;
    })(),
    'a key the login never published': token({}, { head: { alg: 'RS256', kid: 'two' } }),
    'made for another app': token({ aud: ['c'.repeat(64)] }),
    'made by another team': token({ iss: 'https://other-team.cloudflareaccess.com' }),
    over: token({ exp: seconds() - 1 }),
    'without an end': token({ exp: undefined }),
    'not begun': token({ nbf: seconds() + 600 }),
    'a service token, which names nobody': token({ email: undefined, common_name: 'x.access' }),
    'not a token': 'x',
  };
  for (const [what, jwt] of Object.entries(planted)) assert.equal(await read(asHeader(jwt)), null, what);
  assert.equal(await read({}), null);
  assert.ok(viewerFromAccess(asHeader(planted['a bare claim nobody signed'])), 'the unchecked reader still names a mailbox viewer');
  assert.equal(await outerLoginReader({ app: () => null, certs: async () => [jwk(login, 'one')] })(asHeader(token())), null);
});

test('the keys are asked for once, again for a new key, and a login that does not answer signs nobody in', async () => {
  let at = Date.now();
  let asked = 0;
  let published = [jwk(login, 'one')];
  const read = outerLoginReader({
    app: () => accessAppOf(TUNNEL),
    certs: async () => ((asked += 1), published ?? Promise.reject(new Error('down'))),
    now: () => at,
  });
  await Promise.all([read(asHeader(token())), read(asHeader(token()))]);
  assert.equal(await read(asHeader(token())), 'new@example.com');
  assert.equal(asked, 1);
  const next = pair();
  const renewed = () => token({ exp: Math.floor(at / 1000) + 600 }, { keys: next, head: { alg: 'RS256', kid: 'two' } });
  published = [jwk(next, 'two')];
  assert.equal(await read(asHeader(renewed())), null);
  assert.equal(asked, 1, 'an unknown key cannot make the front ask over and over');
  at += 61_000;
  assert.equal(await read(asHeader(renewed())), 'new@example.com');
  published = null;
  at += 2 * 60 * 60_000;
  assert.equal(await read(asHeader(renewed())), 'new@example.com', 'the keys of today stand while the login does not answer');
  at += 24 * 60 * 60_000;
  assert.equal(await read(asHeader(renewed())), null, 'and not for ever');
  const silent = outerLoginReader({ app: () => accessAppOf(TUNNEL), certs: () => Promise.reject(new Error('down')) });
  assert.equal(await silent(asHeader(token())), null);
});

// Catches: a name that nobody signed believed by the front, if the tunnel ever lets a request by.
test('a login that nobody signed is nobody, at the app and at the mailbox', async (t) => {
  const seen = [];
  const stack = http.createServer((req, res) => (seen.push(req.headers), res.end('{}')));
  const port = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const upstream = await port(stack);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-planted-'));
  const app = frontApp({ upstream, mailUpstream: upstream, dir, ...testLogin });
  const mail = frontMail({ upstream, ...testLogin });
  const ports = [await port(app), await port(mail)];
  t.after(() => [app, mail, stack].forEach((server) => server.close()));
  const ask = ([at, host, where], headers) =>
    new Promise((resolve, reject) =>
      http
        .get({ host: '127.0.0.1', port: at, path: where, headers: { host, ...headers } }, (res) => (res.resume(), resolve(res.statusCode)))
        .on('error', reject),
    );
  const claims = { email: 'victim@example.com' };
  const doors = [
    [ports[0], 'beta.intafaced.com', `${OWN_CODE_PATH}?for=victim@example.com`],
    [ports[1], 'beta-mail.intafaced.com', '/'],
  ];
  for (const door of doors) {
    for (const headers of [asHeader(plantedJwt(claims)), { cookie: `a=b; CF_Authorization=${plantedJwt(claims)}; c=d` }])
      assert.equal(await ask(door, headers), 403);
    assert.equal(seen.length, 0);
    assert.equal(await ask(door, asHeader(signedJwt(claims))), 200);
    assert.equal(seen.pop()[VIEWER_HEADER], viewerToken(claims.email));
  }
});

test('through the front: the visitor gets a ticket for their own address and for no other, and is on the list for test money', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-front-outer-'));
  const secrets = { internal: 'TEST-internal-secret' };
  fs.mkdirSync(path.join(dir, 'state'));
  fs.writeFileSync(path.join(dir, 'state', 'secrets.json'), JSON.stringify(secrets));
  const tunnelFile = path.join(dir, 'tunnel.yml');
  fs.writeFileSync(tunnelFile, TUNNEL);
  const seen = [];
  const stack = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  const port = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const upstream = await port(stack);
  const front = frontApp({ upstream, dir, tunnelFile, certs: async () => [jwk(login, 'one')] });
  const at = await port(front);
  t.after(() => (front.close(), stack.close()));
  const ask = (headers, { url = '/api/identity/trpc/auth.outerLogin', method = 'POST', body = '{}' } = {}) =>
    new Promise((resolve, reject) => {
      const sent = {
        host: 'beta.intafaced.com',
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        ...headers,
      };
      const req = http.request({ host: '127.0.0.1', port: at, method, path: url, headers: sent }, (res) => {
        res.resume();
        res.on('end', () => resolve(res));
      });
      req.on('error', reject);
      req.end(body);
    });
  const ticketOf = async (headers, options) => {
    await ask(headers, options);
    const { body, headers: got } = seen.at(-1);
    assert.equal(got['cf-access-jwt-assertion'], undefined);
    assert.equal(Number(got['content-length']), Buffer.byteLength(body));
    return JSON.parse(body).ticket;
  };
  const addressIn = (ticket) => {
    const [body, seal] = ticket.split('.');
    assert.equal(seal, createHmac('sha256', outerLoginKey(secrets)).update(`outer-login:${body}`).digest('base64url'));
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')).email;
  };

  assert.equal(addressIn(await ticketOf(asHeader(token()))), 'new@example.com');
  const invited = JSON.parse(fs.readFileSync(path.join(dir, 'invited.json'), 'utf8'));
  assert.deepEqual(Object.values(invited.emails), ['new@example.com']);
  assert.ok(invited.tokens[viewerToken('new@example.com')]);

  const mine = { body: JSON.stringify({ ticket: outerLoginTicket('guessed', 'victim@example.com'), email: 'victim@example.com' }) };
  assert.equal(addressIn(await ticketOf(asHeader(token()), mine)), 'new@example.com', "what the visitor writes doesn't count");
  assert.equal(await ticketOf(asHeader(`h.${part({ email: 'victim@example.com' })}.s`), mine), undefined, 'a forged header');
  assert.equal(await ticketOf({}, mine), undefined, 'no outer login');

  // A second address of the same visitor: their own words reach the service, and the ticket is the front's.
  const second = { flowId: 'f', ticket: 'sign-up', email: `${viewerToken('new@example.com')}.1@local-test.invalid` };
  const shortly = { url: '/api/identity/trpc/auth.signUpShort', body: JSON.stringify({ ...second, passed: 'made up' }) };
  const askedShortly = async (headers) => {
    const { statusCode } = await ask(headers, shortly);
    const { body, headers: got } = seen.at(-1);
    assert.equal(Number(got['content-length']), Buffer.byteLength(body));
    return { statusCode, ...JSON.parse(body) };
  };
  const { passed, ...own } = await askedShortly(asHeader(token()));
  assert.deepEqual(own, { statusCode: 200, ...second });
  assert.equal(addressIn(passed), 'new@example.com');
  const before = seen.length;
  const foreign = { ...shortly, body: JSON.stringify({ ...second, email: 'victim@example.com' }) };
  assert.equal((await ask(asHeader(token()), foreign)).statusCode, 400);
  assert.equal(seen.length, before, "somebody else's address goes nowhere");

  const full = await ask(asHeader(token()), { url: FULL_WAY_PATH, method: 'GET', body: '' });
  const cookie = full.headers['set-cookie'][0].split(';')[0];
  assert.equal(await ticketOf({ ...asHeader(token()), cookie }), undefined, 'this browser asked for the full way');
  assert.equal(seen.at(-1).headers.cookie, undefined);
  assert.equal((await askedShortly({ ...asHeader(token()), cookie })).passed, undefined, 'and is asked about themselves');
  const short = await ask(asHeader(token()), { url: SHORT_WAY_PATH, method: 'GET', body: '' });
  assert.match(short.headers['set-cookie'][0], /Max-Age=0/);
});
