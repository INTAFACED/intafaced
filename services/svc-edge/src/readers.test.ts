import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { fromReaders } from './readers.js';

const TOGETHER = {
  method: 'GET',
  path: '/api/v1/together',
  search: '?ask=/api/v1/venue/positions',
  headers: { 'x-intafaced-principal': 'TEST' },
};
const open: { close: () => unknown }[] = [];
afterEach(() => void open.splice(0).forEach((server) => server.close()));

async function readers(status: number) {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(`${req.method} ${req.url} ${req.headers['x-intafaced-principal']}`);
    res.writeHead(status, { 'content-type': 'application/json' }).end('{"answers":[]}');
  });
  await new Promise<void>((yes) => server.listen(0, '127.0.0.1', yes));
  open.push(server);
  return { asked, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe('the processes that only read', () => {
  it('answer the one question that is for them, with who asks', async () => {
    const { asked, url } = await readers(200);
    expect(await (await fromReaders(url, TOGETHER))?.json()).toEqual({ answers: [] });
    expect(asked).toEqual(['GET /api/v1/together?ask=/api/v1/venue/positions TEST']);
  });

  // Catches: an order, or a read that leaves something behind, sent to a process of which several run.
  it('are never asked anything else', async () => {
    const { asked, url } = await readers(200);
    for (const other of [
      { ...TOGETHER, method: 'POST' },
      { ...TOGETHER, path: '/api/v1/venue/submit', method: 'POST' },
      { ...TOGETHER, path: '/api/v1/venue/orders' },
      { ...TOGETHER, path: '/api/v1/together/more' },
    ])
      expect(await fromReaders(url, other)).toBeNull();
    expect(asked).toEqual([]);
  });

  it('leave it to the whole service when they send it on, break or are gone', async () => {
    for (const status of [421, 500, 503]) expect(await fromReaders((await readers(status)).url, TOGETHER)).toBeNull();
    const gone = await readers(200);
    open.splice(0).forEach((server) => server.close());
    expect(await fromReaders(gone.url, TOGETHER)).toBeNull();
    expect(await fromReaders(undefined, TOGETHER)).toBeNull();
  });

  // A refusal is an answer: the person signed out, and the whole service would say the same.
  it('refuse a stranger themselves', async () => {
    expect((await fromReaders((await readers(401)).url, TOGETHER))?.status).toBe(401);
  });
});
