/** Which note belongs to which trade. A trade is named by its market and the moment it opened, which is the same while it is open and after it closed. */
import type { MarketId, Time } from '../plug';
import type { Noted, Opened, TradeNote } from '../plug/notes';

export const SETUP_MAX = 40;
export const NOTE_MAX = 2000;
const PLAN = 'next:';

export const tradeKey = ({ market, openedAt }: Opened): string => `${market}:${openedAt}`;
/** Before there is a trade: it goes with the first one in that market that opens from now on. Our service saves it with its own time in place of `now`. */
export const planKey = (market: MarketId, now: Time): string => PLAN + tradeKey({ market, openedAt: now });
export const isPlan = (one: Pick<TradeNote, 'trade'>): boolean => one.trade.startsWith(PLAN);
const momentOf = (one: TradeNote): Time => Number(one.trade.slice(one.trade.lastIndexOf(':') + 1));

/** Two spellings of one name are one setup: "breakout" and "Breakout ". */
export const setupKey = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * `trades`: every trade there was and is, the open ones too. Null: not all of them are read, so nobody knows yet where a planned note went.
 * `untold`: when a trade ended that nobody can tell. A planned note from before then may be about that one, so it is given to no other.
 */
export function notedOf(
  notes: readonly TradeNote[],
  trades: readonly Opened[] | null,
  untold: readonly { readonly market: MarketId; readonly at: Time }[] = [],
): Omit<Noted, 'whose'> {
  const of = new Map<string, TradeNote>();
  const planned = new Map<MarketId, TradeNote>();
  const newest = [...notes].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  for (const one of newest) if (!isPlan(one)) of.set(one.trade, one);
  for (const one of trades ? newest.filter(isPlan) : []) {
    const from = momentOf(one);
    const first = trades!.reduce((soonest, { market, openedAt }) => {
      return market === one.market && openedAt >= from ? Math.min(soonest, openedAt) : soonest;
    }, Infinity);
    if (untold.some(({ market, at }) => market === one.market && at >= from && at <= first)) continue;
    // What was written on the trade itself stands before what was planned, and the newer plan before the older.
    if (first === Infinity) {
      if (!planned.has(one.market)) planned.set(one.market, one);
    } else {
      const key = tradeKey({ market: one.market, openedAt: first });
      if (!of.has(key)) of.set(key, one);
    }
  }
  const setups = new Map<string, string>();
  for (const { setup } of newest) if (setup && !setups.has(setupKey(setup))) setups.set(setupKey(setup), setup);
  return { of, planned, setups: [...setups.values()] };
}

/** Each trade with the setup of its note. A name that was spelled in two ways is told as it was spelled last. */
export function withSetups<T extends Opened>(
  trades: readonly T[],
  { of, setups }: Pick<Noted, 'of' | 'setups'>,
): (T & { setup: string | null })[] {
  const named = new Map(setups.map((one) => [setupKey(one), one]));
  return trades.map((one) => {
    const setup = of.get(tradeKey(one))?.setup;
    return { ...one, setup: setup ? (named.get(setupKey(setup)) ?? setup) : null };
  });
}
