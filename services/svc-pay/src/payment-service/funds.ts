import type { Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { appendEvent } from './internal.js';

export interface HeldClearing {
  readonly paymentId: string;
  readonly amount: string;
  readonly assetId: string;
  readonly availableOn: string | null;
  readonly settlementId?: string;
}

export async function recordFundsPending(
  tx: Queryable,
  paymentId: string,
  input: { readonly availableOn?: Date; readonly source: 'rail.capture' | 'rail.webhook'; readonly railEventId?: string },
): Promise<void> {
  await appendEvent(tx, paymentId, 'funds.pending', {
    availableOn: input.availableOn ? input.availableOn.toISOString() : null,
    source: input.source,
    railEventId: input.railEventId ?? null,
  });
}

export async function recordFundsAvailable(
  tx: Queryable,
  paymentId: string,
  input: { readonly at: Date; readonly railEventId: string },
): Promise<void> {
  await appendEvent(tx, paymentId, 'funds.available', { at: input.at.toISOString(), railEventId: input.railEventId });
}

export async function fundsStateOf(sql: Queryable, paymentId: string): Promise<{ pending: boolean; available: boolean }> {
  const rows = await sql<Array<{ pending: boolean; available: boolean }>>`
    SELECT
      EXISTS (SELECT 1 FROM pay.payment_events WHERE payment_id = ${paymentId} AND event = 'funds.pending') AS pending,
      EXISTS (SELECT 1 FROM pay.payment_events WHERE payment_id = ${paymentId} AND event = 'funds.available') AS available
  `;
  return { pending: Boolean(rows[0]?.pending), available: Boolean(rows[0]?.available) };
}

export async function fundsHeldOf(sql: Queryable, paymentId: string): Promise<{ held: boolean; availableOn: string | null }> {
  const rows = await sql<Array<{ pending: boolean; available: boolean; available_on: string | null }>>`
    SELECT
      EXISTS (SELECT 1 FROM pay.payment_events WHERE payment_id = ${paymentId} AND event = 'funds.pending') AS pending,
      EXISTS (SELECT 1 FROM pay.payment_events WHERE payment_id = ${paymentId} AND event = 'funds.available') AS available,
      (SELECT payload->>'availableOn' FROM pay.payment_events
        WHERE payment_id = ${paymentId} AND event = 'funds.pending' ORDER BY seq DESC LIMIT 1) AS available_on
  `;
  const row = rows[0];
  const held = Boolean(row?.pending) && !row?.available;
  return { held, availableOn: held ? (row?.available_on ?? null) : null };
}

export async function heldClearingOf(
  sql: Sql,
  merchantId: string,
  assetId?: string,
  run?: { readonly settlementId: string; readonly from: Date; readonly to: Date },
): Promise<HeldClearing[]> {
  const rows = await sql<
    Array<{
      id: string;
      currency: string;
      captured: string;
      refunded: string;
      available_on: string | null;
      settlement_id: string | null;
      captured_at: Date | null;
    }>
  >`
    SELECT p.id, p.currency,
           (SELECT s.payload->>'settlementId' FROM pay.payment_events s
             WHERE s.payment_id = p.id AND s.event = 'settlement.included'
               AND NOT EXISTS (
                 SELECT 1 FROM pay.payment_events r
                  WHERE r.payment_id = s.payment_id AND r.event = 'settlement.released'
                    AND r.payload->>'settlementId' = s.payload->>'settlementId'
               )
             ORDER BY s.seq DESC LIMIT 1) AS settlement_id,
           (SELECT MIN(e.ts) FROM pay.payment_events e WHERE e.payment_id = p.id AND e.event = 'captured') AS captured_at,
           COALESCE((SELECT SUM((e.payload->>'amount')::numeric) FROM pay.payment_events e
                      WHERE e.payment_id = p.id AND e.event = 'captured'), 0)::text AS captured,
           COALESCE((SELECT SUM((e.payload->>'amount')::numeric) FROM pay.payment_events e
                      WHERE e.payment_id = p.id AND e.event = 'refunded'), 0)::text AS refunded,
           (SELECT e.payload->>'availableOn' FROM pay.payment_events e
             WHERE e.payment_id = p.id AND e.event = 'funds.pending' ORDER BY e.seq DESC LIMIT 1) AS available_on
      FROM pay.payments p
     WHERE p.merchant_id = ${merchantId}
       AND (${assetId ?? null}::text IS NULL OR p.currency = ${assetId ?? null})
       AND p.status = 'captured'
       AND EXISTS (SELECT 1 FROM pay.payment_events e WHERE e.payment_id = p.id AND e.event = 'funds.pending')
       AND NOT EXISTS (SELECT 1 FROM pay.payment_events e WHERE e.payment_id = p.id AND e.event = 'funds.available')
     ORDER BY p.created_at, p.id
  `;
  const inRun = (r: (typeof rows)[number]) =>
    !run ||
    r.settlement_id === run.settlementId ||
    (r.settlement_id === null && r.captured_at !== null && r.captured_at >= run.from && r.captured_at < run.to);
  const out: HeldClearing[] = [];
  for (const r of rows) {
    const net = parseAmount(r.captured) - parseAmount(r.refunded);
    if (net <= 0n || !inRun(r)) continue;
    out.push({
      paymentId: r.id,
      amount: formatAmount(net),
      assetId: r.currency,
      availableOn: r.available_on,
      ...(r.settlement_id ? { settlementId: r.settlement_id } : {}),
    });
  }
  return out;
}

export async function heldInSettlementOf(sql: Queryable, settlementId: string): Promise<HeldClearing[]> {
  const rows = await sql<Array<{ payment_id: string; amount: string; asset_id: string; available_on: string | null }>>`
    SELECT s.payment_id, s.payload->>'amount' AS amount, s.payload->>'assetId' AS asset_id,
           (SELECT f.payload->>'availableOn' FROM pay.payment_events f
             WHERE f.payment_id = s.payment_id AND f.event = 'funds.pending' ORDER BY f.seq DESC LIMIT 1) AS available_on
      FROM pay.payment_events s
      JOIN pay.payments p ON p.id = s.payment_id
     WHERE s.event = 'settlement.included' AND s.payload->>'settlementId' = ${settlementId}
       AND p.status <> 'disputed'
       AND NOT EXISTS (
         SELECT 1 FROM pay.payment_events r
          WHERE r.payment_id = s.payment_id AND r.event = 'settlement.released'
            AND r.payload->>'settlementId' = ${settlementId}
       )
       AND EXISTS (SELECT 1 FROM pay.payment_events f WHERE f.payment_id = s.payment_id AND f.event = 'funds.pending')
       AND NOT EXISTS (SELECT 1 FROM pay.payment_events f WHERE f.payment_id = s.payment_id AND f.event = 'funds.available')
     ORDER BY s.payment_id
  `;
  return rows.map((r) => ({
    paymentId: r.payment_id,
    amount: r.amount,
    assetId: r.asset_id,
    availableOn: r.available_on,
    settlementId,
  }));
}

export function clearingPendingMessage(settlementId: string, held: readonly HeldClearing[]): string {
  let total = 0n;
  for (const h of held) total += parseAmount(h.amount);
  const asset = held[0]?.assetId ?? '';
  return `Settlement ${settlementId} is still clearing: ${formatAmount(total)} ${asset} the rail has not made available yet, so there is nothing to pay out`;
}
