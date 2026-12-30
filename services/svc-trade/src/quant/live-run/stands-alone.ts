import { compare, type Amount } from '@intafaced/ledger-client/money';
import { forcedCloseAlone, type UserVenueMarket } from '@intafaced/venue-contracts';
import type { Opening } from './run-limits.js';
import type { OpenPosition } from './whole-day.js';

/**
 * A new part of a trade with only its own money behind it, and what is held there already. The exchange closes all of it at once, so it's the stop that is
 * farthest away that has to be met before that.
 */
export function standsAlone(
  market: UserVenueMarket,
  part: {
    readonly side: 'buy' | 'sell';
    readonly size: Amount;
    readonly price: Amount;
    readonly reference: Amount;
    readonly stop: Amount;
    readonly leverageBps: number;
  },
  there: OpenPosition | undefined,
): NonNullable<Opening['alone']> {
  const farthest = (there?.stops ?? []).reduce((far, { trigger }) => {
    if (!trigger) return far;
    return compare(trigger.price, far) < 0 === (part.side === 'buy') ? trigger.price : far;
  }, part.stop);
  return { reference: part.reference, stop: farthest, forcedAt: forcedCloseAlone(market, { ...part, there: there?.position }) };
}
