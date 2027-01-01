import type { Payload } from '@intafaced/events';
import {
  abs,
  add,
  compare,
  DECIMALS,
  div,
  formatAmount,
  isNegative,
  isZero,
  max,
  mul,
  sub,
  ZERO,
  type Amount,
} from '@intafaced/ledger-client/money';
import {
  isTestVenue,
  orderOriginOf,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueMarket,
  type UserVenueOrderRecord,
} from '@intafaced/venue-contracts';
import { floorTo } from './floor-to.js';
import type { PieceOf } from './spread-fills.js';
import { isRateLimitError } from './venue-capabilities.js';

export type VenueFillNotice = Omit<Payload<'venueOrderFilled'>, 'userId'>;
type Exit = NonNullable<VenueFillNotice['exit']>;
type Fired = { readonly key: string; readonly exit: Exit; readonly order: string | null };
type Fills = [UserVenueFill, ...UserVenueFill[]];
type Group = {
  readonly exit: Exit | null;
  readonly market: UserVenueMarket;
  /** The order they are all of. Null: the venue doesn't name it. */
  readonly order: string | null;
  /** The order over time these are pieces of. */
  readonly spread: { readonly total: string; last: boolean } | null;
  readonly fills: Fills;
};

const SAME_MOMENT_MS = 5_000;
const ORDER_LISTED_WITHIN_MS = 60_000;
/** The message takes no more (`venueOrderFilled`). An order with more fills comes in several. */
const FILLS_IN_ONE = 100;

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
    if (exit && madeBy(record, fill)) return { key: String(at), exit, order: record.order.venueOrderId };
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
      ? { result: formatAmount(totalOf(fills, (fill) => add(fill.realisedPnl ?? ZERO, fill.settlementAdjustment ?? ZERO))) }
      : {}),
    fee: formatAmount(totalOf(fills, (fill) => add(fill.venueFee, fill.builderFee))),
    asset: first.feeAsset,
    ...(left !== null && !isNegative(left) ? { stillOpen: formatAmount(left) } : {}),
  };
}

/** All fills of one order can have the same time. Then the position before each says which came first, and only without it their ids. */
function asTheyWent(a: UserVenueFill, b: UserVenueFill): number {
  const within = a.symbol.localeCompare(b.symbol) || a.side.localeCompare(b.side);
  const grew = compare(a.positionBefore ?? ZERO, b.positionBefore ?? ZERO) * (a.side === 'buy' ? 1 : -1);
  return a.filledAt.getTime() - b.filledAt.getTime() || within || grew || a.fillId.localeCompare(b.fillId, 'en', { numeric: true });
}

/** Each fill by itself, for whoever wants to see how the order went. */
const partOf = (fill: UserVenueFill, market: UserVenueMarket['kind']): NonNullable<VenueFillNotice['fills']>[number] => {
  const { result, fee, stillOpen } = market === 'perpetual' ? outcomeOf([fill]) : {};
  return {
    fillId: fill.fillId,
    filledAt: fill.filledAt.toISOString(),
    price: formatAmount(fill.price),
    amount: formatAmount(fill.amount),
    ...(result === undefined ? {} : { result }),
    ...(fee === undefined ? {} : { fee }),
    ...(stillOpen === undefined ? {} : { stillOpen }),
  };
};

const decimalsOf = (value: Amount) => formatAmount(value).split('.')[1]?.length ?? 0;

/** For reading only: in the decimals of the market's prices, and never fewer than its fills have. To the nearest, a half going up. */
function averagePrice(fills: Fills, tickSize: Amount): Amount {
  const [first] = fills;
  if (fills.every((fill) => compare(fill.price, first.price) === 0)) return first.price;
  const average = div(
    totalOf(fills, (fill) => mul(fill.price, fill.amount)),
    totalOf(fills, (fill) => fill.amount),
  );
  const step = 10n ** BigInt(DECIMALS - Math.max(decimalsOf(tickSize), ...fills.map((fill) => decimalsOf(fill.price))));
  return floorTo(average + step / 2n, step);
}

export async function fillNotices(input: {
  venue: UserVenue;
  account: UserVenueAccount;
  seen: ReadonlySet<string>;
  fills: readonly UserVenueFill[];
  markets: readonly UserVenueMarket[];
  /** The pieces of orders over time, by the name each piece was sent under. */
  pieces?: ReadonlyMap<string, PieceOf>;
  now: Date;
}): Promise<VenueFillNotice[] | 'not_listed_yet'> {
  const { venue, account, seen, now } = input;
  const markets = new Map(input.markets.map((m) => [m.symbol, m]));
  const fresh = input.fills.filter((f) => !seen.has(`fill:${f.fillId}`) && markets.has(f.symbol)).sort(asTheyWent);
  const closing = fresh.filter((f) => markets.get(f.symbol)?.kind === 'perpetual' && reduces(f));
  const orders = await ordersBehind(closing, { venue, account, now });
  if (orders === 'not_listed_yet') return orders;
  const groups = new Map<string, Group>();
  for (const fill of fresh) {
    const market = markets.get(fill.symbol);
    if (market === undefined) continue;
    const fired = reduces(fill) ? firedBy(orders, fill) : null;
    // The person placed one order, and each piece of it is an order of its own to the venue.
    const piece = (fill.venueClientOrderId !== null && input.pieces?.get(fill.venueClientOrderId)) || null;
    const order = piece ? `spread:${piece.id}` : (fill.venueOrderId ?? fill.venueClientOrderId ?? fired?.order ?? null);
    const whose = order !== null ? `order:${order}` : fired ? `fired:${fired.key}` : `fill:${fill.fillId}`;
    const before = groups.get(whose);
    if (before && before.fills.length < FILLS_IN_ONE) {
      before.fills.push(fill);
      if (piece?.last && before.spread) before.spread.last = true;
      continue;
    }
    // A full message stays as it is, and the order goes on in the next one.
    if (before) groups.set(`${whose}:${before.fills[0].fillId}`, before);
    groups.delete(whose);
    groups.set(whose, {
      exit: fired?.exit ?? null,
      market,
      order,
      spread: piece && { total: piece.total, last: piece.last },
      fills: [fill],
    });
  }
  return [...groups.values()].map(({ exit, market, order, spread, fills }) => {
    const [first] = fills;
    const last = fills.at(-1) ?? first;
    return {
      // The first and the last: after a stop the same order may be read again with more fills, and those are told too.
      fillKey: `venue-fill:${accountTag(account)}:${first.fillId}${fills.length > 1 ? `~${last.fillId}` : ''}`,
      ...(order === null
        ? {}
        : { orderKey: `venue-order:${accountTag(account)}:${order}`, fills: fills.map((f) => partOf(f, market.kind)) }),
      venueId: account.venueId,
      owner: account.owner.toLowerCase(),
      subAccount: account.subAccount,
      symbol: first.symbol,
      market: market.kind,
      side: first.side,
      price: formatAmount(averagePrice(fills, market.tickSize)),
      amount: formatAmount(totalOf(fills, (fill) => fill.amount)),
      test: isTestVenue(venue.venue),
      filledAt: last.filledAt.toISOString(),
      ...(exit ? { exit } : {}),
      ...(spread ? { spread } : {}),
      ...(market.kind === 'perpetual' ? outcomeOf(fills) : {}),
    };
  });
}
