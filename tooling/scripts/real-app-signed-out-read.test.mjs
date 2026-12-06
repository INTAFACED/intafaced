// A real-app journey's signed-out read answers from a server that is up, even when the kept-alive socket it went out on
// had been closed meanwhile (apps/customer/tests/real-app/stack.mjs `signedOutRead`). J-more-catalogue-02 #2 read
// "fetch failed ... SocketError: other side closed" from the customer app's server on main, then passed on its retry
// (#13934, run 47580386882).
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { signedOutRead } from '../../apps/customer/tests/real-app/stack.mjs';

// The race made certain: the server closes the socket of each of the next `drop` requests before any answer, as a
// server's keep-alive close does when it meets a reused socket; every later request is answered.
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

test('a plain fetch whose socket closes before any answer fails as the step did', async (t) => {
  await assert.rejects(fetch(await serverDropping(t, 1)), socketClosed);
});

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
