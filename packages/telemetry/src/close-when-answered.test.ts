import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { closeWhenAnswered } from './close-when-answered.js';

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
});
