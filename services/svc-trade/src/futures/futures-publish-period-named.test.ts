/**
 * Unit card — funding publish refuses an unnamed period (no 8h clock bucket)
 * 1. Promise: periodId or periodStartIso is required; never derived from asOfMs
 * 2. Break: mint periodId from Date.now() or 8h millis
 * 3. Done bar: unnamed period is 400; the stored period is the publisher's, whatever the clock says
 * 4. Class N
 * 5. Paths: svc-trade/src/futures/internal-funding-rate.ts
 * 6. RED: periodId = new Date(asOfMs).toISOString()
 * 7. Collision: none — internal-funding-rate.test.ts covers the door at large; this drives every way a period is named
 */

import Fastify from 'fastify';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import { describe, expect, it } from 'vitest';
import { MemoryApprovalBook, payloadHash } from '../admin/common.js';
import { registerInternalFundingRate } from './internal-funding-rate.js';
import type { FundingRateEntry } from './funding-rate-source.js';

const SECRET = 'test-internal-secret-for-trade-funding-period';
const PATH = '/internal/futures/funding-rate';
const EIGHT_HOURS = 8 * 3_600_000;
const T0 = Date.parse('2026-08-08T00:00:00.000Z');

/** The door at clock `nowMs`, with its rate book and approval book. Test-only bound: allows 0.0001. */
async function door(nowMs: number) {
  const published: FundingRateEntry[] = [];
  const approvals = new MemoryApprovalBook();
  const app = Fastify();
  registerInternalFundingRate(app, {
    internalSecret: SECRET,
    publishFundingRate: (e) => published.push(e),
    maxAbsRate: '1',
    now: () => nowMs,
    approvals,
  });
  await app.ready();
  let seq = 0;
  /** Publish `body`, with two bound four-eyes approvals for the period the door is expected to store. */
  const publish = async (body: Record<string, unknown>, expectedPeriod: string) => {
    const ids = [`apr-${nowMs}-${++seq}`, `apr-${nowMs}-${++seq}`];
    for (const [i, approvalId] of ids.entries()) {
      approvals.put({
        approvalId,
        actionType: 'trade.funding_rate.publish',
        targetService: 'svc-trade',
        targetId: String(body.marketId),
        expectedVersion: expectedPeriod,
        payloadHash: payloadHash({
          actionType: 'trade.funding_rate.publish',
          marketId: body.marketId,
          periodId: expectedPeriod,
          rate: body.rate,
          markPrice: null,
        }),
        requesterId: 'requester-1',
        approverId: `approver-${i + 2}`,
        operationId: `op-${approvalId}`,
      });
    }
    const raw = JSON.stringify({ ...body, approvals: ids.map((approvalId) => ({ approvalId, operationId: `op-${approvalId}` })) });
    return app.inject({
      method: 'POST',
      url: PATH,
      headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-oracle', SECRET, raw) },
      payload: raw,
    });
  };
  return { app, published, publish };
}

describe('funding publish does not invent a period from the clock', () => {
  it('refuses when periodId and periodStartIso are both missing', async () => {
    const { app, published, publish } = await door(T0);
    for (const unnamed of [{}, { periodId: '' }, { periodStartIso: '   ' }, { periodId: ' ', periodStartIso: '' }]) {
      const res = await publish({ marketId: 'm1', rate: '0.0001', ...unnamed }, 'm1:none');
      expect(res.statusCode, JSON.stringify(unnamed)).toBe(400);
      expect(res.json()).toMatchObject({ error: 'trade.funding_rate_publish_invalid' });
      expect(res.json().message).toMatch(/periodId or periodStartIso is required/);
    }
    expect(published).toEqual([]);
    await app.close();
  });

  it('does not pin an 8h period identity: the stored period and its end are the publisher’s, at any clock', async () => {
    for (const nowMs of [T0, T0 + EIGHT_HOURS, T0 + EIGHT_HOURS + 1]) {
      const { app, published, publish } = await door(nowMs);
      // A named id is stored as named; an asOf eight hours on does not move it.
      const named = await publish({ marketId: 'm1', rate: '0.0001', periodId: 'm1:p7', asOfMs: nowMs - EIGHT_HOURS }, 'm1:p7');
      expect(named.statusCode).toBe(200);
      // A start instant is the identity, canonicalised; no end is made up from it.
      const started = await publish(
        { marketId: 'm2', rate: '0.0001', periodStartIso: '2026-08-07T13:00:00+00:00' },
        'm2:2026-08-07T13:00:00.000Z',
      );
      expect(started.statusCode).toBe(200);
      expect(published.map(({ periodId, periodEndIso }) => ({ periodId, periodEndIso }))).toEqual([
        { periodId: 'm1:p7', periodEndIso: undefined },
        { periodId: 'm2:2026-08-07T13:00:00.000Z', periodEndIso: undefined },
      ]);
      // An end the publisher sends is the end stored, whatever length the period is.
      const ended = await publish({ marketId: 'm3', rate: '0.0001', periodId: 'm3:p1', periodEndIso: '2026-08-08T01:30:00Z' }, 'm3:p1');
      expect(ended.statusCode).toBe(200);
      expect(published[2]).toMatchObject({ periodId: 'm3:p1', periodEndIso: '2026-08-08T01:30:00.000Z' });
      await app.close();
    }
  });
});
