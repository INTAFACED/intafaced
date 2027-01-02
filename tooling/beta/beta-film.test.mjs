import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { filmFile, spanOf } from './beta-film.mjs';
import { signedJwt, testLogin } from './beta-login.test-util.mjs';
import { frontApp, viewerToken } from './beta-front.mjs';

const POLICY = "default-src 'self'; script-src 'self'";
const listen = (server) => new Promise((go) => server.listen(0, '127.0.0.1', () => go(server.address().port)));
const ask = (port, url, headers = {}, method = 'GET') =>
  new Promise((go, no) =>
    http
      .request({ host: '127.0.0.1', port, path: url, method, headers: { host: 'beta.intafaced.com', ...headers } }, (res) => {
        const parts = [];
        res
          .on('data', (c) => parts.push(c))
          .on('end', () => go({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
      })
      .on('error', no)
      .end(),
  );

function filmDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-film-'));
  fs.mkdirSync(path.join(dir, 'film', 'one', 'cut'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'secret.html'), 'not yours');
  fs.writeFileSync(path.join(dir, 'film', 'one', 'index.html'), '<!doctype html><title>The film</title>');
  fs.writeFileSync(path.join(dir, 'film', 'one', 'rules.json'), '{"prerender":[]}');
  fs.writeFileSync(path.join(dir, 'film', 'one', 'cut', 'start-0123abcd.mp4'), '0123456789');
  return dir;
}

// Catches: a video that doesn't play on an iPhone, which asks for it only in pieces; a page with a looser policy than the app whose address it
// shares; the film reachable for somebody whose way in was taken back; and an address that leads out of its folder. No type sees any of them.
test('the film has an address of its own behind the lock of the beta, under the policy of the app', async (t) => {
  const dir = filmDir();
  let up = true;
  const app = http.createServer((req, res) => {
    if (!up) return req.socket.destroy();
    res.writeHead(200, {
      'content-type': 'text/html',
      'content-security-policy': POLICY,
      'cache-control': 'no-store',
      'set-cookie': 'a=b',
    });
    res.end(req.method === 'HEAD' ? undefined : 'the app');
  });
  const upstream = await listen(app);
  const front = frontApp({ ...testLogin, upstream, dir, invitedFile: path.join(dir, 'invited.json'), cacheMs: 0 });
  const port = await listen(front);
  t.after(() => (front.close(), app.close()));

  assert.equal((await ask(port, '/film/')).body.toString(), 'the app', 'without a film the address is the app’s');
  fs.writeFileSync(path.join(dir, 'film', 'now'), 'one\n');
  assert.equal((await ask(port, '/film')).headers.location, '/film/');
  const page = await ask(port, '/film/');
  assert.match(page.body.toString(), /The film/);
  assert.equal(page.headers['content-security-policy'], POLICY);
  assert.equal(page.headers['set-cookie'], undefined);
  assert.equal(page.headers['cache-control'], 'private, no-cache', 'with no-store Back would begin again at the top');
  assert.equal(page.headers['speculation-rules'], '"/film/rules.json"');
  assert.equal((await ask(port, '/film/rules.json')).headers['content-type'], 'application/speculationrules+json');
  assert.equal((await ask(port, '/film/', { 'if-none-match': page.headers.etag })).status, 304);

  const whole = await ask(port, '/film/cut/start-0123abcd.mp4');
  assert.deepEqual([whole.status, whole.headers['accept-ranges'], whole.body.toString()], [200, 'bytes', '0123456789']);
  assert.match(whole.headers['cache-control'], /immutable/);
  const piece = await ask(port, '/film/cut/start-0123abcd.mp4', { range: 'bytes=2-4' });
  assert.deepEqual([piece.status, piece.headers['content-range'], piece.body.toString()], [206, 'bytes 2-4/10', '234']);
  assert.equal((await ask(port, '/film/cut/start-0123abcd.mp4', { range: 'bytes=10-' })).status, 416);

  for (const out of ['/film/../secret.html', '/film/%2e%2e/%2e%2e/secret.html', '/film/now', '/film/.hidden.html'])
    assert.doesNotMatch((await ask(port, out)).body.toString(), /not yours|one/, out);
  assert.equal((await ask(port, '/film/', {}, 'POST')).body.toString(), 'the app');

  up = false;
  assert.equal((await ask(port, '/film/')).headers['content-security-policy'], POLICY, 'the film goes on while the app changes');
  up = true;

  const as = (email) => signedJwt({ email });
  const looks = { 'cf-access-jwt-assertion': as('looks@x.io'), accept: 'text/html' };
  await ask(port, '/film/', looks);
  await ask(port, '/trade', looks);
  const noted = fs.readFileSync(path.join(dir, 'front-visits.log'), 'utf8').trim().split('\n');
  assert.equal(noted.length, 1, 'somebody who only looks leaves one line in ten minutes');
  assert.equal(JSON.parse(noted[0]).viewer, viewerToken('looks@x.io'));
  assert.ok(!noted[0].includes('@'), 'and never an address');

  const jwt = as('gone@x.io');
  fs.writeFileSync(path.join(dir, 'invited.json'), JSON.stringify({ tokens: {}, revoked: { [viewerToken('gone@x.io')]: '2026-12-26' } }));
  assert.equal((await ask(port, '/film/', { 'cf-access-jwt-assertion': jwt })).status, 403);
});

test('a span of bytes is read as asked, and anything else gets the whole file', () => {
  assert.deepEqual(spanOf('bytes=0-', 10), { first: 0, last: 9 });
  assert.deepEqual(spanOf('bytes=-3', 10), { first: 7, last: 9 });
  assert.deepEqual(spanOf('bytes=5-99', 10), { first: 5, last: 9 });
  assert.equal(spanOf('bytes=0-1,4-5', 10), null);
  assert.equal(spanOf(undefined, 10), null);
  assert.equal(spanOf('bytes=9-2', 10), 'none');
  assert.equal(filmFile(os.tmpdir(), '/filmed'), null);
});
