import type { Queryable } from '@intafaced/db';
import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { z } from 'zod';

export type LinkOverpaymentReason = 'invoice_void' | 'invoice_paid' | 'link_inactive' | 'link_used_up' | 'invoice_link_expired';

export interface LinkOverpaymentAlert {
  paymentId: string;
  linkId: string;
  merchantId: string;
  reason: LinkOverpaymentReason;
  usesBefore: number;
  maxUses: number | null;
  amount: string;
  currency: string;
}

let sink: (alert: LinkOverpaymentAlert) => void = () => undefined;

export function setLinkOverpaymentSink(next: ((alert: LinkOverpaymentAlert) => void) | null): void {
  sink = next ?? (() => undefined);
}

export interface CountedLink {
  usesBefore: number;
  maxUses: number | null;
  active: boolean;
  expired: boolean;
  invoiceStatus: string | null;
  invoicePaymentId: string | null;
}

export function linkOverpaymentReason(link: CountedLink, paymentId: string): LinkOverpaymentReason | null {
  if (link.invoiceStatus === 'void') return 'invoice_void';
  if (link.invoiceStatus === 'paid' && link.invoicePaymentId !== paymentId) return 'invoice_paid';
  if (link.maxUses !== null && link.usesBefore >= link.maxUses) return 'link_used_up';
  if (link.maxUses !== null && !link.active) return 'link_inactive';
  if (link.invoiceStatus !== null && link.expired) return 'invoice_link_expired';
  return null;
}

const CountedLinkRow = z.object({
  merchant_id: z.string(),
  uses_before: z.number().int(),
  max_uses: z.number().int().nullable(),
  active: z.boolean(),
  expired: z.boolean(),
  invoice_status: z.string().nullable(),
  invoice_payment_id: z.string().nullable(),
});

export async function countLinkUse(
  tx: Queryable,
  linkId: string,
  payment: { id: string; amount: Amount; currency: string },
): Promise<void> {
  const rows = CountedLinkRow.array().parse(
    await tx`
      WITH counted AS (
        UPDATE pay.payment_links SET uses = uses + 1 WHERE id = ${linkId}
        RETURNING id, merchant_id, uses - 1 AS uses_before, max_uses, active, expires_at
      )
      SELECT c.merchant_id, c.uses_before::int AS uses_before, c.max_uses::int AS max_uses, c.active,
             coalesce(c.expires_at < now(), false) AS expired,
             i.status AS invoice_status, i.payment_id AS invoice_payment_id
        FROM counted c
        LEFT JOIN pay.merchant_invoices i ON i.payment_link_id = c.id
    `,
  );
  const row = rows[0];
  if (!row) return;
  const reason = linkOverpaymentReason(
    {
      usesBefore: row.uses_before,
      maxUses: row.max_uses,
      active: row.active,
      expired: row.expired,
      invoiceStatus: row.invoice_status,
      invoicePaymentId: row.invoice_payment_id,
    },
    payment.id,
  );
  if (!reason) return;
  const amount = formatAmount(payment.amount);
  await tx`
    INSERT INTO pay.link_overpayments (payment_id, link_id, merchant_id, reason, uses_before, max_uses, amount, currency)
    VALUES (${payment.id}, ${linkId}, ${row.merchant_id}, ${reason}, ${row.uses_before}, ${row.max_uses},
            ${amount}::numeric, ${payment.currency})
    ON CONFLICT (payment_id) DO NOTHING
  `;
  try {
    sink({
      paymentId: payment.id,
      linkId,
      merchantId: row.merchant_id,
      reason,
      usesBefore: row.uses_before,
      maxUses: row.max_uses,
      amount,
      currency: payment.currency,
    });
  } catch {
    return;
  }
}

const CountRow = z.object({ n: z.number().int() });

export async function payableOnLink(tx: Queryable, linkId: string): Promise<number> {
  const [row] = CountRow.array().parse(
    await tx`
      SELECT COUNT(*)::int AS n
        FROM pay.checkout_sessions s
        JOIN pay.payments p ON p.id = s.payment_id
       WHERE s.link_id = ${linkId} AND s.status IN ('open', 'expired') AND p.status IN ('created', 'authorized')
    `,
  );
  return row?.n ?? 0;
}
