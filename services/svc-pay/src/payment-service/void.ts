import { z } from 'zod';
import { transaction } from '@intafaced/db';
import { type RailResult } from '../rails/rail-adapter.js';
import { withMoneySpan, withRailSpan } from '../tracing.js';
import type { PayServiceInternal, PaymentView } from '../payment-service.js';
import { PayError, appendEvent, lockPayment, movePayment, railPayload, refuseUnusableRail } from './internal.js';

export const VOID_ID_MAX_LENGTH = 200;

const VoidedRow = z.object({ void_id: z.string().nullable() });

type Decided = { readonly kind: 'voided'; readonly view: PaymentView } | { readonly kind: 'refused'; readonly result: RailResult };

export async function voidAuthorization(
  svc: PayServiceInternal,
  paymentId: string,
  options: { voidId: string; reason?: string },
): Promise<PaymentView> {
  const voidId = options.voidId.trim();
  if (voidId.length === 0 || voidId.length > VOID_ID_MAX_LENGTH) {
    throw new PayError(`Void id must be 1 to ${VOID_ID_MAX_LENGTH} characters and not blank`, 'pay.invalid_void_id');
  }
  return withMoneySpan('pay.void', { operation: 'void', paymentId }, async () => {
    const decided = await transaction(
      svc.sql,
      async (tx): Promise<Decided> => {
        const row = await lockPayment(tx, paymentId);
        const prior = VoidedRow.array().parse(
          await tx`
            SELECT payload->>'voidId' AS void_id
              FROM pay.payment_events
             WHERE payment_id = ${row.id} AND event = 'voided'
             ORDER BY seq
             LIMIT 1
          `,
        );
        if (prior[0]) {
          if (prior[0].void_id === voidId) return { kind: 'voided', view: await svc.view(tx, row) };
          throw new PayError(
            `Payment ${row.id} was already voided under ${prior[0].void_id ?? 'another id'}; nothing was sent again`,
            'pay.void_id_conflict',
            { paymentId: row.id, voidId, voidedUnder: prior[0].void_id },
          );
        }
        if (row.status !== 'authorized') {
          throw new PayError(
            row.status === 'captured' || row.status === 'settled'
              ? `Payment ${row.id} is ${row.status}; money moved, so it is refunded, not voided`
              : `Payment ${row.id} is ${row.status}; only an authorized payment is voided`,
            'pay.invalid_transition',
            { from: row.status, to: 'failed', paymentId: row.id },
          );
        }
        if (!row.rail_ref) {
          throw new PayError(`Payment ${row.id} has no rail reference to void`, 'pay.invalid_transition', {
            from: row.status,
            to: 'failed',
            paymentId: row.id,
          });
        }
        const adapter = svc.rails.get(row.rail_adapter);
        const release = adapter.voidAuthorization?.bind(adapter);
        if (!release) {
          throw new PayError(
            `Rail "${row.rail_adapter}" cannot release an authorization, so payment ${row.id} stays authorized. Nothing was sent.`,
            'pay.void_unsupported',
            { paymentId: row.id, railId: row.rail_adapter },
          );
        }
        refuseUnusableRail(adapter, svc.now());

        const railRef = row.rail_ref;
        const result = await withRailSpan(adapter.id, 'void', async () =>
          release({ ref: railRef, voidId, ...(options.reason ? { reason: options.reason } : {}) }),
        );
        await appendEvent(tx, row.id, 'rail.void', { ...railPayload(result), voidId });
        if (!result.ok || result.status !== 'voided') return { kind: 'refused', result };

        await appendEvent(tx, row.id, 'voided', {
          voidId,
          amount: row.amount,
          railRef: result.railRef,
          ...(options.reason ? { reason: options.reason } : {}),
        });
        return { kind: 'voided', view: await svc.view(tx, await movePayment(tx, row, 'failed')) };
      },
      { isolation: 'read committed', maxAttempts: 1 },
    );

    if (decided.kind === 'refused') {
      throw new PayError(decided.result.failureReason ?? 'Rail did not release the authorization', 'pay.rail_failed', {
        paymentId,
        voidId,
        failureCode: decided.result.failureCode ?? (decided.result.ok ? `rail.status_${decided.result.status}` : 'rail.failed'),
      });
    }
    return decided.view;
  });
}
