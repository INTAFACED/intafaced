import { type PayCap } from '@intafaced/contracts/merchant-control';
import { type PayExportKind } from '@intafaced/contracts/pay-portal-reads';
import type { ProcedureInput } from '@intafaced/contracts/procedure';
import { type PortalTools } from '../api-tools';
import { PAY_PAYMENT_LIST, PAY_PAYMENT_REFUNDS_GET, PAY_PAYMENT_REFUNDS_LIST } from '@intafaced/contracts/pay-payment-procedures';
import {
  PAY_MERCHANT_CONTROL_GET,
  PAY_MERCHANT_CONTROL_RESERVE,
  PAY_MERCHANT_CONTROL_TOP_UP_OPTIONS,
  PAY_MERCHANT_CONTROL_USAGE,
  PAY_MERCHANT_CONTROL_PRICING_PREVIEW,
  PAY_MERCHANT_CONTROL_APPROVALS_CANCEL,
  PAY_MERCHANT_CONTROL_APPROVALS_REQUEST,
  PAY_MERCHANT_CONTROL_LIMITS_OPEN,
  PAY_MERCHANT_CONTROL_LIMITS_WITHDRAW,
  PAY_MERCHANT_CONTROL_PRICING_HISTORY,
  PAY_MERCHANT_CONTROL_APPROVALS_LIST,
  PAY_MERCHANT_CONTROL_TIERS_LIST,
  PAY_MERCHANT_CONTROL_APPROVALS_DECIDE,
  PAY_MERCHANT_CONTROL_LIMITS_REQUEST_INCREASE,
} from '@intafaced/contracts/pay-merchant-control-procedures';
import {
  PAY_SETTLEMENT_LINES,
  PAY_SETTLEMENT_CLEARING,
  PAY_SETTLEMENT_LIFECYCLE,
  PAY_SETTLEMENT_PAYOUT,
  PAY_SETTLEMENT_GET,
  PAY_SETTLEMENT_LIST,
} from '@intafaced/contracts/pay-settlement-procedures';
import {
  PAY_MERCHANT_STATEMENT_LIST,
  PAY_MERCHANT_PAYOUT_DESTINATIONS_LIST,
  PAY_MERCHANT_PAYOUT_DESTINATIONS_CANCEL_HOLD,
  PAY_MERCHANT_PAYOUT_DESTINATIONS_SET_DEFAULT,
  PAY_MERCHANT_PAYOUT_DESTINATIONS_REMOVE,
  PAY_MERCHANT_PAYOUT_DESTINATIONS_ADD,
} from '@intafaced/contracts/pay-merchant-procedures';
import {
  PAY_CONVERSION_LIST,
  PAY_CONVERSION_GET,
  PAY_CONVERSION_QUOTE,
  PAY_CONVERSION_EXECUTE,
} from '@intafaced/contracts/pay-conversion-procedures';
import { PAY_MERCHANT_OPS_EXPORTS_CREATE, PAY_MERCHANT_OPS_PAYOUTS_LIST } from '@intafaced/contracts/pay-merchant-ops-procedures';
import { PAY_MERCHANT_ANALYTICS_FEES } from '@intafaced/contracts/pay-merchant-analytics-procedures';

export type ListQuery = { status?: string; assetId?: string; from?: string; to?: string; search?: string };
const only = (q: ListQuery) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== ''));

