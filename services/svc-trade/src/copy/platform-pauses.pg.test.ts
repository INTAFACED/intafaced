import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { MemoryApprovalBook, payloadHash } from '../admin/common.js';
import { ALICE, MARKET_ID, openTradeDatabase, truncateTradeExceptOrderEvents } from '../spot/__tests__/saga-trade-fixture.js';
import { principalFor } from '../spot/testing.js';
import { PlatformPauseDesk, mirrorPausedReason, newBotPausedReason, type PauseOp, type PauseScopeInput } from './platform-pauses.js';

const FOUNDER_A = '33333333-3333-4333-8333-333333333333';
const FOUNDER_B = '44444444-4444-4444-8444-444444444444';
const founder = (id: string) => principalFor(id, ['admin:read', 'admin:write']);

let db: TestDatabase | undefined;
let stop: () => Promise<void> = async () => undefined;
const sql = () => {
  if (!db) throw new Error('database not ready');
  return db.sql;
};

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
  await truncateTradeExceptOrderEvents(sql());
});

let requests = 0;
function harness(now = () => new Date('2026-12-22T12:00:00.000Z')) {
  const approvals = new MemoryApprovalBook();
  const desk = new PlatformPauseDesk({
    sql: sql(),
    approvals,
    now,
    leaderUserIdByRef: async (ref) => (ref === 'ldr_test' ? ALICE : null),
    marketIdBySymbol: async (symbol) => (symbol === 'BTC/USDT' ? MARKET_ID : null),
  });
  async function ask(op: PauseOp, scope: PauseScopeInput, approverId = FOUNDER_B, requesterId = FOUNDER_A) {
    requests += 1;
    const requestId = `d7000000-0000-4000-8000-${String(requests).padStart(12, '0')}`;
    const actionType = op === 'pause' ? 'trade.copy_bots_pause' : 'trade.copy_bots_resume';
    approvals.put({
      approvalId: `approval-${requests}`,
      actionType,
      targetService: 'svc-trade',
      targetId: requestId,
      expectedVersion: op === 'pause' ? 'running' : 'paused',
      payloadHash: payloadHash({ actionType, requestId, op, scopeKind: scope.kind, scopeValue: scope.value }),
      requesterId,
      approverId,
    });
    await desk.propose(founder(FOUNDER_A), { requestId, op, scope, approvalId: `approval-${requests}` });
    return requestId;
  }
  const confirm = (who: string, requestId: string) => desk.confirm(founder(who), { requestId, operationId: `confirm:${requestId}` });
  return { desk, ask, confirm };
}

const audits = async () => (await sql()<Array<{ kind: string }>>`SELECT kind FROM trade.operator_audit ORDER BY kind`).map((r) => r.kind);

describe('the platform pause of copying and bots takes two founders', () => {
  // Catches: a dropped second-founder check, or a pause that is stored but stops nothing; copy-answer-order.test.ts only reads the public list.
  it('refuses the founder who asked, then stops exactly the scopes a second founder confirms', async () => {
    const { desk, ask, confirm } = harness();
    const scopes: PauseScopeInput[] = [
      { kind: 'lead', value: 'ldr_test' },
      { kind: 'bot_type', value: 'grid' },
      { kind: 'symbol', value: 'BTC/USDT' },
    ];
    const requestIds = [];
    for (const scope of scopes) requestIds.push(await ask('pause', scope));
    for (const id of requestIds) await expect(confirm(FOUNDER_A, id)).rejects.toMatchObject({ code: 'approval_mismatch' });
    const none = await desk.snapshot();
    expect([mirrorPausedReason(none, ALICE, MARKET_ID), newBotPausedReason(none, 'grid', 'BTC/USDT', MARKET_ID)]).toEqual([null, null]);

    for (const id of requestIds) expect(await confirm(FOUNDER_B, id)).toMatchObject({ status: 'applied', confirmedBy: FOUNDER_B });
    for (const id of requestIds) await confirm(FOUNDER_B, id);
    expect(await audits()).toEqual(['copy_bots.pause', 'copy_bots.pause', 'copy_bots.pause']);

    const on = await desk.snapshot();
    expect(mirrorPausedReason(on, ALICE, 'another-market', 'ETH/USDT')).toContain('Copying this lead is paused');
    expect(mirrorPausedReason(on, 'another-lead', MARKET_ID)).toContain('Copying on BTC/USDT is paused');
    expect(mirrorPausedReason(on, 'another-lead', 'another-market', 'ETH/USDT')).toBeNull();
    expect(newBotPausedReason(on, 'grid', 'ETH/USDT')).toContain('New grid bots are paused');
    expect(newBotPausedReason(on, 'twap', 'BTC/USDT')).toContain('Bots on BTC/USDT are paused');
    expect(newBotPausedReason(on, 'twap', 'ETH/USDT')).toBeNull();
  });

  // Catches: an approval the asker gave themselves passing as the second founder's.
  it('refuses an approval given by the founder who asked, and pauses nothing', async () => {
    const { desk, ask, confirm } = harness();
    const id = await ask('pause', { kind: 'bot_type', value: 'grid' }, FOUNDER_A, FOUNDER_B);
    await expect(confirm(FOUNDER_B, id)).rejects.toMatchObject({ code: 'approval_mismatch' });
    expect((await desk.snapshot()).botTypes.size).toBe(0);
    expect(await audits()).toEqual([]);
  });

  // Catches: one founder lifting a pause alone, or a resume that lifts more than its own scope.
  it('a resume takes two founders too, and lifts only its own scope', async () => {
    const { desk, ask, confirm } = harness();
    for (const value of ['grid', 'twap']) await confirm(FOUNDER_B, await ask('pause', { kind: 'bot_type', value }));
    const id = await ask('resume', { kind: 'bot_type', value: 'grid' });
    await expect(confirm(FOUNDER_A, id)).rejects.toMatchObject({ code: 'approval_mismatch' });
    expect([...(await desk.snapshot()).botTypes].sort()).toEqual(['grid', 'twap']);
    await confirm(FOUNDER_B, id);
    expect([...(await desk.snapshot()).botTypes]).toEqual(['twap']);
  });

  // Catches: a schedule that counts the time its market stood paused, and then sends what it missed at once.
  it('tells how long a symbol stood paused between two moments, over several pauses and an open one', async () => {
    let minute = 0;
    const at = (m: number) => new Date(Date.parse('2026-12-22T12:00:00.000Z') + m * 60_000);
    const { desk, ask, confirm } = harness(() => at(minute));
    const change = async (op: PauseOp, m: number) => {
      minute = m;
      await confirm(FOUNDER_B, await ask(op, { kind: 'symbol', value: 'BTC/USDT' }));
    };
    await change('pause', 10);
    await change('resume', 15);
    await change('pause', 30);
    const minutes = async (symbol: string, from: number, until: number) =>
      (await desk.symbolPausedMs(symbol, at(from), at(until))) / 60_000;
    expect(await minutes('BTC-USDT', 0, 40)).toBe(15);
    expect(await minutes('BTC-USDT', 12, 20)).toBe(3);
    expect(await minutes('BTC-USDT', 16, 29)).toBe(0);
    expect(await minutes('ETH-USDT', 0, 40)).toBe(0);
  });
});
