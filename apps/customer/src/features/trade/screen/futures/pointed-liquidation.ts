import { compare, dec, ratio, str, sub, ZERO } from '../../../../data/decimal';
import { moveBy, type HurtAccount } from '../../risk/hurt';
import type { VenueOrder, VenuePosition } from '../../venue-api';

export type LiquidationAccount = Pick<HurtAccount, 'positions' | 'markets'>;

/**
 * What this market alone costs when it goes to a price past the liquidation, with what the stops close before: the same sum as "What can
 * hurt me?", as an amount above zero. Null where the exchange doesn't say enough to work it out.
 */
export function liquidationTakes(
  position: VenuePosition,
  { positions, markets }: LiquidationAccount,
  price: string,
  stops: readonly VenueOrder[] = [],
): string | null {
  const [mark, to] = [dec(position.markPrice), dec(price)];
  const by = mark === null || to === null || mark <= ZERO ? null : ratio(sub(to, mark), mark);
  if (by === null) return null;
  const account: HurtAccount = { positions, markets, orders: stops, protections: [], mode: null, crossAvailable: null };
  const { change, closes, unknown } = moveBy(account, (symbol) => (symbol === position.symbol ? by : null));
  const taken = dec(change);
  const known = unknown.length === 0 && closes.some((one) => one.by === 'liquidation' && one.position.symbol === position.symbol);
  return known && taken !== null && compare(taken, ZERO) < 0 ? str(-taken) : null;
}
