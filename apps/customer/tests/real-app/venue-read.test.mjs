import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { askVenue } from './venue-read.mjs';

// A runner stood still for 10 s, the TEST venue closed its silent connections, and the walk's next read of the account met a closed
// one: `fetch failed`, `read ECONNRESET` (#23028). Real connections, dropped the same way.
let server;
afterEach(() => new Promise((done) => (server ? server.close(done) : done())));

/** A venue that drops the connection of the first `drops` questions; counts what reached it. */
async function venue(drops) {
  const seen = { asked: 0 };
  server = http.createServer((req, res) => {
    seen.asked += 1;
    if (seen.asked <= drops) return req.socket.resetAndDestroy();
    res.setHeader('connection', 'close').end('{"value":"1.5"}');
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const url = `http://127.0.0.1:${server.address().port}/balances`;
  return { seen, post: () => fetch(url, { method: 'POST', body: '{}' }).then((res) => res.json()) };
}

describe('askVenue', () => {
  it('asks a read again when its connection was closed', async () => {
    const { seen, post } = await venue(2);
    await expect(askVenue(post, { read: true })).resolves.toEqual({ value: '1.5' });
    expect(seen.asked).toBe(3);
  });

  it('sends what may change something once, also when its answer got lost', async () => {
    const { seen, post } = await venue(1);
    await expect(askVenue(post, { read: false })).rejects.toMatchObject({ cause: { code: 'ECONNRESET' } });
    expect(seen.asked).toBe(1);
  });

  it('gives up on a venue that keeps closing', async () => {
    const { seen, post } = await venue(99);
    await expect(askVenue(post, { read: true })).rejects.toThrow('fetch failed');
    expect(seen.asked).toBe(3);
  });
});
