import { add, dec, str, toFixedString, ZERO, type Scaled } from '../../../../data/decimal';
import type { VenuePosition } from '../../venue-api';
import { positionValue } from './position-figures';

/** A size typed for a position: what it keeps is fixed at the size held when it was typed, so a later fill can't change it. */
export interface KeptSize {
  readonly symbol: string;
  readonly side: VenuePosition['side'];
  readonly of: string;
  readonly typed: string;
}
export type KeepRead = { readonly ok: true; readonly keep: string } | { readonly ok: false; readonly why: 'unreadable' | 'more' };

const HUNDRED = dec('100')!;
const TENTH = dec('0.1')!;
const NUMBER = /^(?:\d+\.?\d*|\.\d+)$/;

/** What a typed "0.1", "50%" or "0" keeps. It rounds down to the market's size step, so it never keeps more than was typed. */
export function readKeep({ typed, of }: Pick<KeptSize, 'typed' | 'of'>, step: string | null): KeepRead {
  const text = typed.trim();
  const percent = text.endsWith('%');
  const number = percent ? text.slice(0, -1).trim() : text;
  const asked = NUMBER.test(number) ? dec(number.replace(/\.$/, '').replace(/^\./, '0.')) : null;
  const whole = dec(of);
  if (asked === null || whole === null || whole <= ZERO) return { ok: false, why: 'unreadable' };
  if (asked > (percent ? HUNDRED : whole)) return { ok: false, why: 'more' };
  const keeps = percent ? (whole * asked) / HUNDRED : asked;
  const by = dec(step);
  return { ok: true, keep: str(keeps === whole || by === null || by <= ZERO ? keeps : (keeps / by) * by) };
}

/** What has to be closed now to keep that size, or null when the position is no larger than it. */
export function closesNow(position: Pick<VenuePosition, 'size'>, keep: string): string | null {
  const [size, kept] = [dec(position.size), dec(keep)];
  return size === null || kept === null || size <= kept ? null : str(size - kept);
}

export const partClosed = (position: Pick<VenuePosition, 'size'>, closes: string): number => {
  const [size, part] = [dec(position.size) ?? ZERO, dec(closes) ?? ZERO];
  if (size <= ZERO || part >= size) return 100;
  return Math.min(99, Math.max(1, Number((part * 100n) / size)));
};

/** The value of every position for each unit of equity, in tenths and rounded up, so it never reads lower than it is. */
export function accountLeverage(
  positions: readonly VenuePosition[],
  equity: string | null,
  keepOf: (position: VenuePosition) => string = (position) => position.size,
): string | null {
  const own = dec(equity);
  if (own === null || own <= ZERO || positions.length === 0) return null;
  let value: Scaled = ZERO;
  for (const position of positions) {
    const size = keepOf(position);
    const one = dec(size) === ZERO ? ZERO : dec(positionValue({ size, markPrice: position.markPrice }));
    if (one === null || dec(position.markPrice) === ZERO) return null;
    value = add(value, one);
  }
  return toFixedString(((value * 10n + own - 1n) / own) * TENTH, 1);
}
