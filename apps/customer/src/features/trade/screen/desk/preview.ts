import { LEAD_ORDER_REFUSALS } from '../../lead-mode';
import type { ApiResult } from '../../../../shared/api';
import type { Preview } from '../../trade-api';
import { parseAmount } from '../../../../shared/money';
import { classifyRefusal, fmtPrice, refusalCopy } from '../../../../data';
import type { RefusalContext } from '../../../../data';
import type { RefusalCopy } from '../../../../data/types';

export type Failure =
  { kind: 'refusal'; copy: RefusalCopy; tradingHold?: true; band?: { readonly low: string; readonly high: string } } | { kind: 'network' };

const OPEN_ORDER_CAPS = new Set(['trade.operator_throttle', 'trade.limit_max_open_orders', 'trade.open_orders_cap_unset']);

export function asReplacement(preview: Preview): Preview {
  const refusals = preview.refusals.filter((refusal) => !OPEN_ORDER_CAPS.has(refusal.code));
  return refusals.length === preview.refusals.length ? preview : { ...preview, refusals, orderable: refusals.length === 0 };
}

export function previewIsOrderable(preview: Preview): boolean {
  if (!preview.orderable || preview.refusals.length > 0) return false;
  if (preview.holdAsset === null || preview.holdAmount === null || preview.estimatedFee === null || preview.feeAsset === null) return false;
  try {
    return parseAmount(preview.holdAmount) > 0n;
  } catch {
    return false;
  }
}

export function previewFailure(preview: Preview, context: RefusalContext, tickSize?: string): Failure {
  const first = preview.refusals[0];
  const data = first?.data ?? {};
  const price = (value: string | undefined) => (value === undefined ? undefined : tickSize ? fmtPrice(value, tickSize) : value);
  const named: RefusalContext = {
    ...context,
    ...(data.low !== undefined ? { low: price(data.low) } : {}),
    ...(data.high !== undefined ? { high: price(data.high) } : {}),
    ...(data.cap !== undefined ? { cap: data.cap } : {}),
    ...(data.open !== undefined ? { open: data.open } : {}),
  };
  const failure = refusalFailure(first?.code ?? null, named);
  if (failure.kind === 'refusal' && first?.code === 'trade.price_band' && data.low !== undefined && data.high !== undefined)
    return { ...failure, band: { low: data.low, high: data.high } };
  return failure;
}

export function refusalFailure(code: string | null | undefined, context: RefusalContext): Failure {
  const copy = refusalCopy(code ?? 'unknown', context);
  return classifyRefusal(code) === 'tradingOnHold' ? { kind: 'refusal', copy, tradingHold: true } : { kind: 'refusal', copy };
}

export const isLedgerFrozen = (result: { code?: string }): boolean =>
  result.code === 'ledger.frozen' || classifyRefusal(result.code) === 'ordersPaused';

export function failureOf(result: Extract<ApiResult<unknown>, { ok: false }>, context: RefusalContext): Failure {
  if (isLedgerFrozen(result)) return refusalFailure('trade.orders_paused', context);
  if (result.reason === 'unauthorized') return refusalFailure('auth.required', context);
  const lead = result.code ? LEAD_ORDER_REFUSALS[result.code] : undefined;
  if (lead) return { kind: 'refusal', copy: { title: lead.title, body: lead.body, reference: `Reference ${result.code}` } };
  if (result.code) return refusalFailure(result.code, context);
  if (result.reason === 'forbidden') return refusalFailure('scope.denied', context);
  return { kind: 'network' };
}
