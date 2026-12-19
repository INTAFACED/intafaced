import { createHmac } from 'node:crypto';
import { guardSchema, type Guard } from '@intafaced/contracts/actions/guard';
import { accountRefSchema, makeRef, parseRef, type AccountRef, type Ref, type Thing } from '@intafaced/contracts/actions/ref';
import { add, compare, div, formatAmount, max, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type {
  AsOf,
  PlaceUserOrderIntent,
  UserVenueAccount,
  UserVenuePosition,
  VenueFeeRates,
  VenueOrderPreview,
  VenuePositionMode,
} from '@intafaced/venue-contracts';
import type { Openings, PositionOpenings } from './position-openings.js';

/** External: The longest a price shown in a review stands for what the person confirms; `guardSchema` allows no more. */
const QUOTE_MAX_AGE_MS = 60_000;
const ACT_WITHIN_MS = 120_000;

export type ReviewCode =
  | 'trade.venue_review_off'
  | 'trade.venue_review_invalid'
  | 'trade.venue_review_stale'
  | 'trade.venue_target_changed'
  | 'trade.venue_target_gone'
  | 'trade.venue_reduce_only_flip'
  | 'trade.venue_fee_unknown'
  | 'trade.venue_fee_above_review'
  | 'trade.venue_risk_tier_unconfirmed';

const STATUS: Readonly<Record<ReviewCode, number>> = {
  'trade.venue_review_off': 503,
  'trade.venue_review_invalid': 400,
  'trade.venue_review_stale': 409,
  'trade.venue_target_changed': 409,
  'trade.venue_target_gone': 409,
  'trade.venue_reduce_only_flip': 409,
  'trade.venue_fee_unknown': 409,
  'trade.venue_fee_above_review': 409,
  'trade.venue_risk_tier_unconfirmed': 409,
};

export class ReviewRefused extends Error {
  readonly status: number;
  constructor(
    readonly code: ReviewCode,
    said: string,
  ) {
    super(`${said}. Nothing was sent`);
    this.status = STATUS[code];
  }
}

const invalid = (said: string): never => {
  throw new ReviewRefused('trade.venue_review_invalid', said);
};

export type Held = Pick<UserVenuePosition, 'side' | 'size'>;
type PerpetualTarget = Extract<Thing, { kind: 'market' | 'position' }>;

export interface TargetNow {
  readonly version: string;
  readonly held: readonly Held[];
}

export interface AccountPositions {
  readonly account: AccountRef;
  readonly read: AsOf<readonly UserVenuePosition[]>;
  readonly opened: Openings;
}

const sideClosedBy = (order: Pick<PlaceUserOrderIntent, 'side'>): Held['side'] => (order.side === 'sell' ? 'long' : 'short');
const heldWords = (held: readonly Held[]) => held.map((p) => `${p.side} ${formatAmount(p.size)}`).join(' and ') || 'flat';
const bySide = (a: Held, b: Held) => (a.side < b.side ? -1 : 1);

export function reviewTarget(ref: string): PerpetualTarget {
  const thing = parseRef(ref);
  if (thing?.kind === 'market' || thing?.kind === 'position') return thing;
  return invalid('a review acts on a market or on a position');
}

export function targetNow(target: PerpetualTarget, { read, opened }: AccountPositions): TargetNow | null {
  const held = read.value.filter((p) => p.symbol === target.symbol && p.size !== ZERO).sort(bySide);
  if (target.kind === 'market') return { version: held.map((p) => `${p.side}:${formatAmount(p.size)}`).join('|') || 'flat', held };
  const position = held.find((p) => p.side === target.side);
  if (!position || opened(position)?.toISOString() !== target.opened) return null;
  return { version: formatAmount(position.size), held };
}

export function heldAfter(order: PlaceUserOrderIntent, held: readonly Held[], mode: VenuePositionMode): Held | null {
  const closes = sideClosedBy(order);
  const opens = closes === 'long' ? 'short' : 'long';
  const against = held.find((p) => p.side === closes);
  const along = held.find((p) => p.side === opens);
  if (against && (order.reduceOnly || mode === 'one_way')) {
    const left = sub(against.size, order.amount);
    if (compare(left, ZERO) > 0) return { side: closes, size: left };
    return left === ZERO || order.reduceOnly ? null : { side: opens, size: sub(ZERO, left) };
  }
  return { side: opens, size: add(along?.size ?? ZERO, order.amount) };
}

export function heldBefore(order: PlaceUserOrderIntent, held: readonly Held[], mode: VenuePositionMode): Held | null {
  const closes = sideClosedBy(order);
  const along = held.find((p) => p.side !== closes) ?? null;
  return mode === 'hedge' && !order.reduceOnly ? along : (held.find((p) => p.side === closes) ?? along);
}

const BPS = parseAmount('10000');

function venueRate(order: PlaceUserOrderIntent, rates: VenueFeeRates): Amount | null {
  const { makerFeeBps: maker, takerFeeBps: taker } = rates;
  if (order.type === 'market' || order.timeInForce === 'IOC') return taker.known ? taker.value : null;
  if (order.timeInForce === 'ALO') return maker.known ? maker.value : null;
  return maker.known && taker.known ? max(maker.value, taker.value) : null;
}

export interface FeeFacts {
  readonly order: PlaceUserOrderIntent;
  readonly rates: VenueFeeRates;
  readonly builderFeeBps: Amount;
  readonly highestPrice: Amount;
}

export function highestFee({ order, rates, builderFeeBps, highestPrice }: FeeFacts): Amount {
  const venue = venueRate(order, rates);
  if (venue === null) throw new ReviewRefused('trade.venue_fee_unknown', `the venue does not say what it charges on ${order.symbol}`);
  const bps = max(add(venue, builderFeeBps), ZERO);
  return div(mul(mul(order.amount, highestPrice, 'ceil'), bps, 'ceil'), BPS, 'ceil');
}

export function highestPrice(order: PlaceUserOrderIntent, best: Amount | null): Amount {
  if (order.side === 'buy' || best === null) return order.price;
  return max(order.price, sub(add(best, best), order.price));
}

export function reviewedOrder(order: PlaceUserOrderIntent, target: PerpetualTarget, now: TargetNow): PlaceUserOrderIntent {
  if (order.symbol !== target.symbol) return invalid(`the order is on ${order.symbol} and its target on ${target.symbol}`);
  const closing = now.held.find((p) => p.side === sideClosedBy(order));
  if (target.kind === 'position') {
    if (!order.reduceOnly || target.side !== sideClosedBy(order)) return invalid('an order on a position only closes it');
    return closing && compare(order.amount, closing.size) > 0 ? { ...order, amount: closing.size } : order;
  }
  if (order.reduceOnly && (!closing || compare(order.amount, closing.size) > 0)) {
    throw new ReviewRefused(
      'trade.venue_reduce_only_flip',
      `a reduce-only ${order.side} of ${formatAmount(order.amount)} is more than the position it would reduce (${heldWords(now.held)})`,
    );
  }
  return order;
}

export interface GuardFacts {
  readonly account: AccountRef;
  readonly target: Ref;
  readonly version: string;
  readonly order: PlaceUserOrderIntent;
  readonly maxFee: Amount;
  readonly at: Date;
}

export function guardOf({ account, target, version, order, maxFee, at }: GuardFacts): Guard {
  return guardSchema.parse({
    account,
    target: { ref: target, version },
    side: order.side,
    size: formatAmount(order.amount),
    reduceOnly: order.reduceOnly,
    worstPrice: formatAmount(order.price),
    maxFee: formatAmount(maxFee),
    quotedAt: at.toISOString(),
    maxAgeMs: QUOTE_MAX_AGE_MS,
    deadline: new Date(at.getTime() + ACT_WITHIN_MS).toISOString(),
  });
}

export function readGuard(sent: unknown): Guard | null {
  if (sent === undefined || sent === null) return null;
  const read = guardSchema.safeParse(sent);
  return read.success ? read.data : invalid('what the review confirmed could not be read');
}

export const sameGuard = (a: Guard | null, b: Guard) => a !== null && JSON.stringify(guardSchema.parse(a)) === JSON.stringify(b);

export function assertGuardsOrder(guard: Guard, account: AccountRef, order: PlaceUserOrderIntent): void {
  const target = reviewTarget(guard.target.ref);
  const same =
    guard.account === account &&
    target.symbol === order.symbol &&
    guard.side === order.side &&
    parseAmount(guard.size) === order.amount &&
    guard.reduceOnly === order.reduceOnly &&
    parseAmount(guard.worstPrice) === order.price &&
    !order.trigger;
  if (!same) invalid('this is not the order that was confirmed');
}

export function assertFresh(guard: Guard, at: Date): void {
  const age = at.getTime() - Date.parse(guard.quotedAt);
  if (age > guard.maxAgeMs)
    throw new ReviewRefused('trade.venue_review_stale', 'the price you confirmed is too old now; review the order again');
  if (at.getTime() >= Date.parse(guard.deadline))
    throw new ReviewRefused('trade.venue_review_stale', 'the time to send this order has passed');
}

const versionWords = (target: PerpetualTarget, version: string) =>
  target.kind === 'position' ? `${target.side} ${version}` : version.replaceAll(':', ' ').replaceAll('|', ' and ');

export function assertUnchanged(guard: Guard, now: TargetNow | null): TargetNow {
  const { ref, version } = guard.target;
  if (now === null) throw new ReviewRefused('trade.venue_target_gone', 'the position you confirmed is closed');
  if (now.version === version) return now;
  const target = reviewTarget(ref);
  throw new ReviewRefused(
    'trade.venue_target_changed',
    `your ${target.symbol} position changed after you confirmed: it was ${versionWords(target, version)}, it is ${versionWords(target, now.version)}`,
  );
}

export function assertFee(guard: Guard, facts: FeeFacts): void {
  const fee = highestFee(facts);
  if (compare(fee, parseAmount(guard.maxFee)) <= 0) return;
  throw new ReviewRefused(
    'trade.venue_fee_above_review',
    `this order can now cost ${formatAmount(fee)} in fees, above the ${guard.maxFee} you confirmed`,
  );
}

export function assertRiskTier(preview: VenueOrderPreview, accepted: number | null): void {
  const tier = preview.perpetual?.riskTier;
  if (!tier?.confirmRequired || tier.projected === accepted) return;
  throw new ReviewRefused(
    'trade.venue_risk_tier_unconfirmed',
    `this order moves your position into risk tier ${tier.projected}, which has to be confirmed first`,
  );
}

export class ActionGuards {
  constructor(private readonly deps: { readonly seed: string; readonly openings: PositionOpenings }) {}

  accountRef(userId: string, { owner, subAccount }: UserVenueAccount): AccountRef {
    if (this.deps.seed.trim() === '') throw new ReviewRefused('trade.venue_review_off', 'orders cannot be reviewed on this deployment yet');
    const name = ['intafaced account ref', userId, owner.toLowerCase(), subAccount?.toLowerCase() ?? ''].join('\u0000');
    return accountRefSchema.parse(`acc-${createHmac('sha256', this.deps.seed).update(name).digest('hex').slice(0, 32)}`);
  }

  async positions(userId: string, account: UserVenueAccount, read: AsOf<readonly UserVenuePosition[]>): Promise<AccountPositions> {
    return { account: this.accountRef(userId, account), read, opened: await this.deps.openings.openedBy(account, read) };
  }
}

export function positionRefs({ account, read, opened }: AccountPositions) {
  return read.value.flatMap((p) => {
    const at = opened(p);
    if (p.size === ZERO || at === null) return [];
    const ref = makeRef({ kind: 'position', account, venue: read.venueId, symbol: p.symbol, side: p.side, opened: at.toISOString() });
    return [{ ref, symbol: p.symbol, side: p.side, size: formatAmount(p.size) }];
  });
}
