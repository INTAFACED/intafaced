import { div, mul } from '@intafaced/money-math';
import { add, dec, SCALE, str, sub, ZERO, type Scaled } from '../../../../data/decimal';

/** What a typed risk comes to in money, or why it has no amount. */
export type Risked =
  /** `of`: what a percentage was counted from. */
  | { readonly ok: true; readonly amount: string; readonly share: string | null; readonly of: string | null }
  | {
      readonly ok: false;
      readonly reason: 'no_risk' | 'unreadable' | 'share_over' | 'share_unread' | 'share_unknown' | 'share_asset' | 'share_none';
    };

type RiskSizeRefusal =
  | { readonly reason: 'no_entry' | 'no_stop' | 'fee_unpublished' | Extract<Risked, { ok: false }>['reason'] }
  | { readonly reason: 'fee_unread' }
  | { readonly reason: 'stop_wrong_side'; readonly against: 'mark' | 'entry'; readonly price: string }
  | {
      readonly reason: 'below_minimum';
      readonly size: string;
      readonly minSize: string;
      readonly minNotional: string | null;
      readonly minLoss: string;
    };

export type RiskSize =
  { readonly ok: true; readonly size: string; readonly lossAtStop: string } | ({ readonly ok: false } & RiskSizeRefusal);

export interface RiskFees {
  readonly venueInBps: string | null;
  readonly venueOutBps: string | null;
  readonly builderBps: string | null;
  readonly venueUnread?: boolean;
}

const BPS = SCALE * 10_000n;

const feeAt = (price: Scaled, bps: Scaled): Scaled => div(mul(price, bps, 'ceil'), BPS, 'ceil');

const ceilLots = (value: Scaled, lot: Scaled): Scaled => {
  const lots = div(value, lot, 'ceil');
  const whole = lots / SCALE + (lots % SCALE === ZERO ? 0n : 1n);
  return whole * lot;
};

/** What one unit loses from this entry down to this stop, fees both ways, each rounded up. Null while a fee isn't known. */
function lossPerUnit(entry: Scaled, stop: Scaled, long: boolean, fees: RiskFees): Scaled | null {
  const [venueIn, venueOut, builder] = [dec(fees.venueInBps), dec(fees.venueOutBps), dec(fees.builderBps)];
  if (venueIn === null || venueOut === null || builder === null) return null;
  const distance = long ? sub(entry, stop) : sub(stop, entry);
  return add(add(distance, feeAt(entry, add(venueIn, builder))), feeAt(stop, add(venueOut, builder)));
}

export function sizeFromRisk(input: {
  risk: string;
  entry: string | null;
  stop: string;
  mark: string | null;
  lot: string;
  side: 'buy' | 'sell';
  fees: RiskFees;
  minNotional: string | null;
}): RiskSize {
  const risk = dec(input.risk.trim());
  if (risk === null || risk <= ZERO) return { ok: false, reason: 'no_risk' };
  const entry = dec(input.entry);
  if (entry === null || entry <= ZERO) return { ok: false, reason: 'no_entry' };
  const stop = dec(input.stop.trim());
  if (stop === null || stop <= ZERO) return { ok: false, reason: 'no_stop' };
  const lot = dec(input.lot);
  if (lot === null || lot <= ZERO) return { ok: false, reason: 'no_entry' };
  const long = input.side === 'buy';
  const wrong = (ref: Scaled) => (long ? stop >= ref : stop <= ref);
  const mark = dec(input.mark);
  if (mark !== null && mark > ZERO && wrong(mark)) return { ok: false, reason: 'stop_wrong_side', against: 'mark', price: str(mark) };
  if (wrong(entry)) return { ok: false, reason: 'stop_wrong_side', against: 'entry', price: str(entry) };
  if (dec(input.fees.builderBps) === null) return { ok: false, reason: 'fee_unpublished' };
  const perUnit = lossPerUnit(entry, stop, long, input.fees);
  if (perUnit === null) return { ok: false, reason: input.fees.venueUnread ? 'fee_unread' : 'fee_unpublished' };
  const lots = div(div(risk, perUnit, 'floor'), lot, 'floor') / SCALE;
  const size = lots * lot;
  const minNotional = dec(input.minNotional);
  const byValue = minNotional !== null && minNotional > ZERO ? ceilLots(div(minNotional, entry, 'ceil'), lot) : ZERO;
  const minSize = byValue > lot ? byValue : lot;
  if (size < minSize)
    return {
      ok: false,
      reason: 'below_minimum',
      size: str(size),
      minSize: str(minSize),
      minNotional: minNotional === null ? null : str(minNotional),
      minLoss: str(mul(minSize, perUnit, 'ceil')),
    };
  return { ok: true, size: str(size), lossAtStop: str(mul(size, perUnit, 'ceil')) };
}
