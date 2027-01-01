/**
 * How far from the best price a market order and a close at the market may go: the person's own limit, inside the largest that is taken at all. A stop keeps
 * its own, because a stop that doesn't fill protects nothing. The engine puts it on every such order that names none (`capOf`).
 */
import type { Dec, Preview, Slippage } from '../plug.ts';
import { cmp, isDec, mul } from './dec.ts';
import { percent } from './offer.ts';

export type OwnSlips = Pick<Slippage, 'open' | 'close'>;
export const NO_SLIPS: OwnSlips = { open: null, close: null };
/** The smallest step there is: a hundredth of a percent. */
export const LEAST_SLIP: Dec = '0.0001';

const share = (one: unknown): Dec | null =>
  typeof one === 'string' && isDec(one) && cmp(one, LEAST_SLIP) >= 0 && cmp(one, '1') < 0 ? one : null;
/** What the browser kept. Anything that isn't a limit is none, and then the largest holds. */
export function slipsIn(kept: unknown): OwnSlips {
  const { open, close } = (kept && typeof kept === 'object' ? kept : {}) as Partial<Record<keyof OwnSlips, unknown>>;
  return { open: share(open), close: share(close) };
}

/** The tighter of the person's own limit and the one our service publishes, in hundredths of a percent. Null: nobody can say, and then nothing goes at the market. */
export function capOf(slip: string | null | undefined, capBps: string | null): string | null {
  if (capBps === null || slip == null) return capBps;
  if (!isDec(slip) || cmp(slip, '0') <= 0) return null;
  const bps = mul(slip, '10000', 'floor');
  return cmp(bps, isDec(capBps) ? capBps : '0') < 0 ? bps : capBps;
}
/** How far that is, for whoever reads the order. */
export const slipOf = (cap: string | null, most: string | null): Pick<Preview, 'slip'> =>
  cap === null || most === null ? {} : { slip: { at: mul(cap, '0.0001', 'floor'), own: cmp(cap, most) < 0 } };

/** What somebody typed in percent. `no`: why it isn't one. Empty: the largest holds again. */
export function slipTyped(typed: string, most: Dec): { slip: Dec | null } | { no: string } {
  const text = typed.trim();
  if (text === '') return { slip: null };
  const no = { no: `From ${percent(LEAST_SLIP)} to ${percent(most)}, in steps of ${percent(LEAST_SLIP)}.` };
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return no;
  const of = mul(text, '0.01', 'floor');
  if (cmp(of, LEAST_SLIP) < 0 || cmp(of, most) > 0) return no;
  return { slip: cmp(of, most) === 0 ? null : of };
}

/** "0.5%": how far the worst price of this order lies from the best one. Null where another price holds it. */
export const slipSaid = ({ worst, slip }: Pick<Preview, 'worst' | 'slip'>): string | null => (worst && slip ? percent(slip.at) : null);
