import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { formatAmount } from '@intafaced/ledger-client';
import { writeAudit } from '../control/audit.js';
import type { RailEvent } from '../rails/rail-adapter.js';
import type { PaymentStatus } from '../payment-service.js';

export const WEBHOOK_EVENT_CONFLICT_KIND = 'pay.webhook_event_conflict';
export const WEBHOOK_CAPTURE_AFTER_FAILURE_KIND = 'pay.webhook_capture_after_failure';

export interface DeliveryFacts {
  readonly paymentId: string;
  readonly type: string;
  readonly railRef: string;
  readonly amount: string | null;
  readonly assetId: string | null;
  readonly failureCode: string | null;
}

export function deliveryFactsOf(paymentId: string, event: RailEvent): DeliveryFacts {
  return {
    paymentId,
    type: event.type,
    railRef: event.railRef,
    amount: event.amount === undefined ? null : formatAmount(event.amount),
    assetId: event.assetId ?? null,
    failureCode: event.failureCode ?? null,
  };
}

export function markerPayloadOf(event: RailEvent): Record<string, string | null> {
  return {
    type: event.type,
    railRef: event.railRef,
    amount: event.amount === undefined ? null : formatAmount(event.amount),
    assetId: event.assetId ?? null,
    occurredAt: event.occurredAt.toISOString(),
    failureCode: event.failureCode ?? null,
  };
}

const MarkerRow = z.object({
  payment_id: z.string(),
  payload: z.record(z.string(), z.unknown()).nullable(),
});
type MarkerRow = z.infer<typeof MarkerRow>;

const AuditIdRow = z.object({ id: z.string() });

const textOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export function storedFactsOf(row: MarkerRow): DeliveryFacts {
  const p = row.payload ?? {};
  return {
    paymentId: row.payment_id,
    type: textOrNull(p.type) ?? '',
    railRef: textOrNull(p.railRef) ?? '',
    amount: textOrNull(p.amount),
    assetId: textOrNull(p.assetId),
    failureCode: textOrNull(p.failureCode),
  };
}

export function sameDelivery(a: DeliveryFacts, b: DeliveryFacts): boolean {
  return (
    a.paymentId === b.paymentId &&
    a.type === b.type &&
    a.railRef === b.railRef &&
    a.amount === b.amount &&
    a.assetId === b.assetId &&
    a.failureCode === b.failureCode
  );
}

export async function markerOf(sql: Sql, deliveryKey: string): Promise<DeliveryFacts | null> {
  const rows = MarkerRow.array().parse(
    await sql`SELECT payment_id::text AS payment_id, payload FROM pay.payment_events WHERE rail_event_id = ${deliveryKey} LIMIT 1`,
  );
  return rows[0] ? storedFactsOf(rows[0]) : null;
}

function fingerprintOf(facts: DeliveryFacts): string {
  return createHash('sha256')
    .update(JSON.stringify([facts.paymentId, facts.type, facts.railRef, facts.amount, facts.assetId, facts.failureCode]))
    .digest('hex');
}

interface RailEventRecord {
  readonly kind: string;
  readonly railId: string;
  readonly railEventId: string;
  readonly merchantId: string;
  readonly reason: string;
  readonly before: Record<string, unknown>;
  readonly incoming: DeliveryFacts;
}

async function recordOnce(sql: Sql, record: RailEventRecord): Promise<void> {
  const fingerprint = fingerprintOf(record.incoming);
  const existing = AuditIdRow.array().parse(
    await sql`
      SELECT id::text AS id FROM pay.control_audit
       WHERE kind = ${record.kind}
         AND after->>'railEventId' = ${record.railEventId}
         AND after->>'fingerprint' = ${fingerprint}
       LIMIT 1
    `,
  );
  if (existing.length > 0) return;
  await writeAudit(sql, {
    scope: 'merchant',
    scopeId: record.merchantId,
    merchantId: record.merchantId,
    kind: record.kind,
    outcome: 'conflict',
    actorId: `rail:${record.railId}`,
    reason: record.reason,
    before: record.before,
    after: { ...record.incoming, railEventId: record.railEventId, fingerprint },
  });
}

export function recordWebhookEventConflict(
  sql: Sql,
  input: {
    readonly railId: string;
    readonly railEventId: string;
    readonly merchantId: string;
    readonly stored: DeliveryFacts;
    readonly incoming: DeliveryFacts;
  },
): Promise<void> {
  return recordOnce(sql, {
    kind: WEBHOOK_EVENT_CONFLICT_KIND,
    railId: input.railId,
    railEventId: input.railEventId,
    merchantId: input.merchantId,
    reason: 'a rail delivery reused an event id already recorded for a different delivery; nothing was applied for it',
    before: { ...input.stored },
    incoming: input.incoming,
  });
}

export function recordCaptureAfterFailure(
  sql: Sql,
  input: {
    readonly railId: string;
    readonly railEventId: string;
    readonly merchantId: string;
    readonly status: PaymentStatus;
    readonly incoming: DeliveryFacts;
  },
): Promise<void> {
  return recordOnce(sql, {
    kind: WEBHOOK_CAPTURE_AFTER_FAILURE_KIND,
    railId: input.railId,
    railEventId: input.railEventId,
    merchantId: input.merchantId,
    reason: 'the rail reported a capture for a payment already marked failed; the failure stands and nothing was booked',
    before: { status: input.status },
    incoming: input.incoming,
  });
}

export function lostToFailure(err: unknown): boolean {
  if (!(err instanceof Error) || !('code' in err) || err.code !== 'pay.invalid_transition') return false;
  const detail: unknown = 'detail' in err ? err.detail : undefined;
  return typeof detail === 'object' && detail !== null && 'from' in detail && detail.from === 'failed';
}
