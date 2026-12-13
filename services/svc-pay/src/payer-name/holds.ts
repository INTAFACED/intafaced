import type { Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { PayError, appendEvent } from '../payment-service/internal.js';
import { checkPayerNames, type PayerNameHoldReason, type PayerNameMatchRule } from './match.js';

export const NAME_CHECKED_METHOD = 'bank_transfer';

export async function recordGivenPayerName(tx: Queryable, paymentId: string, name: string): Promise<void> {
  await tx`INSERT INTO pay.payer_names (payment_id, given_name) VALUES (${paymentId}, ${name})`;
}

export async function payerNameHoldOf(sql: Queryable, paymentId: string): Promise<{ reason: PayerNameHoldReason; heldAt: Date } | null> {
  const [row] = await sql<Array<{ reason: PayerNameHoldReason; held_at: Date }>>`
    SELECT reason, held_at FROM pay.payer_name_holds WHERE payment_id = ${paymentId} AND status = 'held'`;
  return row ? { reason: row.reason, heldAt: row.held_at } : null;
}

export async function isHeldOpenPayment(sql: Sql, paymentId: string): Promise<boolean> {
  const rows = await sql<Array<{ held: number }>>`
    SELECT 1 AS held FROM pay.payer_name_holds h JOIN pay.payments p ON p.id = h.payment_id
     WHERE h.payment_id = ${paymentId} AND h.status = 'held' AND p.status = 'created'`;
  return rows.length > 0;
}

export async function assertNoPayerNameHold(tx: Queryable, paymentId: string): Promise<void> {
  const hold = await payerNameHoldOf(tx, paymentId);
  if (hold) {
    throw new PayError('This payment is held for a payer-name review. Nothing was authorized or captured.', 'pay.payer_name_held', {
      reason: hold.reason,
    });
  }
}

export async function holdOnPayerNames(
  tx: Queryable,
  rule: PayerNameMatchRule | null,
  payment: { id: string; merchant_id: string; currency: string },
  counted: { payerNames: readonly (string | null)[] | undefined; received: Amount },
): Promise<'pass' | 'held'> {
  if (await payerNameHoldOf(tx, payment.id)) return 'held';
  const names = counted.payerNames ?? (counted.received > 0n ? [null] : []);
  const [given] = await tx<Array<{ given_name: string }>>`SELECT given_name FROM pay.payer_names WHERE payment_id = ${payment.id}`;
  const verdict = checkPayerNames(rule, given?.given_name ?? null, names);
  if (verdict.outcome === 'match') return 'pass';
  const held = await tx<Array<{ payment_id: string }>>`
    INSERT INTO pay.payer_name_holds (payment_id, merchant_id, reason, rule, received_names, amount, currency)
    VALUES (${payment.id}, ${payment.merchant_id}, ${verdict.reason}, ${rule}, ARRAY(SELECT jsonb_array_elements_text(${tx.json(names as never)}::jsonb)),
            ${formatAmount(counted.received)}::numeric, ${payment.currency})
    ON CONFLICT (payment_id) DO NOTHING
    RETURNING payment_id`;
  if (held.length > 0)
    await appendEvent(tx, payment.id, 'payer_name.held', {
      reason: verdict.reason,
      rule,
      amount: formatAmount(counted.received),
      currency: payment.currency,
      transfers: names.length,
    });
  return 'held';
}
