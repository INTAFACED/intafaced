import { describe, expect, it } from 'vitest';
import type { ActionApproval, ActionApprovalConsumeInput } from '@intafaced/contracts';
import { opsReversalApprovalFields, opsReversalTargetId } from '@intafaced/contracts/ops-ledger-reversals';
import type { OperatorReverseCall } from '@intafaced/ledger-client/operator-reverse';
import { approvalPayloadHash } from '../operator-desks.js';
import { LedgerReversalDesk } from './desk.js';
import type { ReversalLedger, ReverseOutcome } from './ledger.js';
import { MemoryReversalStore } from './store.js';

const FOUNDER = '11111111-1111-4111-8111-111111111111';
const APPROVER = '44444444-4444-4444-8444-444444444444';
const ORIGINAL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REVERSING = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const START = Date.parse('2026-11-24T08:00:00.000Z');

function identity() {
  const rows = new Map<string, { requestNo: string; hash: string; approver: string; spent: boolean }>();
  let n = 0;
  return {
    consumed: () => [...rows.values()].filter((r) => r.spent).length,
    propose(requestNo: string, reason: string, caseRef: string, approver = APPROVER, original = ORIGINAL) {
      n += 1;
      const hash = approvalPayloadHash(
        'ops.ledger.reverse',
        opsReversalApprovalFields({ requestNo, originalTxId: original, reason, caseRef }),
      );
      rows.set(`ap_${n}`, { requestNo, hash, approver, spent: false });
      return { approvalId: `ap_${n}`, operationId: `op_${n}` };
    },
    async consume(input: ActionApprovalConsumeInput): Promise<ActionApproval> {
      const row = rows.get(input.approvalId);
      if (!row) throw new Error('action_approval.not_found');
      if (row.hash !== input.payloadHash) throw new Error('action_approval.payload_mismatch');
      if (row.spent) throw new Error('action_approval.consumed');
      row.spent = true;
      return {
        approvalId: input.approvalId,
        operationId: input.operationId,
        payloadHash: row.hash,
        targetService: 'svc-ops',
        targetId: opsReversalTargetId(row.requestNo),
        expectedVersion: '1',
        actionType: 'ops.ledger.reverse',
        requesterId: FOUNDER,
        approverId: row.approver,
        approverIsFounder: true,
        requesterIsFounder: true,
        policyVersion: 'v1',
        createdAt: new Date(START).toISOString(),
        expiresAt: new Date(START + 600_000).toISOString(),
        status: 'CONSUMED',
      };
    },
  };
}

function book() {
  const byKey = new Map<string, string>();
  const firstByOriginal = new Map<string, string>();
  const sent: Array<{ call: OperatorReverseCall; key: string }> = [];
  let scripted: Array<'lost' | 'frozen' | 'insufficient' | 'unreachable'> = [];
  let n = 0;
  const ledger: ReversalLedger = {
    async reverse(call, key): Promise<ReverseOutcome> {
      sent.push({ call, key });
      const step = scripted.shift();
      if (step === 'frozen') return { kind: 'retry', code: 'ledger.frozen' };
      if (step === 'insufficient') return { kind: 'refused', code: 'ledger.insufficient_funds', reversedBy: null };
      if (step === 'unreachable') return { kind: 'retry', code: 'ledger.reply_lost' };
      const first = firstByOriginal.get(call.originalTxId);
      if (first && first !== key) return { kind: 'refused', code: 'ledger.reversal_already_reversed', reversedBy: byKey.get(first)! };
      if (!byKey.has(key)) {
        n += 1;
        byKey.set(key, n === 1 ? REVERSING : `bbbbbbbb-bbbb-4bbb-8bbb-${String(n).padStart(12, '0')}`);
        firstByOriginal.set(call.originalTxId, key);
      }
      if (step === 'lost') return { kind: 'retry', code: 'ledger.reply_lost' };
      return { kind: 'posted', txId: byKey.get(key)! };
    },
  };
  return {
    ledger,
    sent,
    bookings: () => byKey.size,
    next(...steps: typeof scripted) {
      scripted = steps;
    },
    seed(original: string, key: string, txId: string) {
      byKey.set(key, txId);
      firstByOriginal.set(original, key);
    },
  };
}

function setup(options: { ledger?: boolean; store?: boolean } = {}) {
  const store = new MemoryReversalStore();
  const ids = identity();
  const ledger = book();
  let now = START;
  const desk = new LedgerReversalDesk({
    store: options.store === false ? undefined : store,
    ledger: options.ledger === false ? undefined : ledger.ledger,
    approvals: ids,
    now: () => new Date(now),
  });
  return { desk, store, ids, ledger, tick: (ms: number) => (now += ms) };
}

const ask = { originalTxId: ORIGINAL, reason: 'LOCAL TEST posted to the wrong account', caseRef: 'CASE-7' };

