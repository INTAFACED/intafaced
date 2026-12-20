import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import type { PayoutRailStatus } from '../rails/rail-adapter.js';
import { FRESH, PayGuardRefusal, settleGuardRefusal } from '../seams/guards.js';
import {
  askRailAgain,
  createPayoutFailoverGuards,
  judgePriorAttempt,
  STATUS_QUERY_NOT_SENT,
  type PayoutStatusRails,
  type PriorNotSentAttempt,
} from './prior-attempts.js';

const PRIOR: PriorNotSentAttempt = {
  admissionId: '22222222-2222-4222-8222-222222222222',
  attempt: 0,
  railId: 'rail-a',
  idempotencyKey: 'pay.payout:s',
  lateSendRecorded: false,
};

function railsAnswering(answer: () => Promise<PayoutRailStatus>, seen: string[] = []): PayoutStatusRails {
  return {
    has: (id) => id === 'rail-a',
    get: () => ({
      queryPayout: async (key: string) => {
        seen.push(key);
        return answer();
      },
    }),
  };
}

describe('judgePriorAttempt: what a fresh rail answer means for an attempt reversed on "not sent"', () => {
  it('only a fresh "not sent" or a final revert clears it', () => {
    expect(judgePriorAttempt({ status: 'not_sent' })).toEqual({ kind: 'cleared' });
    expect(judgePriorAttempt({ status: 'reverted', railRef: '0x1', depth: 12, final: true })).toEqual({ kind: 'cleared' });
    expect(judgePriorAttempt({ status: 'reverted', railRef: '0x1', depth: 1, final: false })).toEqual({
      kind: 'unconfirmed',
      blocker: 'reverted_not_final',
    });
    expect(judgePriorAttempt({ status: 'unknown' })).toEqual({ kind: 'unconfirmed', blocker: 'status_unknown' });
  });

  it('a send is reported with what the rail says it sent; a send with no reference is not evidence enough to clear', () => {
    expect(judgePriorAttempt({ status: 'sent', railRef: '0xlate', amount: 10n, assetId: 'USDT' })).toEqual({
      kind: 'sent',
      railRef: '0xlate',
      amount: 10n,
      assetId: 'USDT',
    });
    expect(judgePriorAttempt({ status: 'sent', railRef: '  ', amount: null, assetId: null })).toEqual({
      kind: 'unconfirmed',
      blocker: 'sent_without_reference',
    });
  });
});

describe('askRailAgain: every way the earlier rail can fail to answer keeps the next attempt out', () => {
  it('no rails wired', async () => {
    await expect(askRailAgain(undefined, PRIOR)).resolves.toEqual({ kind: 'unconfirmed', blocker: 'rails_unwired' });
  });

  it('no dispatched key to ask about', async () => {
    const seen: string[] = [];
    await expect(
      askRailAgain(
        railsAnswering(async () => ({ status: 'not_sent' }), seen),
        { ...PRIOR, idempotencyKey: null },
      ),
    ).resolves.toEqual({
      kind: 'unconfirmed',
      blocker: 'no_dispatched_key',
    });
    expect(seen).toEqual([]);
  });

  it('the earlier provider is no longer registered (failed over and removed)', async () => {
    await expect(
      askRailAgain(
        railsAnswering(async () => ({ status: 'not_sent' })),
        { ...PRIOR, railId: 'rail-gone' },
      ),
    ).resolves.toEqual({
      kind: 'unconfirmed',
      blocker: 'rail_unregistered',
    });
  });

  it('the earlier provider has no status query', async () => {
    const rails: PayoutStatusRails = { has: () => true, get: () => ({}) };
    await expect(askRailAgain(rails, PRIOR)).resolves.toEqual({ kind: 'unconfirmed', blocker: 'rail_has_no_status_query' });
  });

  it('the status query throws (provider outage)', async () => {
    await expect(
      askRailAgain(
        railsAnswering(async () => {
          throw new Error('ECONNRESET');
        }),
        PRIOR,
      ),
    ).resolves.toEqual({ kind: 'unconfirmed', blocker: 'status_query_failed' });
  });

  it('asks about the original key, once', async () => {
    const seen: string[] = [];
    await expect(
      askRailAgain(
        railsAnswering(async () => ({ status: 'not_sent' }), seen),
        PRIOR,
      ),
    ).resolves.toEqual({ kind: 'cleared' });
    expect(seen).toEqual(['pay.payout:s']);
  });
});

