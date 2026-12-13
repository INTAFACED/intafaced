import { type IncomingHttpHeaders, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { cancelKillParentMatching } from './oms-kill-parent-matching.js';

const CHILD = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SERVICE_SECRET = 'a'.repeat(32);

type Recorded = { method: string; url: string; body: string; headers: IncomingHttpHeaders };
let server: Server | undefined;
const recorded: Recorded[] = [];

afterEach(async () => {
  recorded.length = 0;
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
});

describe('cancelKillParentMatching — unknown ≠ killed', () => {
  it('marketId "." or ".." refuses missing_market and does not fetch', async () => {
    const calls: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ cancelled: true, sequence: 1 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    const matchingUrl = 'http://matching.test';

    for (const marketId of ['..', '.', ' .. ', ' . ']) {
      calls.length = 0;
      const out = await cancelKillParentMatching({
        matchingUrl,
        internalServiceSecret: SERVICE_SECRET,
        fetch: fetchFn,
        children: [{ marketId, orderId: CHILD }],
      });
      expect(out).toMatchObject({ ok: false, reason: 'missing_market' });
      expect(calls).toEqual([]);
    }

    calls.length = 0;
    const out = await cancelKillParentMatching({
      matchingUrl,
      internalServiceSecret: SERVICE_SECRET,
      fetch: fetchFn,
      children: [{ marketId: 'BTC-USDT', orderId: CHILD }],
    });
    expect(calls).toEqual([`${matchingUrl}/markets/BTC-USDT/orders/${CHILD}`]);
    expect(out).toMatchObject({
      ok: true,
      killed: true,
      children: [{ clientOrderId: CHILD, venueId: 'BTC-USDT', outcome: 'stopped', status: 'canceled' }],
    });
  });
});
