import { describe, expect, it } from 'vitest';
import type { Queryable } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client';
import type { DisputeCaseStatus } from '../fraud/dispute-case.js';
import { scriptedSql, type SqlCall } from '../scripted-sql.testkit.js';
import { PayError } from './internal.js';
import {
  REFUND_RETURNED_INTO_DISPUTE_KIND,
  type DisputeCaseState,
  liveDisputeOnPayment,
  recordRefundReturnedIntoDispute,
  refuseRefundWhileDisputed,
} from './refund-dispute-gate.js';

const PAYMENT = '00000000-0000-4000-8000-000000000020';
const MERCHANT = '00000000-0000-4000-8000-000000000010';

type Ev = { seq: number; event: string; payload: Record<string, unknown> };

const planned = (seq: number, disputeId: string, legs: { c?: string; m?: string; s?: string } = {}): Ev => ({
  seq,
  event: 'chargeback.opening_planned',
  payload: { disputeId, amount: '10', fromClearing: legs.c ?? '10', fromMerchantBalance: legs.m ?? '0', shortfall: legs.s ?? '0' },
});
const voided = (seq: number, disputeId: string): Ev => ({ seq, event: 'chargeback.opening_plan_voided', payload: { disputeId } });
const effect = (seq: number, disputeId: string, tx: Partial<Record<'openingTxId' | 'wonTxId' | 'recoveredTxId', string>>): Ev => ({
  seq,
  event: 'chargeback.ledger_effect',
  payload: { disputeId, openingTxId: null, shortfallTxId: null, wonTxId: null, recoveredTxId: null, ...tx },
});
const refundPosted = (seq: number, refundId: string): Ev => ({ seq, event: 'refund.posted', payload: { refundId, amount: '10' } });

function db(events: readonly Ev[], opts: { failInsert?: boolean } = {}) {
  return scriptedSql<Queryable>((call: SqlCall) => {
    if (call.text.includes('FROM pay.payment_events')) {
      return events.map((e) => ({ ...e, seq: String(e.seq) }));
    }
    if (call.text.includes('INSERT INTO pay.control_audit')) {
      if (opts.failInsert) throw new Error('insert failed');
      return [];
    }
    return [];
  });
}

const kase = (disputeId: string, status: DisputeCaseStatus): DisputeCaseState => ({ disputeId, status });

const store = (cases: readonly DisputeCaseState[]) => ({ listForPayment: async () => cases });

async function refusal(p: Promise<unknown>): Promise<PayError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(err instanceof PayError)) throw new Error(`expected a PayError, got ${String(err)}`);
  return err;
}

describe('a refund is refused while a dispute on the payment is not won', () => {
  // Catches: a refund let through after the chargeback opening is planned but before the payment is marked disputed, paying the payer twice; the status check and the existing refund tests only see the disputed mark.
  it('refuses in the window after the chargeback opening is planned but before any dispute case exists', async () => {
    const { sql } = db([planned(5, 'dp-1'), effect(6, 'dp-1', { openingTxId: 'tx-open' })]);
    const err = await refusal(refuseRefundWhileDisputed(sql, store([]), PAYMENT));
    expect(err.code).toBe('pay.refund_disputed');
    expect(err.detail).toEqual({ paymentId: PAYMENT, disputeId: 'dp-1' });
  });

  // Catches: a gate that counts only open disputes, letting a refund through on a lost or accepted one that already charged the merchant; the status union compiles either way.
  it.each(['open', 'contested', 'lost', 'accepted'] as const)('refuses while a dispute case is %s', async (status) => {
    const { sql } = db([]);
    const err = await refusal(refuseRefundWhileDisputed(sql, store([kase('dp-2', status)]), PAYMENT));
    expect(err.code).toBe('pay.refund_disputed');
    expect(err.detail).toMatchObject({ disputeId: 'dp-2' });
  });

  // Catches: a won dispute whose plan stays on record blocking every later refund on that payment for good; no other test reads plans after a win.
  it('lets a refund through once the only dispute is won, even with its plan still on record', async () => {
    const { sql } = db([planned(5, 'dp-3')]);
    await expect(refuseRefundWhileDisputed(sql, store([kase('dp-3', 'won')]), PAYMENT)).resolves.toBeUndefined();
  });

  // Catches: a failed dispute-store read treated as no dispute, letting a refund through on a disputed payment; a mock that always answers hides it.
  it('fails closed when the dispute cases cannot be read: nothing is let through', async () => {
    const { sql } = db([]);
    const broken = {
      listForPayment: async (): Promise<readonly DisputeCaseState[]> => {
        throw new Error('dispute store down');
      },
    };
    await expect(refuseRefundWhileDisputed(sql, broken, PAYMENT)).rejects.toThrow('dispute store down');
  });
});

