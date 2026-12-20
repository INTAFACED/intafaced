import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import type { PayoutRailStatus } from '../rails/rail-adapter.js';
import { askRailAgain, judgePriorAttempt, type PayoutStatusRails, type PriorNotSentAttempt } from './prior-attempts.js';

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

describe('a payout attempt reversed on "not sent", asked about again before the next attempt', () => {
  // Catches: a later attempt admitted while the first key's send is unknown, a revert is not final, or the rail sent
  // without a reference, which pays the merchant twice; the status union type lets any branch return "cleared".
  it('only a fresh "not sent" or a final revert clears it', () => {
    const net = parseAmount('10');
    const rows: Array<[PayoutRailStatus, ReturnType<typeof judgePriorAttempt>]> = [
      [{ status: 'not_sent' }, { kind: 'cleared' }],
      [{ status: 'reverted', railRef: '0x1', depth: 12, final: true }, { kind: 'cleared' }],
      [
        { status: 'reverted', railRef: '0x1', depth: 1, final: false },
        { kind: 'unconfirmed', blocker: 'reverted_not_final' },
      ],
      [{ status: 'unknown' }, { kind: 'unconfirmed', blocker: 'status_unknown' }],
      [
        { status: 'sent', railRef: '  ', amount: null, assetId: null },
        { kind: 'unconfirmed', blocker: 'sent_without_reference' },
      ],
      [
        { status: 'sent', railRef: '0xlate', amount: net, assetId: 'USDT' },
        { kind: 'sent', railRef: '0xlate', amount: net, assetId: 'USDT' },
      ],
    ];
    for (const [status, verdict] of rows) expect(judgePriorAttempt(status)).toEqual(verdict);
  });

  // Catches: a missing wire (no rails passed to buildPayGuards, no dispatched key, a rail with no status query) read as
  // "nothing to ask" and the next attempt admitted; the DB scenarios only reach the outage and removed-rail branches.
  it('every way the earlier rail cannot be asked keeps the next attempt out, and the original key is the one asked', async () => {
    const seen: string[] = [];
    const answering = railsAnswering(async () => ({ status: 'not_sent' }), seen);
    const noQuery: PayoutStatusRails = { has: () => true, get: () => ({}) };
    const throwing = railsAnswering(async () => {
      throw new Error('ECONNRESET');
    });
    expect(await askRailAgain(undefined, PRIOR)).toEqual({ kind: 'unconfirmed', blocker: 'rails_unwired' });
    expect(await askRailAgain(answering, { ...PRIOR, idempotencyKey: null })).toEqual({
      kind: 'unconfirmed',
      blocker: 'no_dispatched_key',
    });
    expect(await askRailAgain(answering, { ...PRIOR, railId: 'rail-gone' })).toEqual({ kind: 'unconfirmed', blocker: 'rail_unregistered' });
    expect(await askRailAgain(noQuery, PRIOR)).toEqual({ kind: 'unconfirmed', blocker: 'rail_has_no_status_query' });
    expect(await askRailAgain(throwing, PRIOR)).toEqual({ kind: 'unconfirmed', blocker: 'status_query_failed' });
    expect(seen).toEqual([]);
    expect(await askRailAgain(answering, PRIOR)).toEqual({ kind: 'cleared' });
    expect(seen).toEqual(['pay.payout:s']);
  });
});
