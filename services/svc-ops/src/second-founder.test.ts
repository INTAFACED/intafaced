import { expect, it } from 'vitest';
import type { ActionApproval, ActionApprovalConsumeInput, RestoreService } from '@intafaced/contracts';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { ConsoleModeDesk } from './console-mode/desk.js';
import type { ConsoleModeStore, ModeState } from './console-mode/store.js';
import { LedgerReversalDesk } from './ledger-reversals/desk.js';
import { MemoryReversalStore } from './ledger-reversals/store.js';
import { createRestoreDesk } from './restore/desk.js';
import { createMemoryRestoreRunStore } from './restore/run-store.js';
import { createMemoryRestoreStore } from './restore-store.js';
import { StaffHoldDesk, type StaffHoldDeskDeps } from './staff-holds/desk.js';
import { MemoryStaffHoldStore } from './staff-holds/store.js';

const [FOUNDER, SECOND, CLERK] = ['11111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444444', 'clerk'];
const AT = '2026-11-24T08:00:00.000Z';

/** Answers as identity does for an approval of `actionType` that `approver` gave. */
const approvedBy = (actionType: string, approver: string, requester = FOUNDER) => {
  const spent: ActionApprovalConsumeInput[] = [];
  const consume = async (input: ActionApprovalConsumeInput) => {
    spent.push(input);
    return {
      ...input,
      actionType,
      requesterId: requester,
      approverId: approver,
      approverIsFounder: approver !== CLERK,
      requesterIsFounder: true,
      policyVersion: 'v1',
      createdAt: AT,
      expiresAt: AT,
      status: 'CONSUMED',
    } as ActionApproval;
  };
  return { consume, spent };
};
const approval = { approvalId: 'ap_1', operationId: 'op_1' };
const alone = [
  ['the same founder', FOUNDER],
  ['somebody who is no founder', CLERK],
] as const;

// Catches: one member of staff doing alone what needs two founders. The refusals are one shared check that each desk has to call; only browser walks went through them.
it.each(alone)(
  'the read-only console, a reversal, a released hold and the end of a restore refuse an approval by %s',
  async (_who, approver) => {
    const mode = consoleMode(approver);
    await expect(mode.set()).rejects.toMatchObject({ code: 'action_approval.not_founders' });
    expect((await mode.state()).readOnly).toBe(false);

    const reversal = await reversalDesk(approver);
    await expect(reversal.execute(FOUNDER)).rejects.toMatchObject({
      code: expect.stringMatching(/^action_approval\.(not_founders|same_person)$/),
    });
    expect(reversal.sent).toEqual([]);

    const hold = await staffHold(approver);
    await expect(hold.release()).rejects.toMatchObject({ code: 'action_approval.not_founders' });
    await expect(hold.confirm()).rejects.toMatchObject({ code: 'action_approval.not_founders' });
    expect(hold.moved()).toBe(0);

    const restore = await restoreDesk(approver);
    await expect(restore.finalize()).rejects.toMatchObject({ code: 'action_approval.not_founders' });
    expect(await restore.steps()).not.toContain('finalize');
  },
);

it('each of them goes through with the approval of a second founder', async () => {
  const mode = consoleMode(SECOND);
  await expect(mode.set()).resolves.toMatchObject({ mode: { readOnly: true }, outcome: 'changed' });

  const reversal = await reversalDesk(SECOND);
  await expect(reversal.execute(CLERK)).rejects.toMatchObject({ code: 'ops.reversal_requester_only' });
  await expect(reversal.execute(FOUNDER)).resolves.toMatchObject({ state: 'posted', approverId: SECOND });
  await expect(reversal.request()).rejects.toMatchObject({ code: 'ops.reversal_already_reversed' });
  await expect(reversal.execute(FOUNDER, reversal.sameEntry)).rejects.toMatchObject({ code: 'ops.reversal_already_reversed' });
  expect(reversal.sent).toHaveLength(1);

  const hold = await staffHold(SECOND);
  await expect(hold.release('41')).rejects.toMatchObject({ code: 'ops.hold_amount_exceeds_remaining' });
  await expect(hold.placeFor(25)).rejects.toMatchObject({ code: 'ops.hold_expiry_too_long' });
  await expect(hold.release()).resolves.toMatchObject({ hold: { remaining: '30' } });

  const restore = await restoreDesk(SECOND);
  restore.halt(false);
  await expect(restore.finalize()).rejects.toMatchObject({ code: 'ops.restore_platform_not_halted' });
  restore.halt(true);
  restore.resumeOnApproval(true);
  await expect(restore.finalize()).rejects.toMatchObject({ code: 'ops.restore_platform_not_halted' });
  expect(await restore.steps()).not.toContain('finalize');
  restore.halt(true);
  restore.resumeOnApproval(false);
  await restore.finalize();
  expect(await restore.steps()).toContain('finalize');
});

// Catches: an approval that somebody else asked for, or that was given for another action, running this one.
it('an approval runs only what it was given for, and only for the founder who asked', async () => {
  const mode = consoleMode(SECOND, approvedBy('ops.console_mode.on', SECOND, CLERK));
  await expect(mode.set()).rejects.toMatchObject({ code: 'action_approval.wrong_action' });
  const other = consoleMode(SECOND, approvedBy('ops.console_mode.off', SECOND));
  await expect(other.set()).rejects.toMatchObject({ code: 'action_approval.wrong_action' });
});

