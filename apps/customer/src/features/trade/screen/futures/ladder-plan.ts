import { formatAmount, parseAmount } from '../../../../shared/money';
import { onStep, type VenueMarket } from '../../venue-api';
import { isPrice, priceStepOf } from '../perps/price-step';
import { ticketSummary } from './ticket-summary';
import { openingShare, type OpeningOrder } from './margin-short';

export const LADDER_FEWEST = 2;
export const LADDER_MOST = 20;

export interface LadderDraft {
  readonly start: string;
  readonly end: string;
  readonly count: string;
}

export const NO_LADDER: LadderDraft = { start: '', end: '', count: '' };

export interface Rung {
  readonly price: string;
  readonly size: string;
}

export type LadderRefusal =
  | { reason: 'no_start' | 'no_end' | 'no_count' | 'no_size' }
  | { reason: 'count_range'; fewest: number; most: number }
  | { reason: 'price_off_step'; field: 'start' | 'end'; step: string }
  | { reason: 'size_off_step'; step: string }
  | { reason: 'same_price' }
  | { reason: 'too_narrow' }
  | { reason: 'rung_below_lot'; lot: string }
  | { reason: 'rung_below_minimum'; minimum: string; price: string; size: string };

export type LadderPlan = { ok: true; rungs: Rung[] } | ({ ok: false } & LadderRefusal);

type LadderMarket = Pick<VenueMarket, 'tickSize' | 'lotSize' | 'priceSignificantFigures' | 'minOrderNotional'>;

const ONE = parseAmount('1');
const refuse = (refusal: LadderRefusal): LadderPlan => ({ ok: false, ...refusal });
const amountOf = (raw: string): bigint | null => {
  try {
    return parseAmount(raw.trim());
  } catch {
    return null;
  }
};

export function planLadder(draft: LadderDraft, size: string, market: LadderMarket, reduceOnly: boolean): LadderPlan {
  if (!isPrice(draft.start)) return refuse({ reason: 'no_start' });
  if (!isPrice(draft.end)) return refuse({ reason: 'no_end' });
  if (!/^\d+$/.test(draft.count.trim())) return refuse({ reason: 'no_count' });
  const count = Number(draft.count.trim());
  if (count < LADDER_FEWEST || count > LADDER_MOST) return refuse({ reason: 'count_range', fewest: LADDER_FEWEST, most: LADDER_MOST });
  const total = amountOf(size);
  if (total === null || total <= 0n) return refuse({ reason: 'no_size' });
  if (!onStep(size.trim(), market.lotSize)) return refuse({ reason: 'size_off_step', step: market.lotSize });
  for (const field of ['start', 'end'] as const) {
    const step = priceStepOf(market, draft[field]);
    if (!onStep(draft[field].trim(), step)) return refuse({ reason: 'price_off_step', field, step });
  }
  const start = parseAmount(draft.start.trim());
  const end = parseAmount(draft.end.trim());
  if (start === end) return refuse({ reason: 'same_price' });

  const prices: bigint[] = [];
  for (let i = 0; i < count; i += 1) {
    const raw = start + ((end - start) * BigInt(i)) / BigInt(count - 1);
    const step = parseAmount(priceStepOf(market, formatAmount(raw)));
    const towardStart = end < start ? ((raw + step - 1n) / step) * step : (raw / step) * step;
    const price = i === 0 ? start : i === count - 1 ? end : towardStart;
    if (prices.length > 0 && price === prices[prices.length - 1]) return refuse({ reason: 'too_narrow' });
    prices.push(price);
  }

  const lot = parseAmount(market.lotSize);
  const lots = total / lot;
  const each = lots / BigInt(count);
  if (each === 0n) return refuse({ reason: 'rung_below_lot', lot: market.lotSize });
  const extra = lots % BigInt(count);
  const rungs = prices.map((price, i) => ({
    price: formatAmount(price),
    size: formatAmount((each + (BigInt(i) < extra ? 1n : 0n)) * lot),
  }));
  const minimum = market.minOrderNotional ? parseAmount(market.minOrderNotional) : null;
  if (minimum !== null && !reduceOnly) {
    const small = rungs.find((r) => (parseAmount(r.price) * parseAmount(r.size)) / ONE < minimum);
    if (small) return refuse({ reason: 'rung_below_minimum', minimum: market.minOrderNotional!, ...small });
  }
  return { ok: true, rungs };
}

export interface LadderTotals {
  readonly value: string;
  readonly margin: string | null;
  readonly fee: string | null;
}

export function ladderTotals(
  rungs: readonly Rung[],
  input: Omit<Parameters<typeof ticketSummary>[0], 'type' | 'size' | 'entry' | 'held' | 'reduceOnly'> & {
    held: OpeningOrder['position'];
    reduceOnly: boolean;
  },
): LadderTotals | null {
  const each = rungs.map((r) =>
    ticketSummary({ ...input, type: 'limit', size: r.size, entry: r.price, held: undefined, reduceOnly: false }),
  );
  if (each.some((s) => s === null)) return null;
  const sums = each as NonNullable<(typeof each)[number]>[];
  const add = (xs: Array<string | null>) =>
    xs.some((x) => x === null) ? null : formatAmount(xs.reduce((a, x) => a + parseAmount(x!), 0n));
  const whole = add(sums.map((s) => s.margin));
  const size = formatAmount(rungs.reduce((a, r) => a + parseAmount(r.size), 0n));
  return {
    value: add(sums.map((s) => s.value))!,
    margin: openingShare(whole, { reduceOnly: input.reduceOnly, side: input.side, size, position: input.held }),
    fee: add(sums.map((s) => s.fee)),
  };
}
