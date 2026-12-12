import { z } from 'zod';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { identitySecretSet } from './identity-grounding-honesty.js';

const SUPPORT_ORDER_STATUSES = [
  'pending',
  'open',
  'filled',
  'cancelled',
  'rejected',
  'expired',
  'recovery_required',
  'hold_unknown',
] as const;

export type SupportOrderStatus = (typeof SUPPORT_ORDER_STATUSES)[number];

const decimalString = z
  .string({ error: (issue) => (issue.input === undefined ? undefined : 'JS number refused — amounts are decimal strings') })
  .regex(/^\d+(\.\d{1,18})?$/, 'amounts are decimal strings with at most 18 decimal places');

export const supportOrderSnapshotSchema = z
  .object({
    orderId: z.string().guid(),
    userId: z.string().guid(),
    status: z.enum(SUPPORT_ORDER_STATUSES),
    symbol: z.string().regex(/^[A-Z0-9][A-Z0-9./_-]{0,40}$/),
    side: z.enum(['buy', 'sell']),
    filledQuantity: decimalString,
    feeAsset: z.string().regex(/^[A-Z0-9]{1,16}$/),
    feeAmount: decimalString,
  })
  .strict();

export type SupportOrderSnapshot = z.infer<typeof supportOrderSnapshotSchema>;

export type TicketOrderUnknownReason = 'trade_silent' | 'matcher_down';

export type TicketOrderReadResult =
  | { kind: 'order'; order: SupportOrderSnapshot }
  | { kind: 'unknown'; reason: TicketOrderUnknownReason }
  | { kind: 'missing' }
  | { kind: 'fee_mixed'; owner: SupportOrderOwner };

const supportOrderOwnerSchema = z
  .object({ orderId: z.string().guid(), userId: z.string().guid(), status: z.enum(SUPPORT_ORDER_STATUSES) })
  .strip();
export type SupportOrderOwner = z.infer<typeof supportOrderOwnerSchema>;

export interface TicketOrderSource {
  read(orderId: string): Promise<TicketOrderReadResult>;
}

export const ticketOrderReadSchema = z.discriminatedUnion('outcome', [
  z
    .object({
      outcome: z.literal('read'),
      orderId: z.string().guid(),
      status: z.enum(SUPPORT_ORDER_STATUSES),
      symbol: z.string(),
      side: z.enum(['buy', 'sell']),
      filledQuantity: decimalString,
      feeAsset: z.string(),
      feeAmount: decimalString,
    })
    .strict(),
  z
    .object({
      outcome: z.literal('unknown'),
      orderId: z.string().guid(),
      reason: z.enum(['trade_silent', 'matcher_down']),
      cancelled: z.literal(false),
    })
    .strict(),
]);

export type TicketOrderRead = z.infer<typeof ticketOrderReadSchema>;

export const SUPPORT_ORDER_USER_MISMATCH = 'support.order.user_mismatch' as const;

export class DarkTicketOrderSource implements TicketOrderSource {
  async read(_orderId: string): Promise<TicketOrderReadResult> {
    return { kind: 'unknown', reason: 'trade_silent' };
  }
}

const SUPPORT_ORDER_READ_PATH = '/internal/orders/';

export function createTicketOrderClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): TicketOrderSource {
  if (!identitySecretSet(internalSecret)) return new DarkTicketOrderSource();

  const url = baseUrl.replace(/\/$/, '');
  const sign = serviceCallSigner({ service: 'svc-support', audience: 'svc-trade', legacySecret: internalSecret, s2s });

  return {
    async read(orderId: string): Promise<TicketOrderReadResult> {
      let response: Response;
      try {
        const target = `${url}${SUPPORT_ORDER_READ_PATH}${encodeURIComponent(orderId)}`;
        response = await fetch(target, {
          method: 'GET',
          headers: {
            accept: 'application/json',
            ...sign('', { method: 'GET', url: new URL(target), contentType: '' }),
          },
          signal: AbortSignal.timeout(5_000),
        });
      } catch {
        return { kind: 'unknown', reason: 'trade_silent' };
      }

      if (response.status === 503) return { kind: 'unknown', reason: 'matcher_down' };

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return { kind: 'unknown', reason: 'trade_silent' };
      }

      if (!response.ok) {
        const code = typeof body === 'object' && body !== null && 'code' in body ? (body as { code?: unknown }).code : undefined;
        if (code === 'matcher_down') return { kind: 'unknown', reason: 'matcher_down' };
        if (response.status === 404 && code === 'trade.order_not_found') return { kind: 'missing' };
        if (response.status === 409 && code === 'trade.order_fee_mixed') {
          const owner = supportOrderOwnerSchema.safeParse(body);
          if (owner.success && owner.data.orderId === orderId) return { kind: 'fee_mixed', owner: owner.data };
        }
        return { kind: 'unknown', reason: 'trade_silent' };
      }

      const parsed = supportOrderSnapshotSchema.safeParse(body);
      if (!parsed.success || parsed.data.orderId !== orderId) return { kind: 'unknown', reason: 'trade_silent' };
      return { kind: 'order', order: parsed.data };
    },
  };
}
