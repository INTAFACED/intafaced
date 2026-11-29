/**
 * Unit card — private REST margin-call door does not invent a grace clock
 * 1. Promise: GET /positions/:id/margin-call sends the presenter body as-is
 * 2. Break: route maps graceExpiresAt or retryAfter onto the 200
 * 3. Done bar: every call shape comes back exactly as given; no reply carries a grace or retry clock
 * 4. Class N
 * 5. Paths: svc-trade/src/private-rest.ts
 * 6. RED: graceExpiresAt: on the GET margin-call handler
 * 7. Collision: none — #1924 pins transport; #1928 pins index.ts host
 */

import { describe, expect, it } from 'vitest';
import { DOOR_USER_ID, doorHeaders, privateRestDoor } from './testing/doors.js';
import { memoryMarginCallStore, presentMarginCallWire, type MarginCallWire } from './margin-call-transport.js';

const POSITION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function getMarginCall(call: MarginCallWire | null) {
  const seen: string[] = [];
  const app = await privateRestDoor({
    getOpenMarginCall: async (principal, positionId) => {
      seen.push(`${principal.userId}:${positionId}`);
      return call;
    },
  });
  const res = await app.inject({ method: 'GET', url: `/api/v1/positions/${POSITION}/margin-call`, headers: doorHeaders() });
  await app.close();
  return { res, seen };
}

describe('private REST margin-call door does not invent grace', () => {
  it('does not mention graceExpiresAt', async () => {
    const row = await memoryMarginCallStore().recordDelivered({
      positionId: POSITION,
      userId: DOOR_USER_ID,
      marketId: 'BTC-PERP',
      healthBps: 11_000,
      at: new Date('2026-09-03T00:00:00.000Z'),
    });
    const { res, seen } = await getMarginCall(presentMarginCallWire(row));
    expect(res.statusCode).toBe(200);
    expect(seen).toEqual([`${DOOR_USER_ID}:${POSITION}`]);
    expect(res.json()).not.toHaveProperty('graceExpiresAt');
    expect(res.body).not.toMatch(/grace/i);
    // No call open: an honest 404, never an invented timer.
    const none = await getMarginCall(null);
    expect(none.res.statusCode).toBe(404);
    expect(none.res.json()).toMatchObject({ error: 'trade.margin_call_not_found' });
  });

  it('200 sends the host call body without wrapping extras', async () => {
    const call: MarginCallWire = {
      positionId: POSITION,
      userId: DOOR_USER_ID,
      marketId: 'BTC-PERP',
      sequence: 2,
      healthBps: 10_500,
      calledAt: '2026-09-03T00:00:00.000Z',
      deliveredAt: '2026-09-03T00:00:05.000Z',
      delivered: true,
    };
    const { res } = await getMarginCall(call);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(call);
  });
});

describe('the margin-call door maps nothing onto the call, whatever the call holds', () => {
  it('every call shape comes back exactly as the host gave it, and no reply carries a grace or retry clock', async () => {
    const base: MarginCallWire = {
      positionId: POSITION,
      userId: DOOR_USER_ID,
      marketId: 'BTC-PERP',
      sequence: 1,
      healthBps: 11_000,
      calledAt: '2026-09-03T00:00:00.000Z',
      deliveredAt: '2026-09-03T00:00:00.000Z',
      delivered: true,
    };
    const shapes: MarginCallWire[] = [
      base,
      { ...base, sequence: 7, healthBps: 10_001, deliveredAt: '2026-09-03T00:00:01.000Z' },
      { ...base, marketId: 'ETH-PERP', healthBps: 0, calledAt: '2026-09-04T12:00:00.000Z' },
    ];
    for (const call of shapes) {
      const { res } = await getMarginCall(call);
      expect(res.statusCode, JSON.stringify(call)).toBe(200);
      expect(res.json(), JSON.stringify(call)).toEqual(call);
      expect(Object.keys(res.json()).sort()).toEqual(Object.keys(call).sort());
      expect(res.headers['retry-after']).toBeUndefined();
      expect(res.body).not.toMatch(/grace|retryAfter/i);
    }
    const none = await getMarginCall(null);
    expect(none.res.headers['retry-after']).toBeUndefined();
    expect(none.res.body).not.toMatch(/grace|retryAfter/i);
  });
});