describe('createPayoutFailoverGuards', () => {
  const ctx = {
    settlementId: '33333333-3333-4333-8333-333333333333',
    merchantId: 'm',
    assetId: 'USDT',
    amount: 10n,
    railId: 'rail-b',
    destination: { kind: 'crypto', ref: '0x0' },
    replay: FRESH,
  };

  function sqlReturning(rows: unknown[]): { sql: Sql; calls: number[] } {
    const calls: number[] = [];
    const sql = (async () => {
      calls.push(1);
      return rows;
    }) as unknown as Sql;
    return { sql, calls };
  }

  it('a first attempt is never held back and reads nothing', async () => {
    const { sql, calls } = sqlReturning([]);
    const guards = createPayoutFailoverGuards({ sql });
    await guards.beforePayoutAdmit!({ ...ctx, tx: sql, attempt: 0 });
    expect(calls).toEqual([]);
  });

  it('a later attempt with no earlier "not sent" reversal passes without asking any rail', async () => {
    const { sql } = sqlReturning([]);
    const seen: string[] = [];
    const guards = createPayoutFailoverGuards({ sql, rails: railsAnswering(async () => ({ status: 'unknown' }), seen) });
    await expect(guards.beforePayoutAdmit!({ ...ctx, tx: sql, attempt: 1 })).resolves.toBeUndefined();
    expect(seen).toEqual([]);
  });

  const priorRow = {
    admission_id: PRIOR.admissionId,
    attempt: 0,
    rail_id: 'rail-a',
    dispatched: { state: 'dispatched', idempotencyKey: 'pay.payout:s', holdIdempotencyKey: 'h' },
    late_send: false,
  };

  it('an earlier attempt with a late send already recorded refuses without asking the rail again', async () => {
    const { sql } = sqlReturning([{ ...priorRow, late_send: true }]);
    const seen: string[] = [];
    const guards = createPayoutFailoverGuards({ sql, rails: railsAnswering(async () => ({ status: 'not_sent' }), seen) });
    await expect(guards.beforePayoutAdmit!({ ...ctx, tx: sql, attempt: 1 })).rejects.toMatchObject({
      code: 'pay.guard_payout_prior_attempt_sent',
      kind: 'refused',
      remaining: { priorAttempt: '0', priorRailId: 'rail-a', blocker: 'late_send_recorded' },
    });
    expect(seen).toEqual([]);
  });

  it('with no rails wired a later attempt after a "not sent" reversal is refused as unavailable', async () => {
    const { sql } = sqlReturning([priorRow]);
    const guards = createPayoutFailoverGuards({ sql });
    await expect(guards.beforePayoutAdmit!({ ...ctx, tx: sql, attempt: 1 })).rejects.toMatchObject({
      code: 'pay.guard_payout_prior_attempt_unconfirmed',
      kind: 'unavailable',
      remaining: { blocker: 'rails_unwired' },
    });
  });

  it('a rail that now reports the earlier key sent refuses and keeps the evidence only after the rollback', async () => {
    const { sql } = sqlReturning([priorRow]);
    const recorded: unknown[][] = [];
    const recordSql = (async (...args: unknown[]) => {
      recorded.push(args);
      return [];
    }) as unknown as Sql;
    const guards = createPayoutFailoverGuards({
      sql: recordSql,
      rails: railsAnswering(async () => ({ status: 'sent', railRef: '0xlate', amount: parseAmount('10'), assetId: 'USDT' })),
    });
    const error = await guards.beforePayoutAdmit!({ ...ctx, tx: sql, attempt: 1 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PayGuardRefusal);
    expect(error).toMatchObject({ code: 'pay.guard_payout_prior_attempt_sent', remaining: { blocker: 'sent_after_reversal' } });
    expect(recorded).toHaveLength(0);
    await settleGuardRefusal(error);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toEqual(
      expect.arrayContaining([
        PRIOR.admissionId,
        ctx.settlementId,
        0,
        'rail-a',
        'pay.payout:s',
        '0xlate',
        formatAmount(parseAmount('10')),
        'USDT',
      ]),
    );
  });

  it('the reversal it looks for is the one the reconciler writes', () => {
    expect(STATUS_QUERY_NOT_SENT).toBe('rail.not_sent');
  });
});
