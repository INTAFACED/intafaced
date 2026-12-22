import type { ActionResult } from '../../venue/VenueKit';
import type { OrderIntent, VenueOrder, VenuePosition } from '../../venue-api';

export interface FlattenScope {
  readonly keep: readonly string[];
  readonly markets: readonly string[] | null;
}
export type FlattenOnly = string | FlattenScope | null;

export function inScope(only: FlattenOnly, symbol: string): boolean {
  if (only === null) return true;
  if (typeof only === 'string') return symbol === only;
  return !only.keep.includes(symbol) && (only.markets === null || only.markets.includes(symbol));
}

export type LegState = 'waiting' | 'signing' | 'sent' | 'done' | 'failed' | 'unknown' | 'kept';

export type FlattenLeg =
  | {
      readonly kind: 'cancel';
      readonly id: string;
      readonly symbol: string;
      readonly order: VenueOrder;
      readonly guards: boolean;
      readonly state: LegState;
      readonly reason: string | null;
      readonly tries: number;
    }
  | {
      readonly kind: 'close';
      readonly id: string;
      readonly symbol: string;
      readonly position: VenuePosition;
      readonly clientOrderKey: string;
      readonly type?: 'market' | 'limit';
      readonly worst: string;
      readonly retryRefused: boolean;
      readonly checking: boolean;
      readonly state: LegState;
      readonly reason: string | null;
      readonly refused: boolean;
    };
export type CloseLeg = Extract<FlattenLeg, { kind: 'close' }>;
export type CloseTerms = Pick<CloseLeg, 'position' | 'clientOrderKey' | 'type' | 'worst' | 'retryRefused' | 'checking'>;

export const closeIdOf = (p: Pick<VenuePosition, 'symbol' | 'side'>) => `close:${p.symbol}:${p.side}`;

export const closeLeg = (terms: CloseTerms): CloseLeg => ({
  ...terms,
  kind: 'close',
  id: closeIdOf(terms.position),
  symbol: terms.position.symbol,
  state: 'waiting',
  reason: null,
  refused: false,
});

export const closeIntent = ({ position, worst, clientOrderKey, type = 'market' }: CloseLeg): OrderIntent => ({
  kind: 'place_order',
  symbol: position.symbol,
  side: position.side === 'long' ? 'sell' : 'buy',
  type,
  amount: position.size,
  price: worst,
  timeInForce: 'IOC',
  reduceOnly: true,
  clientOrderKey,
  builderFee: null,
});

export function planLegs(
  orders: readonly VenueOrder[],
  positions: readonly VenuePosition[],
  close: (p: VenuePosition) => CloseTerms,
  only: FlattenOnly = null,
): FlattenLeg[] {
  const held = positions.filter((p) => inScope(only, p.symbol));
  const closing = new Set(held.map((p) => p.symbol));
  const cancels = orders
    .filter((o) => inScope(only, o.symbol))
    .filter((o): o is VenueOrder & { venueClientOrderId: string } => o.venueClientOrderId !== null)
    .map((o): FlattenLeg => ({
      kind: 'cancel',
      id: `cancel:${o.venueClientOrderId}`,
      symbol: o.symbol,
      order: o,
      guards: o.reduceOnly === true && closing.has(o.symbol),
      state: 'waiting',
      reason: null,
      tries: 0,
    }));
  const closes = held.flatMap((p): FlattenLeg[] => [
    closeLeg(close(p)),
    ...cancels.filter((c) => c.kind === 'cancel' && c.guards && c.symbol === p.symbol),
  ]);
  return [...cancels.filter((c) => c.kind === 'cancel' && !c.guards), ...closes];
}

