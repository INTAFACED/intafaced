import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { assertAdminUp } from './admin.mjs';

// The console's keep-alive close racing a reused socket, made certain: this server drops any second request that
// arrives on one socket, as a console that is up does when its 5 s keep-alive close meets a reused socket.
const servers = [];
async function consoleDroppingReusedSockets() {
  const server = http.createServer((req, res) => {
    req.socket.requests = (req.socket.requests ?? 0) + 1;
    if (req.socket.requests > 1) return req.socket.destroy();
    res.end('<html>login</html>'.repeat(2000));
  });
  servers.push(server);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${server.address().port}`;
}
afterEach(() => Promise.all(servers.splice(0).map((s) => new Promise((done) => s.close(done)))));

describe('assertAdminUp', () => {
  it('answers on every probe of a console that is up, never on a socket the last probe left open', async () => {
    const base = await consoleDroppingReusedSockets();
    for (let i = 0; i < 5; i++) await expect(assertAdminUp(base)).resolves.toBeUndefined();
  });

  it('still fails, naming the console and the cause, when nothing answers', async () => {
    const base = await consoleDroppingReusedSockets();
    await new Promise((done) => servers.pop().close(done));
    await expect(assertAdminUp(base)).rejects.toThrow(`The founder console is not answering at ${base}/login (ECONNREFUSED)`);
  });

  it('fails on an answer that is not ok', async () => {
    const server = http.createServer((req, res) => res.writeHead(503).end());
    servers.push(server);
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${server.address().port}`;
    await expect(assertAdminUp(base)).rejects.toThrow(`at ${base}/login (503)`);
  });
});
