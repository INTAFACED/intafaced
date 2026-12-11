import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { signedOutRead } from '../../apps/customer/tests/real-app/stack.mjs';

async function serverDropping(t, drop, answer = (res) => res.end(JSON.stringify({ ok: true }))) {
  const server = http.createServer((req, res) => {
    if (drop > 0) {
      drop -= 1;
      return req.socket.destroy();
    }
    answer(res);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise((done) => server.close(done)));
  return `http://127.0.0.1:${server.address().port}/`;
}
const socketClosed = (error) => error?.cause?.code === 'UND_ERR_SOCKET';

test('a signed-out read whose socket closes before any answer is sent once more, and answers', async (t) => {
  assert.deepEqual(await signedOutRead(await serverDropping(t, 1)), { status: 200, body: { ok: true } });
});

test('it is sent once more, never twice: a second closed socket fails the read', async (t) => {
  await assert.rejects(signedOutRead(await serverDropping(t, 2)), socketClosed);
});

test('a reply that is not JSON reads as a null body, with its status', async (t) => {
  assert.deepEqual(await signedOutRead(await serverDropping(t, 0, (res) => res.writeHead(404).end('not found'))), {
    status: 404,
    body: null,
  });
});

test('a server that is down fails the read with its cause, never sent again', async () => {
  const server = http.createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  await assert.rejects(signedOutRead(`http://127.0.0.1:${port}/`), (error) => error?.cause?.code === 'ECONNREFUSED');
});
