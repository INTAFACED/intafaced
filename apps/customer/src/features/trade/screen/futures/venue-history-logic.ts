import { fillChainFrom, fillResultOf } from '@intafaced/venue-contracts';
import { decOrNull, ratio, times } from '../../../../data/decimal';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueFill } from '../../venue-api';

export interface ClosedPosition {
  readonly symbol: string;
  readonly closedAt: string;
  readonly realised: string;
  readonly venueFee: string;
  readonly builderFee: string;
}

export interface ClosedTrade extends ClosedPosition {
  readonly side: 'long' | 'short';
  readonly size: string;
  readonly openedAt: string | null;
  readonly entry: string | null;
  readonly exit: string | null;
  readonly feeAsset: string | null;
  readonly afterFees: string | null;
}

interface Open {
  held: bigint;
  realised: bigint;
  venueFee: bigint;
  builderFee: bigint;
  net: bigint | null;
  feeAssets: Set<string>;
  opened: bigint;
  openedFor: bigint;
  closed: bigint;
  closedFor: bigint;
  openedAt: string | null;
  side: 'long' | 'short';
  closing: boolean;
  lastAt: string;
}

const flat = (): Open => ({
  held: 0n,
  realised: 0n,
  venueFee: 0n,
  builderFee: 0n,
  net: 0n,
  feeAssets: new Set(),
  opened: 0n,
  openedFor: 0n,
  closed: 0n,
  closedFor: 0n,
  openedAt: null,
  side: 'long',
  closing: false,
  lastAt: '',
});

export const moneyUnit = (asset: string) => asset.replace(/-PERP$/, '');
const notAsked = () => null;

const fromFlat = (f: VenueFill) => f.positionBefore !== undefined && parseAmount(f.positionBefore) === 0n;
const heldBefore = (f: VenueFill) => (f.positionBefore === undefined ? 0n : parseAmount(f.positionBefore));

function momentsOf(fills: readonly VenueFill[]): VenueFill[][] {
  const moments = new Map<number, VenueFill[]>();
  for (const f of fills) {
    const at = Date.parse(f.filledAt);
    const moment = moments.get(at);
    if (moment) moment.push(f);
    else moments.set(at, [f]);
  }
  return [...moments].sort(([x], [y]) => x - y).map(([, moment]) => moment);
}

function inPositionOrder(held: bigint, moment: readonly VenueFill[]): readonly VenueFill[] {
  if (moment.length === 1) return moment;
  const legs = moment.map((fill) => ({
    fill,
    side: fill.side,
    amount: parseAmount(fill.amount),
    venueFee: parseAmount(fill.venueFee),
    builderFee: parseAmount(fill.builderFee),
    filledAt: new Date(fill.filledAt),
    ...(fill.positionBefore === undefined ? {} : { positionBefore: parseAmount(fill.positionBefore) }),
  }));
  const reached = new Set(legs.map((leg) => (leg.positionBefore ?? 0n) + (leg.side === 'buy' ? leg.amount : -leg.amount)));
  const first = legs.find((leg) => leg.positionBefore !== undefined && !reached.has(leg.positionBefore));
  const chain = fillChainFrom(held, legs) ?? (first?.positionBefore === undefined ? null : fillChainFrom(first.positionBefore, legs));
  return chain?.map((leg) => leg.fill) ?? moment;
}

export function closedTradesOf(fills: readonly VenueFill[], settledIn: (symbol: string) => string | null = notAsked): ClosedTrade[] {
  const closed: ClosedTrade[] = [];
  const bySymbol = new Map<string, VenueFill[]>();
  for (const f of fills) {
    const list = bySymbol.get(f.symbol);
    if (list) list.push(f);
    else bySymbol.set(f.symbol, [f]);
  }
  for (const [symbol, list] of bySymbol) {
    const unit = settledIn(symbol);
    let open = flat();
    const close = (at: string) => {
      closed.push({
        symbol,
        closedAt: at,
        realised: formatAmount(open.realised),
        venueFee: formatAmount(open.venueFee),
        builderFee: formatAmount(open.builderFee),
        side: open.side,
        size: formatAmount(open.closed),
        openedAt: open.openedAt,
        entry: open.openedAt === null ? null : decOrNull(ratio(open.openedFor, open.opened)),
        exit: decOrNull(ratio(open.closedFor, open.closed)),
        feeAsset: open.feeAssets.size === 1 ? [...open.feeAssets][0]! : null,
        afterFees: open.openedAt === null || open.net === null ? null : formatAmount(open.net),
      });
      open = flat();
    };
    for (const moment of momentsOf(list))
      for (const f of inPositionOrder(open.held, moment)) {
        const before = heldBefore(f);
        if (open.held === 0n && !open.closing && before !== 0n) open = { ...open, held: before, side: before > 0n ? 'long' : 'short' };
        const amount = parseAmount(f.amount);
        const price = parseAmount(f.price);
        const move = f.side === 'buy' ? amount : -amount;
        const venueFee = parseAmount(f.venueFee);
        const builderFee = parseAmount(f.builderFee);
        const realised = f.realisedPnl === null ? 0n : parseAmount(f.realisedPnl);
        const feeAsset = moneyUnit(f.feeAsset);
        const pays = (venue: bigint, builder: bigint, made: bigint) => {
          open.venueFee += venue;
          open.builderFee += builder;
          open.realised += made;
          open.feeAssets.add(feeAsset);
          const net =
            unit === null ? null : fillResultOf({ symbol, price, venueFee: venue, builderFee: builder, feeAsset, realisedPnl: made }, unit);
          open.net = open.net === null || net === null ? null : open.net + net;
        };
        const opens = (size: bigint) => {
          if (open.held === 0n) {
            open.side = move > 0n ? 'long' : 'short';
            open.openedAt = fromFlat(f) || size < amount ? f.filledAt : null;
          }
          open.held += move > 0n ? size : -size;
          open.opened += size;
          open.openedFor += times(size, price);
        };
        const closes = (size: bigint) => {
          open.closed += size;
          open.closedFor += times(size, price);
        };
        const size = open.held < 0n ? -open.held : open.held;
        const reduces = open.held !== 0n && open.held > 0n !== move > 0n;
        if (!reduces && f.realisedPnl !== null) {
          if (open.held === 0n) open.side = move > 0n ? 'short' : 'long';
          pays(venueFee, builderFee, realised);
          closes(amount);
          open.closing = true;
          open.lastAt = f.filledAt;
          continue;
        }
        if (!reduces) {
          if (open.closing) close(open.lastAt);
          opens(amount);
          pays(venueFee, builderFee, 0n);
          continue;
        }
        if (amount <= size) {
          open.held += move;
          closes(amount);
          pays(venueFee, builderFee, realised);
          if (open.held === 0n) close(f.filledAt);
          continue;
        }
        const venueShare = (venueFee * size) / amount;
        const builderShare = (builderFee * size) / amount;
        closes(size);
        pays(venueShare, builderShare, realised);
        close(f.filledAt);
        opens(amount - size);
        pays(venueFee - venueShare, builderFee - builderShare, 0n);
      }
    if (open.closing) close(open.lastAt);
  }
  return closed.sort((x, y) => Date.parse(y.closedAt) - Date.parse(x.closedAt));
}

export function closedPositionsOf(fills: readonly VenueFill[]): ClosedPosition[] {
  return closedTradesOf(fills).map(({ symbol, closedAt, realised, venueFee, builderFee }) => ({
    symbol,
    closedAt,
    realised,
    venueFee,
    builderFee,
  }));
}
