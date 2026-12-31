/** What the lines that fit a search come to, as each of them reads on the page. */
import { fundingMatchesTrade } from '@intafaced/venue-contracts';
import { dec, str, ZERO } from '../../../data/decimal';
import { coinFill, lastOf, partOf, tellsWhole } from '../../base/activity-amounts';
import type { Dec, MarketId, Trade } from '../../plug';
import type { Row } from './activity';

const DAY = 86_400_000;

/**
 * The line that ends a trade says what the whole trade made. So it counts for that here, and the orders and the funding inside that figure don't
 * count a second time where they are listed too. Newest line first. Null: the only line says a figure of another kind, such as what a coin was worth.
 */
export function comesTo(lines: readonly Row[], history: readonly Trade[]): Dec | null {
  const trades = new Map(history.map((one) => [one.id, one]));
  const last = lastOf(lines, trades);
  const whole = new Map<string, Trade>();
  const ended = new Set<string>();
  const inMarket = new Map<MarketId, { from: number; readonly all: Trade[] }>();
  for (const one of lines) {
    const trade = one.trade ? trades.get(one.trade) : undefined;
    if (!trade || one.aside || !tellsWhole(one, trade, partOf(one, trade, last.has(one.id)))) continue;
    whole.set(one.id, trade);
    ended.add(trade.id);
    const known = inMarket.get(trade.market);
    if (known) known.all.push(trade);
    else inMarket.set(trade.market, { from: 0, all: [trade] });
  }
  /** Funding that is in the result of a trade listed here. A trade has a result only where all of its funding is surely its own. */
  const inside = (one: Row): boolean => {
    const own = one.group === 'funding' && one.market !== null ? inMarket.get(one.market) : undefined;
    if (!own) return false;
    // both run back in time, and a day's sum of funding stands at the beginning of its day
    while (own.from < own.all.length && own.all[own.from]!.openedAt >= one.at + DAY) own.from += 1;
    for (let i = own.from; i < own.all.length && own.all[i]!.closedAt >= one.at; i += 1)
      if (fundingMatchesTrade({ periodAtMs: one.at, ...one.over }, own.all[i]!, [])) return true;
    return false;
  };
  let results = whole.size > 0;
  let [made, moved] = [ZERO, ZERO];
  for (const one of lines) {
    const trade = whole.get(one.id);
    if (trade) {
      made += dec(trade.result) ?? ZERO;
      continue;
    }
    if ((one.trade && ended.has(one.trade)) || inside(one)) continue;
    const did = one.closed + one.paid + one.cost;
    made += did;
    results ||= one.closed !== ZERO || one.paid !== ZERO;
    if (one.group !== 'money' || one.what === 'fee') moved += coinFill(one) ? ZERO : did;
    // a move between their own places says how much it was, which nobody gained or lost
    else if (one.put !== ZERO || one.apart !== ZERO) moved += dec(one.amount) ?? one.put + one.apart + one.cost;
  }
  if (lines.length === 1 && coinFill(lines[0]!)) return null;
  // money that came or went is no result, so it counts only where nothing here is one
  return str(results ? made : moved);
}
