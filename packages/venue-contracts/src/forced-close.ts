import { abs, compare, div, min, mul, parseAmount, SCALE, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { liquidationPriceOf, type DeductedMarginTier } from './position-liquidation.js';
import type { UserVenueMarket } from './user-venue.js';

type Terms = Pick<UserVenueMarket, 'marginModes' | 'maxLeverageBps' | 'marginTiers' | 'tickSize'>;

const [TWO, THREE] = [parseAmount('2'), parseAmount('3')];
const [TEN_THOUSAND, HUNDRED] = [parseAmount('10000'), parseAmount('100')];
/** The worst price an order of a strategy takes, so far from the middle of the book. */
export const RUN_ENTRY_BPS = parseAmount('30');
/** A stop named before anything opens gets this much more room than one at its opening: prices come in steps, and costs move. */
const AHEAD = parseAmount('1.6');

/** Each position there has only the money that was set aside for it, whatever else the account holds. */
export const standsApart = ({ marginModes }: Pick<UserVenueMarket, 'marginModes'>): boolean =>
  marginModes.length > 0 && !marginModes.includes('cross');

const leverageOf = (bps: number): Amount => div(parseAmount(String(bps)), TEN_THOUSAND, 'floor');

/** External: what has to be left behind a position is half of what its market's largest leverage asks at the opening (Hyperliquid). */
function tiersOf({ marginTiers, maxLeverageBps }: Terms): readonly DeductedMarginTier[] {
  if (marginTiers?.known && marginTiers.value.length > 0)
    return marginTiers.value.map((t) => ({ maintenanceRate: t.maintenanceRate, maintenanceDeduction: t.maintenanceDeduction ?? ZERO }));
  if (maxLeverageBps === null) return [];
  return [{ maintenanceRate: div(SCALE, mul(TWO, leverageOf(maxLeverageBps)), 'ceil'), maintenanceDeduction: ZERO }];
}

/**
 * The price at which the exchange closes a new position by force, when that has only its own money behind it. `reference`: the price that money is
 * reckoned from. Null: nobody can say. Zero: no price does.
 */
export function forcedCloseAlone(
  market: Terms,
  {
    side,
    size,
    price,
    reference,
    leverageBps,
  }: {
    readonly side: 'buy' | 'sell';
    readonly size: Amount;
    readonly price: Amount;
    readonly reference: Amount;
    readonly leverageBps: number;
  },
): Amount | null {
  const margin = div(mul(size, reference, 'floor'), leverageOf(leverageBps), 'floor');
  const [held, cost] = side === 'buy' ? [size, mul(size, price, 'ceil')] : [-size, -mul(size, price, 'floor')];
  return liquidationPriceOf({ tiers: tiersOf(market), size: held, cash: sub(margin, cost), step: market.tickSize });
}

/** Whether a stop is met clearly before that: the forced close lies at least one and a half times as far away. */
export function isStopFirst({
  reference,
  stop,
  forcedAt,
}: {
  readonly reference: Amount;
  readonly stop: Amount;
  readonly forcedAt: Amount | null;
}): boolean {
  if (forcedAt === null) return false;
  if (forcedAt === ZERO) return true;
  const isBehind = stop < reference ? forcedAt < stop : forcedAt > stop;
  return isBehind && compare(mul(abs(sub(reference, forcedAt)), TWO), mul(abs(sub(reference, stop)), THREE)) >= 0;
}

/**
 * The widest stop, in percent, that still comes first where every position stands on its own money, whatever leverage is set there. Null: all of the
 * account stands behind a position, so this asks nothing. `worth`: how large the trade is.
 */
export function widestStopAlone(market: Terms, worth: Amount): Amount | null {
  if (!standsApart(market) || market.maxLeverageBps === null) return null;
  const { maxLeverageBps: leverageBps } = market;
  const reference = SCALE;
  const off = div(RUN_ENTRY_BPS, TEN_THOUSAND, 'ceil');
  const away = (['buy', 'sell'] as const).map((side) => {
    const price = side === 'buy' ? SCALE + off : SCALE - off;
    const forcedAt = forcedCloseAlone({ ...market, tickSize: 1n }, { side, size: worth, price, reference, leverageBps });
    if (forcedAt === null) return ZERO;
    const isBehind = side === 'buy' ? forcedAt < reference : forcedAt > reference;
    return isBehind ? abs(sub(reference, forcedAt)) : ZERO;
  });
  const percent = div(mul(away.reduce(min), HUNDRED, 'floor'), AHEAD, 'floor');
  const tenth = SCALE / 10n;
  return (percent / tenth) * tenth;
}
