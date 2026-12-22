import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { MemoryApprovalBook, payloadHash } from '../../admin/common.js';
import { ALICE, BOB, openTradeDatabase } from '../../spot/__tests__/saga-trade-fixture.js';
import { principalFor } from '../../spot/testing.js';
import { StrategyHaltDesk, type HaltOp } from './halts.js';

const ASKS = '33333333-3333-4333-8333-333333333333';
const CONFIRMS = '44444444-4444-4444-8444-444444444444';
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

// Catches: one founder halting, or bringing back, every customer's live strategy alone; both comparisons are plain code that no type or schema holds, and only a browser walk checked them.
it('halting or restoring every live strategy takes two founders, and a refused try changes nothing', async () => {
  const sql = db!.sql;
  const address = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
  for (const [n, userId] of [ALICE, BOB].entries()) {
    await sql`INSERT INTO trade.quant_live_runs (user_id, run_id, strategy_id, strategy_version, strategy_name, venue_id, region, owner,
        sub_account, agent_address, asset, cap, plan, restart_attempts, state_policy, live_control, state, permission, strategy_state, created_at)
      VALUES (${userId}, ${randomUUID()}, ${`strategy-${n}`}, 1, 'TEST strategy', 'test-venue', 'DE', ${address(n * 3 + 1)},
        ${address(n * 3 + 2)}, ${address(n * 3 + 3)}, 'USDC', '10', '[]'::jsonb, 0, 'keep', true, 'running', 'active', '{}'::jsonb, now())`;
  }
  const approvals = new MemoryApprovalBook();
  const desk = new StrategyHaltDesk({ sql, approvals, now: () => new Date('2026-12-22T00:00:00.000Z') });
  const ask = async (op: HaltOp, approverId: string): Promise<string> => {
    const requestId = randomUUID();
    const actionType = `trade.quant_live_${op}`;
    const reason = 'TEST incident at the venue';
    approvals.put({
      approvalId: requestId,
      actionType,
      targetService: 'svc-trade',
      targetId: requestId,
      expectedVersion: op === 'halt_all' ? 'running' : 'halted',
      payloadHash: payloadHash({ actionType, requestId, op, haltId: null, reason }),
      requesterId: approverId === ASKS ? CONFIRMS : ASKS,
      approverId,
    });
    await desk.propose(founder(ASKS), { requestId, op, haltId: null, reason, approvalId: requestId });
    return requestId;
  };
  const confirm = (by: string, requestId: string) => desk.confirm(founder(by), { requestId, operationId: randomUUID() });
  const halted = async () => (await desk.desk(founder(ASKS))).counts.haltedLive;

  for (const [op, before, after] of [
    ['halt_all', 0, 2],
    ['restore_all', 2, 0],
  ] as const) {
    const request = await ask(op, CONFIRMS);
    await expect(confirm(ASKS, request)).rejects.toMatchObject({ code: 'approval_mismatch' });
    await expect(confirm(CONFIRMS, await ask(op, ASKS))).rejects.toMatchObject({ code: 'approval_mismatch' });
    await expect(
      desk.confirm(principalFor(CONFIRMS, ['trade:write']), { requestId: request, operationId: randomUUID() }),
    ).rejects.toThrow();
    expect(await halted()).toBe(before);

    expect(await confirm(CONFIRMS, request)).toMatchObject({ status: 'applied', appliedRuns: 2, appliedStrategies: 2 });
    expect(await halted()).toBe(after);
  }
});
