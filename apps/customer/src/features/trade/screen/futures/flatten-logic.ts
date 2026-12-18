import type { ActionResult } from '../../venue/VenueKit';
import type { VenueOrder, VenuePosition } from '../../venue-api';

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
      readonly worst: string;
      readonly state: LegState;
      readonly reason: string | null;
      readonly refused: boolean;
    };

export function planLegs(
  orders: readonly VenueOrder[],
  positions: readonly VenuePosition[],
  close: (p: VenuePosition) => { clientOrderKey: string; worst: string },
  only: string | null = null,
): FlattenLeg[] {
  const held = positions.filter((p) => only === null || p.symbol === only);
  const closing = new Set(held.map((p) => p.symbol));
  const cancels = orders
    .filter((o) => only === null || o.symbol === only)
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
    {
      kind: 'close',
      id: `close:${p.symbol}:${p.side}`,
      symbol: p.symbol,
      position: p,
      ...close(p),
      state: 'waiting',
      reason: null,
      refused: false,
    },
    ...cancels.filter((c) => c.kind === 'cancel' && c.guards && c.symbol === p.symbol),
  ]);
  return [...cancels.filter((c) => c.kind === 'cancel' && !c.guards), ...closes];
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
  only: string | null = null,
): FlattenVerdict {
  if ('failed' in read) return { kind: 'not_clear', open: [], readAt: null, readFailed: read.failed };
  const open = [...new Set([...read.positions.map((p) => p.symbol), ...read.orders.map((o) => o.symbol)])]
    .filter((symbol) => only === null || symbol === only)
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
