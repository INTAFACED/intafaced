import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { FRESH, NOOP_GUARDS } from './guards.js';
import { buildPayGuards } from './registry.js';

const sql = {} as Sql;
/** A readable halt store with nothing halted: every query answers no rows. */
const readableSql = (async () => []) as unknown as Sql;


describe('refund and user-money withdrawal seams', () => {
  const refund = { tx: sql, paymentId: 'p', merchantId: 'm', assetId: 'USDT', amount: 1n, replay: FRESH };
  const withdrawal = {
    tx: sql,
    userId: 'u',
    assetId: 'USDT',
    amount: 1n,
    rail: 'card-sandbox',
    destination: { kind: 'bank', ref: 'x' },
    clientRef: 'c',
    replay: FRESH,
  };

  it('refund stays a no-op; a fresh withdrawal with no screening result is refused', async () => {
    await expect(NOOP_GUARDS.beforeRefund(refund)).resolves.toBeUndefined();
    await expect(NOOP_GUARDS.beforeUserMoneyWithdrawal(withdrawal)).resolves.toBeUndefined();
    const guards = buildPayGuards({ sql: readableSql, merchantControls: 'off' });
    await expect(guards.beforeRefund(refund)).resolves.toBeUndefined();
    await expect(guards.beforeUserMoneyWithdrawal({ ...withdrawal, tx: readableSql })).rejects.toMatchObject({
      code: 'pay.guard_screening_unavailable',
      kind: 'unavailable',
    });
  });

});

