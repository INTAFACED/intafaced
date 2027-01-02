import http from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { runningVenue } from './venue.js';

let server: http.Server | null = null;
afterEach(() => void server?.close());

// Catches: a run that stops halfway because the venue had no room for one question, and an order that goes out twice because its answer said "later".
it('asks again when the venue has no room now, and never sends a second time', async () => {
  const asked: string[] = [];
  const lanes: unknown[] = [];
  const full = { refusal: { venueId: 'x', code: 'venue_down', detail: 'not sent: spent for 34 s more', retryAfterSeconds: 34 } };
  server = http.createServer((req, res) => {
    const path = req.url ?? '';
    asked.push(path);
    lanes.push(req.headers['x-venue-lane']);
    const isFull = path === '/submit' || asked.filter((one) => one === path).length === 1;
    const about = path === '/venue' ? { venue: { id: 'x' } } : { real: false };
    res.writeHead(path !== '/venue' && isFull ? 422 : 200).end(JSON.stringify(path !== '/venue' && isFull ? full : about));
  });
  await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
  const at = server.address();
  const waits: number[] = [];
  const venue = await runningVenue(`http://127.0.0.1:${typeof at === 'object' ? at?.port : ''}`, async (ms) => void waits.push(ms));
  expect(await venue.realMoney()).toEqual({ real: false });
  const order = `0x${'1'.repeat(32)}`;
  expect(await venue.realMoney(order)).toEqual({ real: false });
  expect(waits).toEqual([35_000, 35_000]);
  await expect(venue.submit({ intent: { kind: 'revoke_agent' } } as never, {} as never)).rejects.toThrow('spent for 34 s more');
  expect(asked).toEqual(['/venue', '/real-money', '/real-money', `/real-money/${order}`, `/real-money/${order}`, '/submit']);
  expect(lanes).toEqual(['order', 'order', 'order', 'order', 'order', 'exit']);
});
