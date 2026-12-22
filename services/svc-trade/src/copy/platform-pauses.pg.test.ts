import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { MemoryApprovalBook, payloadHash } from '../admin/common.js';
import { truncateTradeExceptOrderEvents } from '../orders/order-events.js';
import { ALICE, openTradeDatabase } from '../spot/__tests__/saga-trade-fixture.js';
import { principalFor } from '../spot/testing.js';
import { PlatformPauseDesk, botOrdersHalted, mirrorPausedReason, newBotPausedReason, type PauseOp } from './platform-pauses.js';

const ASKS = '33333333-3333-4333-8333-333333333333';
const CONFIRMS = '44444444-4444-4444-8444-444444444444';
const MARKET = '55555555-5555-4555-8555-555555555555';
const founder = (id: string) => principalFor(id, ['admin:read', 'admin:write']);

let db: TestDatabase | undefined;
let stop: () => Promise<void> = async () => undefined;
beforeAll(async () => {
  const opened = await openTradeDatabase();
  db = opened.db;
  stop = opened.stop;
}, 120_000);
afterAll(async () => {
  await db?.drop();
  await stop();
}, 30_000);
beforeEach(async () => {
  await truncateTradeExceptOrderEvents(db!.sql);
});

const now = () => new Date('2026-12-22T00:00:00.000Z');

function harness() {
  const approvals = new MemoryApprovalBook();
  const desk = new PlatformPauseDesk({
    sql: db!.sql,
    approvals,
    now,
    leaderUserIdByRef: async (ref) => (ref === 'ldr_test' ? ALICE : null),
    marketIdBySymbol: async (symbol) => (symbol === 'ETH/USDT' ? MARKET : null),
  });
  let asked = 0;
  const ask = async (op: PauseOp, kind: 'lead' | 'bot_type' | 'symbol', value: string, approverId = CONFIRMS) => {
    asked += 1;
    const requestId = `66666666-6666-4666-8666-${String(asked).padStart(12, '0')}`;
    const approvalId = `approval-${asked}`;
    const actionType = op === 'pause' ? 'trade.copy_bots_pause' : 'trade.copy_bots_resume';
    approvals.put({
      approvalId,
      actionType,
      targetService: 'svc-trade',
      targetId: requestId,
      expectedVersion: op === 'pause' ? 'running' : 'paused',
      payloadHash: payloadHash({ actionType, requestId, op, scopeKind: kind, scopeValue: value }),
      requesterId: approverId === ASKS ? CONFIRMS : ASKS,
      approverId,
    });
    await desk.propose(founder(ASKS), { requestId, op, scope: { kind, value }, approvalId });
    return requestId;
  };
  return { desk, ask };
}

describe('the platform pause for copying and bots', () => {
  // Catches: one founder pausing or resuming alone; both comparisons are plain code that no type or schema holds.
  it('takes two founders to pause and to resume, and a refused try changes nothing', async () => {
    const { desk, ask } = harness();
    const first = await ask('pause', 'symbol', 'ETH/USDT');
    await expect(desk.confirm(founder(ASKS), { requestId: first, operationId: 'op-1' })).rejects.toMatchObject({
      code: 'approval_mismatch',
    });
    const own = await ask('pause', 'symbol', 'ETH/USDT', ASKS);
    await expect(desk.confirm(founder(CONFIRMS), { requestId: own, operationId: 'op-2' })).rejects.toMatchObject({
      code: 'approval_mismatch',
    });
    await expect(desk.confirm(principalFor(CONFIRMS, ['trade:write']), { requestId: first, operationId: 'op-3' })).rejects.toThrow();
    expect(await desk.publicPauses()).toEqual({ leads: [], botTypes: [], symbols: [] });

    expect((await desk.confirm(founder(CONFIRMS), { requestId: first, operationId: 'op-4' })).status).toBe('applied');
    const resume = await ask('resume', 'symbol', 'ETH/USDT');
    await expect(desk.confirm(founder(ASKS), { requestId: resume, operationId: 'op-5' })).rejects.toMatchObject({
      code: 'approval_mismatch',
    });
    expect((await desk.publicPauses()).symbols).toEqual(['ETH/USDT']);
    await desk.confirm(founder(CONFIRMS), { requestId: resume, operationId: 'op-6' });
    expect((await desk.publicPauses()).symbols).toEqual([]);
  });

  // Catches: a confirmed pause that copying and bots don't see; the reason functions read only this snapshot.
  it('stops copying and bots for the lead, the bot type and the symbol it names, and nothing else', async () => {
    const { desk, ask } = harness();
    for (const [kind, value] of [
      ['lead', 'ldr_test'],
      ['bot_type', 'grid'],
      ['symbol', 'ETH/USDT'],
    ] as const) {
      await desk.confirm(founder(CONFIRMS), { requestId: await ask('pause', kind, value), operationId: `op-${kind}` });
    }
    const paused = await desk.snapshot();
    expect(mirrorPausedReason(paused, ALICE, 'other-market')).toContain('this lead');
    expect(mirrorPausedReason(paused, 'someone-else', MARKET)).toContain('ETH/USDT');
    expect(mirrorPausedReason(paused, 'someone-else', 'other-market', 'BTC/USDT')).toBeNull();
    expect(newBotPausedReason(paused, 'grid', 'BTC/USDT')).toContain('grid');
    expect(newBotPausedReason(paused, 'twap', 'ETH-USDT')).toContain('ETH-USDT');
    expect(newBotPausedReason(paused, 'twap', 'BTC/USDT')).toBeNull();
    expect(botOrdersHalted(paused, 'BTC/USDT', MARKET)).toBe(true);
    expect(botOrdersHalted(paused, 'BTC/USDT', 'other-market')).toBe(false);
  });
});
