import { describe, expect, it } from 'vitest';
import { type ActionApproval, type ActionApprovalConsumeInput } from '@intafaced/contracts';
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

/** A stand-in for identity: an approval names one request and payload, is given by `approver`, and is spent once. */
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

/**
 * A stand-in for svc-ledger's `operatorReverse` door, as `reversal.rs` answers: one booking per key (the same key replays
 * it), one reversal per original (another key is refused naming the first). `next` scripts the answer of the next send
 * (`lost`: the booking happens and the reply is lost).
 */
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
    /** Another reversal of `original` already in the book, booked by a key this desk never sent. */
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
    // The first send's reply is lost while the ledger still has it in flight.
    ledger.next('unreachable');
    expect(await desk.execute(FOUNDER, { requestNo: '1', ...ids.propose('1', ask.reason, ask.caseRef) })).toMatchObject({
      state: 'pending_retry',
    });
    tick(30_000);
    // The worker's send is refused for funds, and only then does the first send book.
    ledger.next('insufficient');
    expect(await desk.resolve()).toBe(1);
    ledger.seed(ORIGINAL, key, REVERSING);
    expect(await desk.get('1')).toMatchObject({ state: 'pending_retry', code: 'ledger.insufficient_funds', settledAt: null });
    // Nothing is sent again until every earlier send is past the in-flight bound; then the key answers with its booking.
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
});