describe('operator reversal desk (OPS-ledger-desk-02)', () => {
  it('a funds refusal answered while an earlier send may still land keeps the request open; the key decides after the bound', async () => {
    const { desk, ledger, ids, tick } = setup();
    await desk.request(FOUNDER, ask);
    const key = `ops:reversal:${ORIGINAL}:1`;
    ledger.next('unreachable');
    expect(await desk.execute(FOUNDER, { requestNo: '1', ...ids.propose('1', ask.reason, ask.caseRef) })).toMatchObject({
      state: 'pending_retry',
    });
    tick(30_000);
    ledger.next('insufficient');
    expect(await desk.resolve()).toBe(1);
    ledger.seed(ORIGINAL, key, REVERSING);
    expect(await desk.get('1')).toMatchObject({ state: 'pending_retry', code: 'ledger.insufficient_funds', settledAt: null });
    tick(60_000);
    expect(await desk.resolve()).toBe(0);
    expect((await desk.execute(FOUNDER, { requestNo: '1', approvalId: 'ap_1', operationId: 'op_1' })).state).toBe('pending_retry');
    expect(ledger.sent).toHaveLength(2);
    tick(7 * 60_000);
    expect(await desk.resolve()).toBe(1);
    expect(await desk.get('1')).toMatchObject({ state: 'posted', reversingTxId: REVERSING });
  });

  it('a funds refusal of the only send that can still land settles the request as refused', async () => {
    const { desk, ledger, ids, tick } = setup();
    await desk.request(FOUNDER, ask);
    ledger.next('unreachable');
    await desk.execute(FOUNDER, { requestNo: '1', ...ids.propose('1', ask.reason, ask.caseRef) });
    tick(30_000);
    ledger.next('insufficient');
    await desk.resolve();
    tick(7 * 60_000);
    ledger.next('insufficient');
    expect(await desk.resolve()).toBe(1);
    expect(await desk.get('1')).toMatchObject({ state: 'refused', code: 'ledger.insufficient_funds' });
    expect(ledger.bookings()).toBe(0);
  });

  const KEY = `ops:reversal:${ORIGINAL}:1`;
  const approved = async ({ desk, ids }: ReturnType<typeof setup>) => {
    await desk.request(FOUNDER, ask);
    return { requestNo: '1', ...ids.propose('1', ask.reason, ask.caseRef) };
  };

  // Catches: a reversal that was booked and reads as refused, so that somebody asks for it again.
  it.each(['said', 'thrown'])(
    'an answer that got lost (%s) is settled by asking again under the same key, and it is booked once',
    async (how) => {
      const all = setup();
      const { desk, ledger, tick } = all;
      const run = await approved(all);
      const { reverse } = ledger.ledger;
      ledger.next('lost');
      if (how === 'thrown')
        Object.assign(ledger.ledger, {
          reverse: async (...sent: Parameters<typeof reverse>) => {
            await reverse(...sent);
            throw new Error('connection reset');
          },
        });
      expect(await desk.execute(FOUNDER, run)).toMatchObject({ state: 'pending_retry', code: 'ledger.reply_lost', settledAt: null });
      Object.assign(ledger.ledger, { reverse });
      tick(30_000);
      expect(await desk.resolve()).toBe(1);
      expect(await desk.get('1')).toMatchObject({ state: 'posted', reversingTxId: REVERSING, code: null });
      expect(ledger.sent.map(({ key }) => key)).toEqual([KEY, KEY]);
      expect(ledger.bookings()).toBe(1);
    },
  );

  // Catches: an approved reversal that nobody takes up again after a restart, or one that is sent on after it is settled.
  it('a crash after it was booked and before that was written down: taken up after the restart, booked once, and then left alone', async () => {
    const all = setup();
    const { desk, store, ledger, tick } = all;
    const run = await approved(all);
    const update = store.update.bind(store);
    store.update = async (requestNo, fn) => {
      if (ledger.sent.length > 0) throw new Error('stopped here');
      return update(requestNo, fn);
    };
    await expect(desk.execute(FOUNDER, run)).rejects.toThrow('stopped here');
    store.update = update;
    expect(await desk.get('1')).toMatchObject({ state: 'posting', attempts: 1 });
    tick(60_000);
    expect(await desk.resolve()).toBe(1);
    expect(await desk.get('1')).toMatchObject({ state: 'posted', reversingTxId: REVERSING });
    tick(7 * 60_000);
    expect(await desk.resolve()).toBe(0);
    expect((await desk.execute(FOUNDER, run)).state).toBe('posted');
    expect(ledger.sent).toHaveLength(2);
    expect(ledger.bookings()).toBe(1);
  });

  // Catches: one approval more than was needed, or a second send while the first one is still on its way.
  it('pressed twice at once it goes out once, and with another approval it is refused', async () => {
    const all = setup();
    const { desk, ids, ledger } = all;
    const run = await approved(all);
    const states = (await Promise.all([desk.execute(FOUNDER, run), desk.execute(FOUNDER, run)])).map(({ state }) => state);
    expect(states).toContain('posted');
    expect(ledger.sent).toHaveLength(1);
    const other = { requestNo: '1', ...ids.propose('1', ask.reason, ask.caseRef) };
    await expect(desk.execute(FOUNDER, other)).rejects.toMatchObject({ code: 'ops.reversal_state_illegal' });
    expect(ids.consumed()).toBe(1);
  });
});
