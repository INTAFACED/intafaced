import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { OtcError } from './errors.js';

export type OtcConvertFlow = 'convert' | 'oneClickBuy';
type FlowBounds = { readonly minQty: Amount; readonly maxQty: Amount };
export type OtcConvertBounds = Readonly<Partial<Record<OtcConvertFlow, FlowBounds>>>;

export const NO_OTC_CONVERT_BOUNDS: OtcConvertBounds = {};

const FLOWS: readonly OtcConvertFlow[] = ['convert', 'oneClickBuy'];
const DECIMAL = /^\d+(\.\d{1,18})?$/;

function refuse(message: string): never {
  throw new OtcError(message, 'trade.convert_bounds_not_set');
}

function parseQty(value: unknown, label: string): Amount {
  if (typeof value !== 'string' || !DECIMAL.test(value.trim())) refuse(`${label} must be a decimal string`);
  const qty = parseAmount(value.trim());
  if (qty <= 0n) refuse(`${label} must be greater than zero`);
  return qty;
}

export function parseOtcConvertBoundsJson(raw: string | null | undefined): OtcConvertBounds {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return NO_OTC_CONVERT_BOUNDS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    refuse('TRADE_OTC_CONVERT_BOUNDS is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) refuse('TRADE_OTC_CONVERT_BOUNDS must be an object');
  const out: Partial<Record<OtcConvertFlow, FlowBounds>> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    const label = `TRADE_OTC_CONVERT_BOUNDS.${key}`;
    if (!FLOWS.includes(key as OtcConvertFlow)) refuse(`TRADE_OTC_CONVERT_BOUNDS has unknown flow ${key}`);
    if (!value || typeof value !== 'object' || Array.isArray(value)) refuse(`${label} must be an object`);
    const row = value as Record<string, unknown>;
    if (Object.keys(row).some((k) => k !== 'minQty' && k !== 'maxQty')) refuse(`${label} has unsupported fields`);
    const minQty = parseQty(row.minQty, `${label}.minQty`);
    const maxQty = parseQty(row.maxQty, `${label}.maxQty`);
    if (minQty > maxQty) refuse(`${label}.minQty is above maxQty`);
    out[key as OtcConvertFlow] = { minQty, maxQty };
  }
  return out;
}

export function assertOtcConvertBounds(bounds: OtcConvertBounds, flow: OtcConvertFlow, qty: Amount): void {
  const b = bounds[flow];
  if (!b)
    throw new OtcError(
      `No amount bounds are set for ${flow} — refuse rather than treat blank as unbounded`,
      'trade.convert_bounds_not_set',
    );
  if (qty < b.minQty || qty > b.maxQty) {
    throw new OtcError(
      `Amount ${formatAmount(qty)} is outside the ${flow} bounds ${formatAmount(b.minQty)}–${formatAmount(b.maxQty)}`,
      'trade.convert_out_of_bounds',
    );
  }
}

export function describeOtcConvertBounds(bounds: OtcConvertBounds) {
  const view = (b: FlowBounds | undefined) => (b ? { minQty: formatAmount(b.minQty), maxQty: formatAmount(b.maxQty) } : null);
  return { convert: view(bounds.convert), oneClickBuy: view(bounds.oneClickBuy) };
}
