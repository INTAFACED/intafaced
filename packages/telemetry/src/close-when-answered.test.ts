import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { closeWhenAnswered, openWrites } from './close-when-answered.js';

const agent = new http.Agent({ keepAlive: true });
let server: http.Server | undefined;

afterEach(() => {
  agent.destroy();
  server?.closeAllConnections();
});

/** A service that is answering one question, on a connection its caller keeps, when it is told to stop. */
async function busyService() {
  let answer = () => {};
  const asked = new Promise<void>((resolve) => {
    server = http.createServer((_req, res) => {
      answer = () => res.end('sent once');
      resolve();
    });
  });
  const mine = server!;
  mine.keepAliveTimeout = 72_000;
  await new Promise<void>((resolve) => mine.listen(0, '127.0.0.1', resolve));
  const reply = new Promise<string>((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port: (mine.address() as AddressInfo).port, agent }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (part: string) => (text += part));
        res.on('end', () => resolve(text));
      })
      .on('error', reject);
  });
  await asked;
  const app = { server: mine, close: () => new Promise<void>((resolve) => mine.close(() => resolve())) };
  return { app, reply, answer: () => answer() };
}

describe('closeWhenAnswered', () => {
  it('answers what it was asked and then ends, though the caller keeps the connection', async () => {
    const { app, reply, answer } = await busyService();
    const closing = closeWhenAnswered(app, 5);
    answer();
    expect(await reply).toBe('sent once');
    // On a plain close() this never comes: the kept connection holds it for 72 seconds.
    await closing;
    expect(app.server.listening).toBe(false);
  });

  // Catches: the beta's door shut for 15.9 seconds, because somebody's long read was still open: the old service was killed only after ten.
  it('waits for an order however long it takes, and for a read only a moment', async () => {
    const { app, reply } = await busyService();
    const cut = reply.catch((error: NodeJS.ErrnoException) => error.code);
    let looked = () => {};
    const thirdLook = new Promise<void>((resolve) => (looked = resolve));
    let open = 1;
    let ended = false;
    let left = 3;
    const closing = closeWhenAnswered(app, 5, {
      waitMs: 20,
      // Only asked once the time for reads is over: the order still counts at the third look.
      writes: () => {
        if (--left === 0) looked();
        return open;
      },
    }).then(() => (ended = true));
    await thirdLook;
    expect(ended).toBe(false);
    open = 0;
    await closing;
    expect(await cut).toBe('ECONNRESET');
  });

  it('counts an order until its answer is out, and never a read', async () => {
    const writes = openWrites();
    const counted: number[] = [];
    let answered = () => {};
    const service = http.createServer((req, res) => {
      writes.heard(req.method!, res);
      counted.push(writes.count());
      res.once('close', () => setImmediate(answered));
      res.end();
    });
    server = service;
    await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
    for (const method of ['GET', 'POST', 'HEAD']) {
      const done = new Promise<void>((resolve) => (answered = resolve));
      const { port } = service.address() as AddressInfo;
      await new Promise<void>((resolve, reject) => {
        http
          .request({ host: '127.0.0.1', port, method, agent }, (res) => res.resume().on('end', () => resolve()))
          .on('error', reject)
          .end();
      });
      await done;
      expect(writes.count()).toBe(0);
    }
    expect(counted).toEqual([0, 1, 0]);
  });
});
