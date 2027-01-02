// Catches: a service that is down or hangs and counts as healthy, so that a new version goes live on it, and a healthy one that is taken for dead.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';

const script = new URL('./healthcheck.sh', import.meta.url).pathname;
const asked = async (env) => {
  const one = spawn('bash', [script], { env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
  let words = '';
  one.stderr.on('data', (piece) => (words += piece));
  const [code] = await once(one, 'close');
  return { code, words };
};

test('a service is healthy when it says so at its own port and path, and not when it is ill, silent or gone', async () => {
  const paths = [];
  const server = createServer((req, res) => {
    paths.push(req.url);
    if (req.url === '/silent') return;
    res.writeHead({ '/health': 200, '/moved': 307 }[req.url] ?? 503, { location: '/sign-in' }).end('{"ok":true}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = String(server.address().port);
  try {
    assert.equal((await asked({ HTTP_PORT: port, PORT: '1' })).code, 0);
    assert.equal((await asked({ HEALTHCHECK_PORT: port, HTTP_PORT: '1', HEALTHCHECK_PATH: '/moved' })).code, 0);
    const ill = await asked({ PORT: port, HEALTHCHECK_PATH: '/ill' });
    assert.equal(ill.code, 1);
    assert.match(ill.words, /503/);
    const from = Date.now();
    assert.equal((await asked({ PORT: port, HEALTHCHECK_PATH: '/silent' })).code, 1);
    assert.ok(Date.now() - from < 4_900, 'it says so before compose gives up on the question');
    assert.deepEqual(paths, ['/health', '/moved', '/ill', '/silent']);
  } finally {
    server.closeAllConnections();
    server.close();
  }
  assert.equal((await asked({ PORT: port })).code, 1);
});
