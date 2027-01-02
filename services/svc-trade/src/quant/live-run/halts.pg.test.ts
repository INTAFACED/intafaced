import { createTradeDatabase } from '../../trade-database.testkit.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { MemoryApprovalBook, payloadHash } from '../../admin/common.js';
import { ALICE, BOB, truncateTradeExceptOrderEvents } from '../../spot/__tests__/saga-trade-fixture.js';
import { principalFor } from '../../spot/testing.js';
import { StrategyHaltDesk, type HaltOp } from './halts.js';
import type { ByItself } from '../../venue/by-itself.js';
import { SqlLiveRunStore } from './sql-store.js';
import type { LiveRunState } from './store.js';

const FOUNDER_A = '33333333-3333-4333-8333-333333333333';
const FOUNDER_B = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-22T12:00:00.000Z');
const REASON = 'TEST venue misprices BTC';
const founder = (id: string) => principalFor(id, ['admin:read', 'admin:write']);

let db: TestDatabase | undefined;
const sql = () => {
  if (!db) throw new Error('database not ready');
  return db.sql;
};

beforeAll(async () => {
  db = await createTradeDatabase();
}, 120_000);
afterAll(async () => {
  await db?.drop();
}, 30_000);
beforeEach(async () => {
  await truncateTradeExceptOrderEvents(sql());
  runs = 0;
});

let runs = 0;
async function run(userId: string, strategyId: string, state: LiveRunState) {
  runs += 1;
  const address = (n: number) => `0x${String(n).padStart(40, '0')}`;
  const over = state === 'stopped';
  await new SqlLiveRunStore(sql()).insertOnce({
    userId,
    runId: `a7000000-0000-4000-8000-${String(runs).padStart(12, '0')}`,
    strategyId,
    strategyVersion: 1,
    strategyName: `TEST ${strategyId}`,
    venueId: 'test-venue',
    region: 'DE',
    owner: address(1),
    subAccount: address(2),
    agentAddress: address(100 + runs),
    asset: 'USDC',
    cap: parseAmount('2000'),
    plan: [{ side: 'buy', symbol: 'BTC-PERP', qty: parseAmount('0.01') }],
    restartAttempts: 1,
    statePolicy: 'keep',
    liveControl: true,
    state,
    endReason: over ? 'user_stop' : null,
    permission: 'active',
    permissionUntil: null,
    permissionNo: 0,
    restarts: 0,
    nextSeq: 1,
    strategyState: { ticks: 0 },
    heartbeatAt: NOW,
    createdAt: NOW,
    startedAt: NOW,
    stoppedAt: over ? NOW : null,
    stopSeq: null,
  });
}

let requests = 0;
function harness(byItself: Pick<ByItself, 'off'> | null = null) {
  const approvals = new MemoryApprovalBook();
  const desk = new StrategyHaltDesk({ sql: sql(), approvals, byItself, now: () => NOW });
  const ACTION = {
    halt_all: 'trade.quant_live_halt_all',
    restore: 'trade.quant_live_restore',
    restore_all: 'trade.quant_live_restore_all',
  };
  async function ask(op: HaltOp, haltId: string | null = null, approverId = FOUNDER_B, requesterId = FOUNDER_A) {
    requests += 1;
    const requestId = `b7000000-0000-4000-8000-${String(requests).padStart(12, '0')}`;
    approvals.put({
      approvalId: `approval-${requests}`,
      actionType: ACTION[op],
      targetService: 'svc-trade',
      targetId: requestId,
      expectedVersion: op === 'halt_all' ? 'running' : op === 'restore' ? `halt:${haltId}` : 'halted',
      payloadHash: payloadHash({ actionType: ACTION[op], requestId, op, haltId, reason: REASON }),
      requesterId,
      approverId,
    });
    await desk.propose(founder(FOUNDER_A), { requestId, op, haltId, reason: REASON, approvalId: `approval-${requests}` });
    return requestId;
  }
  const confirm = (who: string, requestId: string) => desk.confirm(founder(who), { requestId, operationId: `confirm:${requestId}` });
  return { desk, ask, confirm };
}

const halted = async () =>
  (
    await sql()<
      Array<{ strategy_id: string }>
    >`SELECT strategy_id FROM trade.quant_live_halts WHERE restored_at IS NULL ORDER BY strategy_id`
  ).map((r) => r.strategy_id);
const audits = async (kind: string) => (await sql()`SELECT id FROM trade.operator_audit WHERE kind = ${kind}`).length;

describe('the stop for live strategies takes two founders', () => {
  // Catches: a dropped proposer check, or a wrong state filter that leaves a live strategy trading; both are typed and valid SQL, and live-runs.test.ts reads halts from a map.
  it('refuses the founder who asked, then a second founder stops every live strategy, once', async () => {
    await run(ALICE, 'trend', 'running');
    await run(BOB, 'grid', 'unknown');
    await run(BOB, 'signing', 'signing');
    await run(BOB, 'over', 'stopped');
    const { desk, ask, confirm } = harness();
    const requestId = await ask('halt_all');

    await expect(confirm(FOUNDER_A, requestId)).rejects.toMatchObject({ code: 'approval_mismatch' });
    expect(await halted()).toEqual([]);

    expect(await confirm(FOUNDER_B, requestId)).toMatchObject({ status: 'applied', confirmedBy: FOUNDER_B, appliedStrategies: 3 });
    expect(await halted()).toEqual(['grid', 'signing', 'trend']);
    expect(await desk.haltOf(ALICE, 'trend')).toMatchObject({ scope: 'all', haltedBy: FOUNDER_A, haltApprover: FOUNDER_B });
    expect(await desk.haltOf(BOB, 'over')).toBeNull();

    await confirm(FOUNDER_B, requestId);
    expect(await halted()).toHaveLength(3);
    expect(await audits('quant_live.halt_all')).toBe(1);
  });

  // Catches: an approval the asker gave themselves passing as the second founder's; the approval book alone doesn't know who asked here.
  it('refuses an approval given by the founder who asked, and stops nothing', async () => {
    await run(ALICE, 'trend', 'running');
    const { ask, confirm } = harness();
    const requestId = await ask('halt_all', null, FOUNDER_A, FOUNDER_B);
    await expect(confirm(FOUNDER_B, requestId)).rejects.toMatchObject({ code: 'approval_mismatch' });
    expect(await halted()).toEqual([]);
    expect(await audits('quant_live.halt_all')).toBe(0);
  });

  // Catches: a restore that lifts every halt instead of the one named, so a strategy trades again that nobody released.
  it('one founder stops one strategy at once; lifting it takes two and leaves the other stopped', async () => {
    await run(ALICE, 'trend', 'running');
    await run(BOB, 'grid', 'running');
    const { desk, ask, confirm } = harness();
    const stopOne = (requestId: string, userId: string, strategyId: string) =>
      desk.halt(founder(FOUNDER_A), { requestId, userId, strategyId, reason: REASON });
    const first = await stopOne('c7000000-0000-4000-8000-000000000001', ALICE, 'trend');
    await stopOne('c7000000-0000-4000-8000-000000000002', BOB, 'grid');
    expect((await stopOne('c7000000-0000-4000-8000-000000000001', ALICE, 'trend')).id).toBe(first.id);
    expect(await halted()).toEqual(['grid', 'trend']);

    const requestId = await ask('restore', first.id);
    await expect(confirm(FOUNDER_A, requestId)).rejects.toMatchObject({ code: 'approval_mismatch' });
    expect(await halted()).toEqual(['grid', 'trend']);
    await confirm(FOUNDER_B, requestId);
    expect(await halted()).toEqual(['grid']);
  });
});