export function flattenChanged(
  reviewed: readonly FlattenLeg[],
  now: { positions: readonly VenuePosition[]; orders: readonly VenueOrder[] },
  scope: { readonly only: FlattenOnly } | { readonly retryOf: CloseLeg },
): boolean {
  const closes = reviewed.filter((l) => l.kind === 'close');
  const held = now.positions.filter((p) => ('retryOf' in scope ? closeIdOf(p) === scope.retryOf.id : inScope(scope.only, p.symbol)));
  const sizes = new Map(held.map((p) => [closeIdOf(p), p.size]));
  if (closes.length !== held.length) return true;
  if (closes.some((l) => !sizes.has(l.id) || (!l.checking && sizes.get(l.id) !== l.position.size))) return true;
  if ('retryOf' in scope) return false;
  const named = new Set(reviewed.flatMap((l) => (l.kind === 'cancel' ? [l.order.venueClientOrderId?.toLowerCase()] : [])));
  return now.orders.some(
    (o) => inScope(scope.only, o.symbol) && o.venueClientOrderId !== null && !named.has(o.venueClientOrderId.toLowerCase()),
  );
}

export function guardStillNeeded(legs: readonly FlattenLeg[], leg: FlattenLeg): boolean {
  return leg.kind === 'cancel' && leg.guards && legs.some((l) => l.kind === 'close' && l.symbol === leg.symbol && l.state !== 'done');
}

export function legAnswer(
  leg: FlattenLeg,
  result: ActionResult,
  words: { notFilled: (status: string) => string; other: (r: ActionResult) => string },
): { state: LegState; reason: string | null; refused: boolean } {
  if (result.kind === 'unknown') return { state: 'unknown', reason: null, refused: false };
  if (result.kind !== 'outcome') return { state: 'failed', reason: words.other(result), refused: false };
  const o = result.outcome;
  if (!o.accepted) return { state: 'failed', reason: o.refusal.detail, refused: true };
  if (leg.kind === 'cancel') {
    const part = o.legs?.[0];
    if (part && !part.accepted) return { state: 'failed', reason: part.refusal.detail, refused: true };
    return { state: 'done', reason: null, refused: false };
  }
  const status = o.order?.status ?? null;
  if (status === 'filled') return { state: 'done', reason: null, refused: false };
  return { state: 'failed', reason: words.notFilled(status ?? 'not reported'), refused: false };
}

export type FlattenVerdict =
  | { readonly kind: 'running' }
  | { readonly kind: 'clear'; readonly readAt: string }
  | { readonly kind: 'not_clear'; readonly open: readonly string[]; readonly readAt: string | null; readonly readFailed: string | null };

export function verdictOf(
  read: { positions: readonly VenuePosition[]; orders: readonly VenueOrder[]; readAt: string } | { failed: string },
  only: FlattenOnly = null,
): FlattenVerdict {
  if ('failed' in read) return { kind: 'not_clear', open: [], readAt: null, readFailed: read.failed };
  const open = [...new Set([...read.positions.map((p) => p.symbol), ...read.orders.map((o) => o.symbol)])]
    .filter((symbol) => inScope(only, symbol))
    .sort();
  return open.length === 0 ? { kind: 'clear', readAt: read.readAt } : { kind: 'not_clear', open, readAt: read.readAt, readFailed: null };
}

export const laterOf = (a: string, b: string) => (Date.parse(a) >= Date.parse(b) ? a : b);

export function exitDoorKeysOf(
  protections: readonly { restsOn: string; actionKey: string | null; venueClientOrderId: string | null }[],
): Map<string, string> {
  const keys = new Map<string, string>();
  for (const x of protections)
    if (x.restsOn === 'venue' && x.actionKey && x.venueClientOrderId) keys.set(x.venueClientOrderId.toLowerCase(), x.actionKey);
  return keys;
}

export function cancelsGoneAreDone(legs: readonly FlattenLeg[], openOrders: readonly VenueOrder[]): FlattenLeg[] {
  const open = new Set(openOrders.map((o) => o.venueClientOrderId?.toLowerCase()));
  return legs.map((l) =>
    l.kind === 'cancel' && l.state !== 'done' && !open.has(l.order.venueClientOrderId?.toLowerCase())
      ? { ...l, state: 'done', reason: null }
      : l,
  );
}