export const moneyApi = ({ queryRecord, mutateRecord }: PortalTools) => ({
  settlement: (settlementId: string, signal?: AbortSignal) => queryRecord(PAY_SETTLEMENT_GET, { settlementId }, signal),
  control: (merchantId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CONTROL_GET, { merchantId }, signal),
  reserve: (merchantId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CONTROL_RESERVE, { merchantId }, signal),
  topUpOptions: (merchantId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CONTROL_TOP_UP_OPTIONS, { merchantId }, signal),
  usage: (merchantId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CONTROL_USAGE, { merchantId }, signal),
  pricingPreview: (input: { merchantId: string; assetCode: string; amount: string; monthlyVolume?: string; conversion?: boolean }) =>
    queryRecord(PAY_MERCHANT_CONTROL_PRICING_PREVIEW, input),
  approvals: async (merchantId: string, status: string, signal?: AbortSignal) => {
    const result = await queryRecord(
      PAY_MERCHANT_CONTROL_APPROVALS_LIST,
      {
        merchantId,
        limit: 200,
        ...(status ? { status: status as ProcedureInput<typeof PAY_MERCHANT_CONTROL_APPROVALS_LIST>['status'] } : {}),
      },
      signal,
    );
    return result.ok ? { ok: true as const, data: result.data.items } : result;
  },
  decideApproval: (input: { approvalId: string; decision: 'approve' | 'reject'; expectedPayloadHash: string; reason: string }) =>
    mutateRecord(PAY_MERCHANT_CONTROL_APPROVALS_DECIDE, input),
  cancelApproval: (input: { approvalId: string; reason: string }) => mutateRecord(PAY_MERCHANT_CONTROL_APPROVALS_CANCEL, input),

  settlementPage: (merchantId: string, q: ListQuery, cursor: string | undefined, signal?: AbortSignal) =>
    queryRecord(PAY_SETTLEMENT_LIST, { merchantId, limit: 25, ...only(q), ...(cursor ? { cursor } : {}) }, signal),
  settlementLines: (settlementId: string, cursor: string | undefined, signal?: AbortSignal) =>
    queryRecord(PAY_SETTLEMENT_LINES, { settlementId, limit: 25, ...(cursor ? { cursor } : {}) }, signal),
  clearing: (merchantId: string, signal?: AbortSignal) => queryRecord(PAY_SETTLEMENT_CLEARING, { merchantId }, signal),
  settlementLifecycle: (settlementId: string, signal?: AbortSignal) => queryRecord(PAY_SETTLEMENT_LIFECYCLE, { settlementId }, signal),
  payoutPage: (q: ListQuery, cursor: string | undefined, signal?: AbortSignal, limit = 25) =>
    queryRecord(PAY_MERCHANT_OPS_PAYOUTS_LIST, { limit, ...only(q), ...(cursor ? { cursor } : {}) }, signal),
  statementPage: (merchantId: string, q: ListQuery, cursor: string | undefined, signal?: AbortSignal, limit = 50) =>
    queryRecord(PAY_MERCHANT_STATEMENT_LIST, { merchantId, limit, ...only(q), ...(cursor ? { cursor } : {}) }, signal),
  refundPage: (merchantId: string, q: ListQuery & { paymentId?: string }, cursor: string | undefined, signal?: AbortSignal) =>
    queryRecord(PAY_PAYMENT_REFUNDS_LIST, { merchantId, limit: 25, ...only(q), ...(cursor ? { cursor } : {}) }, signal),
  refundGet: (refundEventId: string, signal?: AbortSignal) => queryRecord(PAY_PAYMENT_REFUNDS_GET, { refundEventId }, signal),
  destinationPage: (merchantId: string, cursor: string | undefined, signal?: AbortSignal) =>
    queryRecord(PAY_MERCHANT_PAYOUT_DESTINATIONS_LIST, { merchantId, limit: 50, ...(cursor ? { cursor } : {}) }, signal),
  destinationAdd: (input: { merchantId: string; railId: string; kind: string; ref: string }) =>
    mutateRecord(PAY_MERCHANT_PAYOUT_DESTINATIONS_ADD, input),
  destinationCancelHold: (input: { merchantId: string; destinationId: string }) =>
    mutateRecord(PAY_MERCHANT_PAYOUT_DESTINATIONS_CANCEL_HOLD, input),
  destinationSetDefault: (input: { merchantId: string; destinationId: string }) =>
    mutateRecord(PAY_MERCHANT_PAYOUT_DESTINATIONS_SET_DEFAULT, input),
  destinationRemove: (input: { merchantId: string; destinationId: string }) => mutateRecord(PAY_MERCHANT_PAYOUT_DESTINATIONS_REMOVE, input),
  approvalPage: (merchantId: string, q: ListQuery, cursor: string | undefined, signal?: AbortSignal) =>
    queryRecord(PAY_MERCHANT_CONTROL_APPROVALS_LIST, { merchantId, limit: 50, ...only(q), ...(cursor ? { cursor } : {}) }, signal),
  refundablePayments: (merchantId: string, search: string, signal?: AbortSignal) =>
    queryRecord(PAY_PAYMENT_LIST, { merchantId, limit: 10, ...(search ? { search } : {}) }, signal),

  requestPayoutApproval: (input: { merchantId: string; settlementId: string; railId: string }) =>
    mutateRecord(PAY_MERCHANT_CONTROL_APPROVALS_REQUEST, input),
  sendPayout: (input: { settlementId: string; railId: string }) => mutateRecord(PAY_SETTLEMENT_PAYOUT, input),

  limitOpen: (merchantId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CONTROL_LIMITS_OPEN, { merchantId }, signal),
  limitRequestIncrease: (input: { merchantId: string; requestId: string; caps: PayCap[]; reason: string }) =>
    mutateRecord(PAY_MERCHANT_CONTROL_LIMITS_REQUEST_INCREASE, input),
  limitWithdraw: (input: { merchantId: string; requestId: string; reason: string }) =>
    mutateRecord(PAY_MERCHANT_CONTROL_LIMITS_WITHDRAW, input),
  tiersList: (merchantId: string, signal?: AbortSignal) => queryRecord(PAY_MERCHANT_CONTROL_TIERS_LIST, { merchantId }, signal),
  pricingHistory: (merchantId: string, signal?: AbortSignal) =>
    queryRecord(PAY_MERCHANT_CONTROL_PRICING_HISTORY, { merchantId, limit: 50 }, signal),

  feeRates: (input: { merchantId: string; from: string; to: string; assetId?: string }, signal?: AbortSignal) =>
    queryRecord(PAY_MERCHANT_ANALYTICS_FEES, { ...input, bucket: 'day', limit: 1 }, signal),

  conversionList: (merchantId: string, signal?: AbortSignal) => queryRecord(PAY_CONVERSION_LIST, { merchantId, limit: 50 }, signal),
  conversionGet: (conversionId: string, signal?: AbortSignal) => queryRecord(PAY_CONVERSION_GET, { conversionId }, signal),
  conversionQuote: (input: { merchantId: string; settlementId: string; fromAsset: string; toAsset: string; fromAmount: string }) =>
    mutateRecord(PAY_CONVERSION_QUOTE, input),
  conversionExecute: (input: { requestId: string; quoteId: string }) => mutateRecord(PAY_CONVERSION_EXECUTE, input),

  moneyExportCreate: (input: {
    requestId: string;
    kind: PayExportKind;
    filters: { from?: string; to?: string; status?: string; assetId?: string };
  }) => mutateRecord(PAY_MERCHANT_OPS_EXPORTS_CREATE, input),
});
