/** One order as the exchange tells it: what was asked for, everything that filled of it, and what that did to the trade. The page that sent it is never asked. */
import { coinName } from '@intafaced/contracts/coin-name';
import { ratio, sumOf } from '../../../data/decimal';
import type { VenueFill } from '../../../features/trade/plain';
import type { Dec, Order, OrderRecord, Past } from '../../plug';
import { isDollar } from '../money/past';
import { feeForNext } from '../trades-of';
import { add, dec, str, sub, times, ZERO, type Scaled } from './amounts';
import { endedBy } from './words';

/** What the trade ended by this fill made. Several trades can end in the same millisecond. Null: nobody can say. Undefined: it is still being read. */
export type WholeOf = (market: string, at: number, fillId: string) => Dec | null | undefined;
/** What the exchange lists of an order beside its fills. */
export interface Listed {
  readonly order: Order;
  readonly state: OrderRecord['state'];
  readonly why?: string;
}
export const openOf = (order: Order): Listed => ({ order, state: 'waits' });
export const endOf = ({ order, ended, words }: Past): Listed => {
  const why = ended === 'filled' ? null : endedBy(words);
  return { order, state: ended, ...(why ? { why } : {}) };
};
type Rest = Pick<OrderRecord, 'asked' | 'state' | 'why' | 'remaining'>;
const restOf = (one: Listed | undefined): Rest => {
  if (!one) return {};
  const { kind, size: of, price, trigger, closesOnly, at } = one.order;
  const remaining = one.state === 'waits' && typeof one.order.filled !== 'string' ? one.order.filled : {};
  return {
    ...remaining,
    asked: { kind, size: of, price, trigger, closesOnly, at },
    state: one.state,
    ...(one.why ? { why: one.why } : {}),
  };
};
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

function recordOf(parts: readonly VenueFill[], id: string, wholeOf: WholeOf, rest: Rest): OrderRecord | null {
  const first = parts[0]!;
  const { symbol: market, side } = first;
  const all = parts.map((one) => ({ amount: dec(one.amount), price: dec(one.price), at: Date.parse(one.filledAt) }));
  if (all.some((one) => one.amount === null || one.price === null)) return null;
  const filled = sumOf(all.map((one) => one.amount!));
  const worth = sumOf(all.map((one) => times(one.amount!, one.price!)));
  const price = ratio(worth, filled);
  if (price === null) return null;
  const feeOf = (one: VenueFill) => add(dec(one.venueFee) ?? ZERO, dec(one.builderFee) ?? ZERO);
  const fee = sumOf(parts.map(feeOf));
  const feeIn = coinName(first.feeAsset);
  // Fees in two coins have no sum.
  if (parts.some((one) => coinName(one.feeAsset) !== feeIn)) return null;
  const same = {
    id,
    market,
    side,
    size: str(filled),
    price: str(price),
    from: Math.min(...all.map((one) => one.at)),
    at: Math.max(...all.map((one) => one.at)),
    fills: parts.map((one) => one.fillId),
    ...rest,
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
  // A single order can reach flat at one price and open the other side at the next price.
  // The venue can return those fills in either order, including at one timestamp.
  const lastClose = Math.max(...all.flatMap((one, i) => (does[i] === 'closed' ? [one.at] : [])));
  const turns = lastClose !== -Infinity && all.some((one, i) => does[i] === 'opened' && one.at >= lastClose);
  const said = turns ? 'turned' : MOST.find((one) => does.includes(one));
  if (!said || does.includes(null)) return null;
  const closing = parts.filter((_, i) => does[i] !== 'opened' && does[i] !== 'added');
  const made = closing.map((one) => dec(one.realisedPnl));
  // The receipt lists the full order fee. Its closing result pays only for the size taken off the old position.
  const closeFees = closing.map((one) => {
    const cost = feeOf(one),
      amount = dec(one.amount)!,
      before = size(dec(one.positionBefore)!);
    return sub(cost, feeForNext(cost, sub(amount, before), amount));
  });
  // A non-zero fee in a non-dollar asset (such as HYPE) cannot be subtracted from USD realised PnL.
  const priced = isDollar(coinName(feeIn.trim().toUpperCase())) || closeFees.every((one) => one === ZERO);
  const brings = closing.length === 0 || made.includes(null) || !priced ? null : str(sub(sumOf(made as Scaled[]), sumOf(closeFees)));
  const end = parts.find((_, i) => does[i] === 'closed' || does[i] === 'turned');
  const whole = end ? wholeOf(market, Date.parse(end.filledAt), end.fillId) : null;
  return { ...same, did: said, brings, ...(whole === undefined ? {} : { whole }) };
}

/** One that filled nothing: it rests, or it is over. */
const unfilled = (listed: Listed): OrderRecord => {
  const { id, market, side, at } = listed.order;
  return {
    ...restOf(listed),
    id,
    market,
    side,
    did: null,
    size: '0',
    price: null,
    from: at,
    at,
    fills: [],
    fee: { amount: '0', asset: 'USDC' },
    brings: null,
    whole: null,
  };
};

/** What somebody did on one day, order by order: the parts of each, the oldest first. One without an id of its own stands alone. */
export function byOrder(fills: readonly VenueFill[]): readonly [VenueFill, ...VenueFill[]][] {
  const by = new Map<string, [VenueFill, ...VenueFill[]]>();
  for (const one of fills) {
    const key = one.venueClientOrderId ? `${one.venueClientOrderId} ${new Date(one.filledAt).toDateString()}` : one.fillId;
    const parts = by.get(key);
    if (parts) parts.push(one);
    else by.set(key, [one]);
  }
  for (const parts of by.values()) parts.sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt));
  return [...by.values()];
}

/** The newest first. An order whose fills can't be read whole is left out: a part of a sum is no sum. */
export function recordsOf(fills: readonly VenueFill[], listed: readonly Listed[], wholeOf: WholeOf): OrderRecord[] {
  const by = new Map<string, VenueFill[]>();
  for (const one of fills) {
    const id = one.venueClientOrderId ?? `fill:${one.fillId}`;
    const known = by.get(id);
    if (known) known.push(one);
    else by.set(id, [one]);
  }
  const lists = new Map(listed.map((one) => [one.order.id, one]));
  const filled = [...by].flatMap(([id, parts]) => recordOf(parts, id, wholeOf, restOf(lists.get(id))) ?? []);
  // One that the exchange calls filled, and whose fills aren't read, says nothing yet.
  const none = [...lists.values()].filter(
    (one) => !by.has(one.order.id) && typeof one.order.filled === 'string' && dec(one.order.filled) === ZERO && one.state !== 'filled',
  );
  return [...filled, ...none.map(unfilled)].sort((a, b) => b.at - a.at);
}
