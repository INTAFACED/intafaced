import type { Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { TRPCError } from '@intafaced/contracts/trpc';
import type { Amount } from '@intafaced/ledger-client';

export class PayGuardRefusal extends Error {
  afterRollback?: () => Promise<void>;
  constructor(
    readonly code: `pay.guard_${string}`,
    readonly kind: 'refused' | 'unavailable',
    readonly remaining?: Readonly<Record<string, string>>,
  ) {
    super(code);
    this.name = 'PayGuardRefusal';
  }
}

export function guardRefusalToTrpc(err: PayGuardRefusal): TRPCError {
  return new TRPCError({ code: err.kind === 'unavailable' ? 'SERVICE_UNAVAILABLE' : 'FORBIDDEN', message: err.code, cause: err });
}

export async function settleGuardRefusal(error: unknown): Promise<void> {
  if (!(error instanceof PayGuardRefusal) || !error.afterRollback) return;
  const followUp = error.afterRollback;
  error.afterRollback = undefined;
  try {
    await followUp();
  } catch {
  }
}

const RETRYABLE_PG = new Set(['40001', '40P01']);

function toRefusal(error: unknown): unknown {
  if (error instanceof PayGuardRefusal) return error;
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && RETRYABLE_PG.has(code)) return error;
  const refusal = new PayGuardRefusal('pay.guard_unavailable', 'unavailable');
  Object.defineProperty(refusal, 'internal', { value: error, enumerable: false });
  return refusal;
}

export type GuardReplayReason =
  | 'payment_exists'
  | 'already_authorized'
  | 'already_captured'
  | 'ledger_already_booked'
  | 'refund_already_completed'
  | 'window_already_frozen'
  | 'window_frozen_not_posted'
  | 'payout_hold_booked'
  | 'withdrawal_already_sent'
  | 'withdrawal_rail_outcome_recorded'
  | 'withdrawal_hold_booked'
  | 'withdrawal_internal_send_asked';

export type GuardReplay = { readonly kind: 'fresh' } | { readonly kind: 'replay' | 'recovery'; readonly reason: GuardReplayReason };

export const FRESH: GuardReplay = Object.freeze({ kind: 'fresh' as const });

export interface PaymentAdmitContext {
  readonly tx: Queryable;
  readonly kind: 'payment.create' | 'payment.authorize' | 'payment.capture';
  readonly paymentId: string;
  readonly merchantId: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly replay: GuardReplay;
}

export interface PaymentCaptureBookedContext {
  readonly tx: Queryable;
  readonly paymentId: string;
  readonly merchantId: string;
  readonly assetId: string;
  readonly amount: Amount;
  readonly at?: Date;
}

export interface PayoutAdmitContext {
  readonly tx: Sql;
  readonly settlementId: string;
  readonly merchantId: string;
  readonly assetId: string;
  readonly amount: Amount;
  readonly railId: string;
  readonly destination: { readonly kind: string; readonly ref: string };
  readonly attempt: number;
  readonly replay: GuardReplay;
}

export interface PayoutExecuteContext {
  readonly sql: Sql;
  readonly settlementId: string;
  readonly merchantId: string;
  readonly assetId: string;
  readonly amount: Amount;
  readonly railId: string;
  readonly destination: { readonly kind: string; readonly ref: string };
  readonly attempt: number;
  readonly replay: GuardReplay;
}

export interface SettlementRunContext {
  readonly sql: Sql;
  readonly phase: 'prepare' | 'post';
  readonly merchantId?: string;
  readonly assetId?: string;
  readonly window?: string;
  readonly settlementId?: string;
  readonly replay: GuardReplay;
}

export interface ConversionContext {
  readonly sql: Sql;
  readonly tx: Queryable;
  readonly merchantId: string;
  readonly settlementId: string;
  readonly fromAsset: string;
  readonly toAsset: string;
  readonly fromAmount: Amount;
  readonly replay: GuardReplay;
}

export interface RefundContext {
  readonly tx: Queryable;
  readonly paymentId: string;
  readonly merchantId: string;
  readonly assetId: string;
  readonly amount: Amount;
  readonly refundId?: string;
  readonly replay: GuardReplay;
}

export interface UserMoneyWithdrawalContext {
  readonly tx: Sql;
  readonly userId: string;
  readonly assetId: string;
  readonly amount: Amount;
  readonly fee?: Amount;
  readonly rail: string;
  readonly networkId?: string | null;
  readonly destination: { readonly kind: string; readonly ref: string };
  readonly clientRef: string;
  readonly stopAfterHold?: boolean;
  readonly replay: GuardReplay;
}

export interface PayGuards {
  beforePaymentAdmit(ctx: PaymentAdmitContext): Promise<void>;
  afterPaymentCaptureBooked(ctx: PaymentCaptureBookedContext): Promise<void>;
  beforePayoutAdmit(ctx: PayoutAdmitContext): Promise<void>;
  beforePayoutExecute(ctx: PayoutExecuteContext): Promise<void>;
  beforeSettlementRun(ctx: SettlementRunContext): Promise<void>;
  beforeConversion(ctx: ConversionContext): Promise<void>;
  beforeRefund(ctx: RefundContext): Promise<void>;
  beforeUserMoneyWithdrawal(ctx: UserMoneyWithdrawalContext): Promise<void>;
}

export type PayGuardName = keyof PayGuards;
export const PAY_GUARD_NAMES = [
  'beforePaymentAdmit',
  'afterPaymentCaptureBooked',
  'beforePayoutAdmit',
  'beforePayoutExecute',
  'beforeSettlementRun',
  'beforeConversion',
  'beforeRefund',
  'beforeUserMoneyWithdrawal',
] as const satisfies readonly PayGuardName[];

export type PartialPayGuards = Partial<PayGuards>;

const noop = async (): Promise<void> => undefined;

export const NOOP_GUARDS: PayGuards = Object.freeze({
  beforePaymentAdmit: noop,
  afterPaymentCaptureBooked: noop,
  beforePayoutAdmit: noop,
  beforePayoutExecute: noop,
  beforeSettlementRun: noop,
  beforeConversion: noop,
  beforeRefund: noop,
  beforeUserMoneyWithdrawal: noop,
});

export function composeGuards(...parts: readonly PartialPayGuards[]): PayGuards {
  const run = <C>(name: PayGuardName) => {
    const chain = parts.map((p) => p[name]).filter((fn): fn is NonNullable<typeof fn> => typeof fn === 'function');
    if (chain.length === 0) return noop;
    return async (ctx: C): Promise<void> => {
      for (const fn of chain) {
        try {
          await (fn as (c: C) => Promise<void>)(ctx);
        } catch (error) {
          throw toRefusal(error);
        }
      }
    };
  };
  return {
    beforePaymentAdmit: run<PaymentAdmitContext>('beforePaymentAdmit'),
    afterPaymentCaptureBooked: run<PaymentCaptureBookedContext>('afterPaymentCaptureBooked'),
    beforePayoutAdmit: run<PayoutAdmitContext>('beforePayoutAdmit'),
    beforePayoutExecute: run<PayoutExecuteContext>('beforePayoutExecute'),
    beforeSettlementRun: run<SettlementRunContext>('beforeSettlementRun'),
    beforeConversion: run<ConversionContext>('beforeConversion'),
    beforeRefund: run<RefundContext>('beforeRefund'),
    beforeUserMoneyWithdrawal: run<UserMoneyWithdrawalContext>('beforeUserMoneyWithdrawal'),
  };
}
