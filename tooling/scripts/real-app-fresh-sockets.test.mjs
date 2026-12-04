// A real-app journey's next request after a stack tool opens its own socket (apps/customer/tests/real-app/stack.mjs
// `tool`). The server here closes idle sockets as Edge does, only sooner: J-cex-spot-04 #6 read "other side closed" from an
// Edge that was up, after svc-trade restarts had blocked its worker (#13210).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ROOT, tool } from '../../apps/customer/tests/real-app/stack.mjs';

// A process of its own, so it closes the idle socket while this one is blocked.
const SERVER = `
  const s = require('node:http').createServer((rq, rs) => rs.end('ok'));
  s.keepAliveTimeout = 3000;
  s.listen(0, '127.0.0.1', () => console.log(s.address().port));
`;

test('a request sent right after a stack tool never goes out on a socket the server closed meanwhile', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fresh-sockets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const slow = path.join(dir, 'slow.mjs');
  // Longer than the server keeps an idle socket (Node closes it up to 1 s after its timeout).
  fs.writeFileSync(slow, 'await new Promise((done) => setTimeout(done, 5000));');
  const script = path.relative(path.join(ROOT, 'tooling/scripts'), slow);

  const server = spawn(process.execPath, ['-e', SERVER], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => server.kill());
  const [port] = await once(server.stdout, 'data');
  const ask = async () => (await fetch(`http://127.0.0.1:${Number(port)}/`)).text();

  await ask();
  // The journey goes on from an I/O event (its browser answering): the closed socket is then read only after the request.
  const io = spawn(process.execPath, ['-e', 'console.log(1)'], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((done) => io.stdout.once('data', done));
  tool(script);
  assert.equal(await ask(), 'ok');
});
