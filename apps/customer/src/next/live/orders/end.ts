/**
 * Where the exchange closes a trade by force once something about it changed. It follows from the price the exchange gives now: how much money
 * stands behind the trade there is known exactly, and only the change is laid on top of it.
 */
import { liquidationPriceOf, maintenanceMarginOf, type DeductedMarginTier } from '@intafaced/venue-contracts';
import type { VenuePosition } from '../../../features/trade/plain';
import { tiersOf, type HurtMarket } from '../../../features/trade/risk/hurt';
import { add, dec, str, sub, times, ZERO, type Scaled } from './amounts';

/** Of its market only these two are asked. */
interface Of {
  readonly market: Pick<HurtMarket, 'tickSize' | 'marginTiers'>;
}

export type End = { readonly at: string } | 'none' | 'unknown';
export const endNow = (end: VenuePosition['liquidationPrice']): End =>
  end.known ? ((dec(end.value) ?? ZERO) > ZERO ? { at: end.value } : 'none') : end.none ? 'none' : 'unknown';

export interface Backed {
  /** Below zero for a short. */
  readonly size: Scaled;
  readonly tiers: readonly DeductedMarginTier[];
}
export const backed = (now: { readonly side: 'long' | 'short'; readonly size: string }, { market }: Of): Backed | null => {
  const tiers = tiersOf(market);
  const size = dec(now.size);
  return tiers === null || size === null || size <= ZERO ? null : { tiers, size: now.side === 'long' ? size : -size };
};
/** What has to stand behind the trade for the exchange to close it at exactly this price: all it wants kept there, less what the trade is worth. */
export const behindAt = ({ size, tiers }: Backed, price: Scaled): Scaled => {
  const worth = times(size, price);
  return sub(maintenanceMarginOf(tiers, worth < ZERO ? -worth : worth), worth);
};
export const endAt = (trade: Backed, cash: Scaled, { market }: Of): End => {
  const at = liquidationPriceOf({ ...trade, cash, step: dec(market.tickSize) ?? 1n });
  return at === null ? 'unknown' : at <= ZERO ? 'none' : { at: str(at) };
};

/**
 * Where it ends once `part` of it closed at `price` and paid `fee`. Money shared with the account keeps all that the part brought. A margin of
 * its own pays the fee first and then stays with what is left open by its share.
 */
export function endAfterPart(
  position: Pick<VenuePosition, 'side' | 'size' | 'marginMode' | 'liquidationPrice'>,
  f: Of,
  part: string,
  price: string,
  fee: string | null,
): End {
  const end = endNow(position.liquidationPrice);
  const trade = backed(position, f);
  const [closed, at, paid] = [dec(part), dec(price), dec(fee)];
  if (typeof end !== 'object' || !trade || closed === null || at === null || paid === null) return 'unknown';
  const long = trade.size > ZERO;
  const all = long ? trade.size : -trade.size;
  const left = sub(all, closed);
  if (left <= ZERO) return 'unknown';
  const cash = behindAt(trade, dec(end.at)!);
  const worth = times(closed, at);
  const then = position.marginMode === 'isolated' ? (sub(cash, paid) * left) / all : sub(add(cash, long ? worth : -worth), paid);
  return endAt({ ...trade, size: long ? left : -left }, then, f);
}