describe('a refund that comes back after a dispute was planned around it is recorded for a person', () => {
  const input = { paymentId: PAYMENT, merchantId: MERCHANT, railId: 'card-sandbox', refundId: 'rf-1', amount: parseAmount('10') };

  // Catches: a returned refund whose money sits in clearing while the merchant balance and insurance fund paid the chargeback, with no record for anyone to correct; the ledger balances either way.
  it('records one break when the dispute was planned while the refund was in flight and paid outside clearing', async () => {
    const { sql, calls } = db([refundPosted(3, 'rf-1'), planned(5, 'dp-1', { c: '0', m: '4', s: '6' })]);
    expect(await recordRefundReturnedIntoDispute(sql, input)).toEqual([{ disputeId: 'dp-1' }]);
    const inserts = calls.filter((c) => c.text.includes('INSERT INTO pay.control_audit'));
    expect(inserts).toHaveLength(1);
    const values = inserts[0]!.values;
    expect(values).toContain(REFUND_RETURNED_INTO_DISPUTE_KIND);
    expect(values).toContain('break');
    expect(values).toContainEqual({ fromClearing: '0', fromMerchantBalance: '4', shortfall: '6' });
    expect(values).toContainEqual({ paymentId: PAYMENT, disputeId: 'dp-1', refundId: 'rf-1', returned: '10', owedBack: '10' });
  });

  // Catches: a break naming the whole returned amount as owed back when the dispute took part of it from clearing, so a person corrects too much; amounts are strings to the type checker.
  it('owes back no more than the dispute took outside clearing', async () => {
    const { sql, calls } = db([refundPosted(3, 'rf-1'), planned(5, 'dp-1', { c: '7', m: '3', s: '0' })]);
    await recordRefundReturnedIntoDispute(sql, input);
    const insert = calls.find((c) => c.text.includes('INSERT INTO pay.control_audit'))!;
    expect(insert.values).toContainEqual(expect.objectContaining({ returned: '10', owedBack: '3' }));
  });

  // Catches: a false break for a dispute paid wholly from clearing, sending a person to correct money that is already right.
  it('records nothing when the dispute took its whole share from clearing', async () => {
    const { sql, calls } = db([refundPosted(3, 'rf-1'), planned(5, 'dp-1', { c: '10' })]);
    expect(await recordRefundReturnedIntoDispute(sql, input)).toEqual([]);
    expect(calls.some((c) => c.text.includes('INSERT'))).toBe(false);
  });

  // Catches: a dispute planned before the refund (whose clearing share already counted it) or a plan re-appended later being taken for one planned around the refund; event order is invisible to types.
  it('records nothing for a dispute planned before the refund was posted, even when its plan is re-appended later', async () => {
    const before = db([planned(2, 'dp-1', { c: '0', m: '10' }), refundPosted(3, 'rf-1')]);
    expect(await recordRefundReturnedIntoDispute(before.sql, input)).toEqual([]);
    const reappended = db([planned(2, 'dp-1', { c: '0', m: '10' }), refundPosted(3, 'rf-1'), planned(6, 'dp-1', { c: '0', m: '10' })]);
    expect(await recordRefundReturnedIntoDispute(reappended.sql, input)).toEqual([]);
  });

  // Catches: a swallowed write error that commits the refund reversal without its break, so the stranded money is never seen; the reversal must roll back with it.
  it('throws when the record cannot be written, so the reversal transaction rolls back with it', async () => {
    const { sql } = db([refundPosted(3, 'rf-1'), planned(5, 'dp-1', { c: '0', m: '10' })], { failInsert: true });
    await expect(recordRefundReturnedIntoDispute(sql, input)).rejects.toThrow('insert failed');
  });
});

describe('invariant: on any history of plans, voids, reversals and case states, a refund passes only when every dispute is won or gone', () => {
  function rng(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const STATUSES: readonly DisputeCaseStatus[] = ['open', 'contested', 'accepted', 'won', 'lost'];

  // Catches: any ordering of plan, void, win and case state where the gate and the rule disagree (a won reversal ignored, a re-plan after a win missed, a voided plan still blocking); the hand-picked cases cover a few orders only.
  it('matches the model on 500 random histories', async () => {
    const next = rng(14);
    for (let round = 0; round < 500; round += 1) {
      const ids = ['d1', 'd2', 'd3'].slice(0, 1 + Math.floor(next() * 3));
      const events: Ev[] = [];
      const model = new Map<string, { live: boolean }>();
      let seq = 1;
      const steps = Math.floor(next() * 8);
      for (let i = 0; i < steps; i += 1) {
        const id = ids[Math.floor(next() * ids.length)]!;
        const pick = next();
        if (pick < 0.45) {
          events.push(planned(seq++, id));
          model.set(id, { live: true });
        } else if (pick < 0.65) {
          events.push(voided(seq++, id));
          model.set(id, { live: false });
        } else if (pick < 0.85) {
          const which = next() < 0.5 ? { wonTxId: 'w' } : { recoveredTxId: 'r' };
          events.push(effect(seq++, id, which));
          model.set(id, { live: false });
        } else {
          events.push(effect(seq++, id, { openingTxId: 'o' }));
        }
      }
      const cases = ids.filter(() => next() < 0.5).map((id) => kase(id, STATUSES[Math.floor(next() * STATUSES.length)]!));
      const wonCase = new Set(cases.filter((c) => c.status === 'won').map((c) => c.disputeId));
      const expectRefused = cases.some((c) => c.status !== 'won') || [...model.entries()].some(([id, m]) => m.live && !wonCase.has(id));

      const { sql } = db(events);
      const got = await liveDisputeOnPayment(sql, cases, PAYMENT);
      expect(got !== null, `round ${round}: ${JSON.stringify({ events, cases })}`).toBe(expectRefused);
    }
  });
});
