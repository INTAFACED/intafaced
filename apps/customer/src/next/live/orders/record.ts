/** One order as the exchange tells it: everything that filled of it, and what that did to the trade. The page that sent it is never asked. */
import { coinName } from '@intafaced/contracts/coin-name';
import { ratio, sumOf } from '../../../data/decimal';
import type { VenueFill } from '../../../features/trade/plain';
import type { Dec, OrderRecord } from '../../plug';
import { add, dec, str, sub, times, ZERO, type Scaled } from './amounts';

/** What the trade made that ended in this market at this moment. Null: nobody can say. Undefined: it is still being read. */
export type WholeOf = (market: string, at: number) => Dec | null | undefined;
const size = (value: Scaled): Scaled => (value < ZERO ? -value : value);

/** What one part of it did to the position. Null: the exchange doesn't say what was open before. */
function did(one: VenueFill): 'opened' | 'added' | 'made smaller' | 'closed' | 'turned' | null {
  const [before, amount] = [dec(one.positionBefore), dec(one.amount)];
  if (before === null || amount === null) return null;
  const after = one.side === 'buy' ? add(before, amount) : sub(before, amount);
  if (before === ZERO) return 'opened';
  if (after === ZERO) return 'closed';
  if (before > ZERO !== after > ZERO) return 'turned';
  return size(after) > size(before) ? 'added' : 'made smaller';
}
/** Of several parts the one that says most: an order that closed the last of it closed the trade, whatever its first part did. */
const MOST = ['turned', 'closed', 'made smaller', 'opened', 'added'] as const;

function recordOf(parts: readonly VenueFill[], id: string, wholeOf: WholeOf): OrderRecord | null {
  const first = parts[0]!;
  const { symbol: market, side } = first;
  const all = parts.map((one) => ({ amount: dec(one.amount), price: dec(one.price), at: Date.parse(one.filledAt) }));
  if (all.some((one) => one.amount === null || one.price === null)) return null;
  const filled = sumOf(all.map((one) => one.amount!));
  const worth = sumOf(all.map((one) => times(one.amount!, one.price!)));
  const price = ratio(worth, filled);
  if (price === null) return null;
  const fee = sumOf(parts.flatMap((one) => [dec(one.venueFee) ?? ZERO, dec(one.builderFee) ?? ZERO]));
  const feeIn = coinName(first.feeAsset);
  const same = {
    id,
    market,
    side,
    size: str(filled),
    price: str(price),
    from: Math.min(...all.map((one) => one.at)),
    at: Math.max(...all.map((one) => one.at)),
    fee: { amount: str(fee), asset: feeIn },
  };
  if (!/-PERP$/i.test(market)) {
    const [base = market, quote = 'USDC'] = market.split('-').map(coinName);
    const [came, asset] = side === 'buy' ? [filled, base] : [worth, quote];
    // A fee in the other one leaves what arrived as it is, and isn't inside it.
    const arrives = { amount: str(feeIn === asset ? sub(came, fee) : came), asset };
    return { ...same, did: side === 'buy' ? 'bought' : 'sold', arrives, brings: null, whole: null };
  }
  const does = parts.map(did);
  const said = MOST.find((one) => does.includes(one));
  if (!said || does.includes(null)) return null;
  const closing = parts.filter((_, i) => does[i] !== 'opened' && does[i] !== 'added');
  const made = closing.map((one) => dec(one.realisedPnl));
  const brings = closing.length === 0 || made.includes(null) ? null : str(sub(sumOf(made as Scaled[]), fee));
  const end = parts.find((_, i) => does[i] === 'closed' || does[i] === 'turned');
  const whole = end ? wholeOf(market, Date.parse(end.filledAt)) : null;
  return { ...same, did: said, brings, ...(whole === undefined ? {} : { whole }) };
}

/** The newest first. An order that can't be read whole is left out: a part of a sum is no sum. */
export function recordsOf(fills: readonly VenueFill[], wholeOf: WholeOf): OrderRecord[] {
  const by = new Map<string, VenueFill[]>();
  for (const one of fills) {
    const id = one.venueClientOrderId ?? `fill:${one.fillId}`;
    const known = by.get(id);
    if (known) known.push(one);
    else by.set(id, [one]);
  }
  return [...by].flatMap(([id, parts]) => recordOf(parts, id, wholeOf) ?? []).sort((a, b) => b.at - a.at);
}
