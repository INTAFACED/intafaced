import type { Payload } from '@intafaced/events';
import { abs, add, compare, div, formatAmount, isNegative, isZero, max, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  isTestVenue,
  orderOriginOf,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueMarket,
  type UserVenueOrderRecord,
} from '@intafaced/venue-contracts';
import { isRateLimitError } from './venue-capabilities.js';

export type VenueFillNotice = Omit<Payload<'venueOrderFilled'>, 'userId'>;
type Exit = NonNullable<VenueFillNotice['exit']>;
type Fired = { readonly key: string; readonly exit: Exit };
type Fills = [UserVenueFill, ...UserVenueFill[]];
type Group = { readonly exit: Exit | null; readonly market: UserVenueMarket['kind']; readonly fills: Fills };

const SAME_MOMENT_MS = 5_000;
const ORDER_LISTED_WITHIN_MS = 60_000;

export const accountTag = (a: UserVenueAccount) => `${a.venueId}:${a.owner.toLowerCase()}:${a.subAccount ?? '-'}`;

function reduces(fill: UserVenueFill): boolean {
  const before = fill.positionBefore;
  if (before === undefined) return fill.realisedPnl !== null && !isZero(fill.realisedPnl);
  return !isZero(before) && isNegative(before) === (fill.side === 'buy');
}

function exitOf({ order }: UserVenueOrderRecord): Exit | null {
  const origin = orderOriginOf(order);
  if (origin === 'liquidation') return { as: 'liquidation', trigger: null };
  if (origin === 'user' || order.trigger?.state !== 'triggered') return null;
  return { as: order.trigger.role, trigger: formatAmount(order.trigger.price) };
}

function madeBy(record: UserVenueOrderRecord, fill: UserVenueFill): boolean {
  const { order } = record;
  if (order.symbol !== fill.symbol || order.side !== fill.side) return false;
  if (order.venueClientOrderId !== null || fill.venueClientOrderId !== null) return order.venueClientOrderId === fill.venueClientOrderId;
  const at = order.trigger?.triggeredAt ?? record.placedAt;
  return Math.abs(fill.filledAt.getTime() - at.getTime()) <= SAME_MOMENT_MS;
}

const names = (orders: readonly UserVenueOrderRecord[], fill: UserVenueFill) =>
  orders.some((record) => record.order.trigger?.state !== 'waiting' && madeBy(record, fill));

async function ordersBehind(
  fills: readonly UserVenueFill[],
  { venue, account, now }: { venue: UserVenue; account: UserVenueAccount; now: Date },
): Promise<readonly UserVenueOrderRecord[] | 'not_listed_yet'> {
  if (fills.length === 0 || !venue.orderHistory) return [];
  let orders: readonly UserVenueOrderRecord[] = [];
  try {
    orders = (await venue.orderHistory(account)).value;
    if (!fills.every((fill) => names(orders, fill))) orders = (await venue.orderHistory(account, { fresh: true })).value;
  } catch (err) {
    if (isRateLimitError(err)) throw err;
  }
  const waits = fills.some((fill) => !names(orders, fill) && now.getTime() - fill.filledAt.getTime() < ORDER_LISTED_WITHIN_MS);
  return waits ? 'not_listed_yet' : orders;
}

function firedBy(orders: readonly UserVenueOrderRecord[], fill: UserVenueFill): Fired | null {
  for (const [at, record] of orders.entries()) {
    const exit = exitOf(record);
    if (exit && madeBy(record, fill)) return { key: String(at), exit };
  }
  return null;
}

const totalOf = (fills: readonly UserVenueFill[], of: (fill: UserVenueFill) => Amount) =>
  fills.reduce((total, fill) => add(total, of(fill)), ZERO);

function outcomeOf(fills: Fills): Pick<VenueFillNotice, 'result' | 'fee' | 'asset' | 'stillOpen'> {
  const [first] = fills;
  if (!fills.every(reduces) || fills.some((fill) => fill.feeAsset !== first.feeAsset)) return {};
  const before = fills.flatMap((fill) => (fill.positionBefore === undefined ? [] : [abs(fill.positionBefore)]));
  const amount = totalOf(fills, (fill) => fill.amount);
  const left = before.length < fills.length ? null : sub(before.reduce(max, ZERO), amount);
  return {
    ...(fills.every((fill) => fill.realisedPnl !== null)
      ? { result: formatAmount(totalOf(fills, (fill) => fill.realisedPnl ?? ZERO)) }
      : {}),
    fee: formatAmount(totalOf(fills, (fill) => add(fill.venueFee, fill.builderFee))),
    asset: first.feeAsset,
    ...(left !== null && !isNegative(left) ? { stillOpen: formatAmount(left) } : {}),
  };
}

function averagePrice(fills: Fills): Amount {
  const [first] = fills;
  if (fills.every((fill) => compare(fill.price, first.price) === 0)) return first.price;
  return div(
    totalOf(fills, (fill) => mul(fill.price, fill.amount)),
    totalOf(fills, (fill) => fill.amount),
  );
}

export async function fillNotices(input: {
  venue: UserVenue;
  account: UserVenueAccount;
  seen: ReadonlySet<string>;
  fills: readonly UserVenueFill[];
  markets: readonly UserVenueMarket[];
  now: Date;
}): Promise<VenueFillNotice[] | 'not_listed_yet'> {
  const { venue, account, seen, now } = input;
  const kinds = new Map(input.markets.map((m) => [m.symbol, m.kind]));
  const fresh = input.fills
    .filter((f) => !seen.has(`fill:${f.fillId}`) && kinds.has(f.symbol))
    .sort((a, b) => a.filledAt.getTime() - b.filledAt.getTime() || a.fillId.localeCompare(b.fillId));
  const closing = fresh.filter((f) => kinds.get(f.symbol) === 'perpetual' && reduces(f));
  const orders = await ordersBehind(closing, { venue, account, now });
  if (orders === 'not_listed_yet') return orders;
  const groups = new Map<string, Group>();
  for (const fill of fresh) {
    const market = kinds.get(fill.symbol);
    if (market === undefined) continue;
    const fired = reduces(fill) ? firedBy(orders, fill) : null;
    const key = fired ? `fired:${fired.key}` : `fill:${fill.fillId}`;
    const group = groups.get(key);
    if (group) group.fills.push(fill);
    else groups.set(key, { exit: fired?.exit ?? null, market, fills: [fill] });
  }
  return [...groups.values()].map(({ exit, market, fills }) => {
    const [first] = fills;
    const last = fills.at(-1) ?? first;
    return {
      fillKey: `venue-fill:${accountTag(account)}:${first.fillId}`,
      venueId: account.venueId,
      owner: account.owner.toLowerCase(),
      subAccount: account.subAccount,
      symbol: first.symbol,
      market,
      side: first.side,
      price: formatAmount(averagePrice(fills)),
      amount: formatAmount(totalOf(fills, (fill) => fill.amount)),
      test: isTestVenue(venue.venue),
      filledAt: last.filledAt.toISOString(),
      ...(exit ? { exit } : {}),
      ...(market === 'perpetual' ? outcomeOf(fills) : {}),
    };
  });
}