function consoleMode(approver: string, approvals = approvedBy('ops.console_mode.on', approver)) {
  let state: ModeState = { readOnly: false, reason: null, revision: 0, changedAt: null, requesterId: null, approverId: null };
  const store: ConsoleModeStore = {
    get: async () => state,
    change: (fn) =>
      fn({
        get: async () => state,
        logged: async () => null,
        record: async (change) => {
          state = { ...state, readOnly: change.action === 'ops.console_mode.on', reason: change.reason, revision: 1, changedAt: change.at };
          return { state, outcome: 'changed' };
        },
      }),
  };
  const desk = new ConsoleModeDesk({ store, approvals, now: () => AT });
  return {
    state: async () => state,
    set: () => desk.set(FOUNDER, { action: 'ops.console_mode.on', reason: 'TEST maintenance', ...approval }),
  };
}

async function reversalDesk(approver: string) {
  const original = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const sent: string[] = [];
  const desk = new LedgerReversalDesk({
    store: new MemoryReversalStore(),
    ledger: {
      async reverse(_call, key) {
        sent.push(key);
        return { kind: 'posted', txId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };
      },
    },
    approvals: approvedBy('ops.ledger.reverse', approver),
    now: () => new Date(AT),
  });
  const request = (caseRef = 'CASE-7') => desk.request(FOUNDER, { originalTxId: original, reason: 'TEST wrong account', caseRef });
  const { requestNo } = await request();
  const { requestNo: sameEntry } = await request('CASE-8');
  return { sent, request, sameEntry, execute: (caller: string, no = requestNo) => desk.execute(caller, { requestNo: no, ...approval }) };
}

async function staffHold(approver: string) {
  let posts = 0;
  const ledger = {
    postRecipe: async () => ({ id: `tx-${(posts += 1)}` }),
    findByKey: async () => null,
    balance: async () => '100',
  } as unknown as NonNullable<StaffHoldDeskDeps['ledger']>;
  const store = new MemoryStaffHoldStore();
  const desk = (actionType: string) =>
    new StaffHoldDesk({
      store,
      ledger,
      approvals: approvedBy(actionType, approver),
      settings: { confirmAccount: 'held-funds', expiryMaxHours: 24 },
      now: () => new Date(AT),
    });
  const hold = { userId: SECOND, assetId: asAssetId('USD'), amount: '40', reason: 'TEST suspected takeover' };
  const placed = await desk('ops.hold.release').place(FOUNDER, { ...hold, idempotencyKey: 'console:place:0001' });
  const { holdNo } = placed.hold;
  const before = posts;
  return {
    moved: () => posts - before,
    placeFor: (expiresInHours: number) =>
      desk('ops.hold.release').place(FOUNDER, { ...hold, expiresInHours, idempotencyKey: 'console:place:0002' }),
    release: (amount = '10') => desk('ops.hold.release').release(FOUNDER, { holdNo, amount, ...approval }),
    confirm: () => desk('ops.hold.confirm').confirm(FOUNDER, { holdNo, ...approval, approvalId: 'ap_2' }),
  };
}

async function restoreDesk(approver: string) {
  const stamps = createMemoryRestoreStore();
  const services: RestoreService[] = ['ledger', 'identity', 'bank', 'pay'];
  for (const service of services) {
    await stamps.append(`stamp-${service}`, `fp-${service}`, {
      service,
      kind: 'joint',
      watermark: '7',
      recordedAt: AT,
      recordedBy: FOUNDER,
      approverId: SECOND,
      integrity: null,
    });
  }
  const store = createMemoryRestoreRunStore();
  let halted = true;
  let resumes = false;
  const approvals = approvedBy('ops.restore.finalize', approver);
  const desk = createRestoreDesk({
    store,
    stamps,
    reader: {
      read: async (service) => ({ ok: true, value: { service, kind: 'seq', position: '7', integrity: null, lastWriteAt: AT, readAt: AT } }),
    },
    halt: {
      read: async () => (halted ? { halted } : { halted, code: 'ops.restore_platform_not_halted', message: 'TEST postings run' }),
    },
    approvals: {
      consume: async (input) => {
        if (resumes) halted = false;
        return approvals.consume(input);
      },
    },
    archiveUrl: () => 'https://archive.example/restore',
    target: () => 'owner-target',
    now: () => AT,
  });
  const run = { restoreNo: 'R-1', actor: FOUNDER };
  await desk.start({ ...run, cutOff: AT, idempotencyKey: 'start-key-1' });
  for (const step of ['restore_clean', 'validate', 'preview'] as const)
    await desk.step({ ...run, step, idempotencyKey: `step-${step}-key` });
  return {
    halt: (on: boolean) => (halted = on),
    resumeOnApproval: (on: boolean) => (resumes = on),
    steps: async () => (await store.steps('R-1')).map((row) => row.step),
    finalize: () => desk.finalize({ ...run, idempotencyKey: 'finalize-key-1', ...approval }),
  };
}
