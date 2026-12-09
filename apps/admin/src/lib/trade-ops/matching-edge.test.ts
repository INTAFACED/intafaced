import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TradeCtx } from './edge';
import { readMatchingHealth } from './matching-edge';

const fetchMock = vi.fn();
const ctx = {
  session: { userId: 'op-a', accessToken: 'founder-session-token' },
  config: { origin: 'https://admin.example', edgeUrl: 'http://isolated-edge:4000' },
} as TradeCtx;

beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const reply = (status: number, body: unknown) => Response.json(body, { status });

describe('matching health (svc-edge /admin/trade-ops/matching/health)', () => {
  it('carries the engine figures and per-operation latency; a missing one is null, never zero (J-cex-spot-20 #1)', async () => {
    const reading = { count: 2, errors: 0, p50Ms: 5, p99Ms: 10, perMinute: '0.40' };
    fetchMock.mockResolvedValue(
      reply(200, {
        venueHalted: false,
        restingOrders: 7,
        journalRecords: 41,
        markets: 3,
        admissionOpen: true,
        admissionReason: null,
        holdHalted: [],
        metrics: { startedAt: '2026-11-06T10:00:00.000Z', operations: { submit: reading, depth: { ...reading, count: -1 } } },
        asOf: '2026-10-18T01:00:00.000Z',
        ageMs: 12,
      }),
    );
    const out = await readMatchingHealth(ctx);
    expect(out).toMatchObject({
      kind: 'ok',
      data: {
        markets: 3,
        admission: { open: true, reason: null },
        holdHalted: [],
        engineStartedAt: '2026-11-06T10:00:00.000Z',
        operations: { submit: reading, cancel: null, depth: null },
      },
    });
  });
});
