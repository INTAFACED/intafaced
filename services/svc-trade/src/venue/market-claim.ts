import type { PlaceUserOrderIntent, UserVenueAccount, UserVenuePosition, VenueIntent } from '@intafaced/venue-contracts';

type ClaimSlot = 'any' | 'close:long' | 'close:short' | `exit:${string}`;

export interface MarketHold {
  readonly market: string;
  readonly slot: ClaimSlot;
}

export interface MarketClaim {
  readonly userId: string;
  readonly businessKey: string;
  readonly holds: readonly MarketHold[];
}

export interface MarketHolder {
  readonly market: string;
  readonly slot: string;
  readonly userId: string;
  readonly businessKey: string;
  readonly until: Date | null;
}

export class MarketHeld extends Error {
  readonly code = 'trade.market_held';
  constructor(readonly holder: MarketHolder) {
    super(`${holder.market} is held by ${holder.businessKey}`);
  }
}

export const holdsMarkets = (holder: Pick<MarketHolder, 'userId' | 'businessKey'>, claim: Pick<MarketClaim, 'userId' | 'businessKey'>) =>
  holder.userId === claim.userId && holder.businessKey === claim.businessKey;

export function blockingHolder(claim: MarketClaim, held: readonly MarketHolder[], at: Date): MarketHolder | null {
  const others = held.filter((h) => !holdsMarkets(h, claim) && (h.until === null || h.until.getTime() > at.getTime()));
  for (const { market, slot } of claim.holds) {
    const blocker = others.find((h) => h.market === market && (slot === 'any' || h.slot === slot));
    if (blocker) return blocker;
  }
  return null;
}

const marketOf = ({ venueId, owner }: UserVenueAccount, subAccount: string | null, symbol: string) =>
  [venueId, owner.toLowerCase(), subAccount?.toLowerCase() ?? '', symbol].join('|');

export function claimedOrders(intent: VenueIntent): readonly PlaceUserOrderIntent[] {
  const orders = intent.kind === 'place_order' ? [intent] : intent.kind === 'place_orders' ? intent.orders : [];
  const placed = intent.kind === 'replace_order' ? [intent.order] : orders;
  return placed.filter((o) => !(o.reduceOnly && o.trigger));
}

export function claimedSymbols(intent: VenueIntent): readonly string[] {
  if (intent.kind === 'amend_order' || intent.kind === 'move_position') return [intent.symbol];
  return [...new Set(claimedOrders(intent).map((o) => o.symbol))].sort();
}

export const mayCloseWhole = (order: PlaceUserOrderIntent): boolean => order.reduceOnly && order.type === 'market' && !order.trigger;

function wholeCloseOf(order: PlaceUserOrderIntent, positions: readonly UserVenuePosition[]): ClaimSlot | null {
  if (!mayCloseWhole(order)) return null;
  const side = order.side === 'sell' ? 'long' : 'short';
  const held = positions.find((p) => p.symbol === order.symbol && p.side === side);
  return held !== undefined && held.size === order.amount ? `close:${side}` : null;
}

export interface ClaimFacts {
  readonly account: UserVenueAccount;
  readonly intent: VenueIntent;
  readonly perpetuals: ReadonlySet<string>;
  readonly positions: readonly UserVenuePosition[];
  readonly exitOf: string | null;
}

export function marketHolds({ account, intent, perpetuals, positions, exitOf }: ClaimFacts): readonly MarketHold[] {
  const holds: MarketHold[] = [];
  const hold = (symbol: string, slot: ClaimSlot, subAccount = account.subAccount) => {
    const market = marketOf(account, subAccount, symbol);
    if (!holds.some((h) => h.market === market && h.slot === slot)) holds.push({ market, slot });
  };
  if (intent.kind === 'amend_order' && perpetuals.has(intent.symbol)) hold(intent.symbol, 'any');
  if (intent.kind === 'move_position' && perpetuals.has(intent.symbol)) {
    hold(intent.symbol, 'any');
    hold(intent.symbol, 'any', intent.subAccount);
  }
  const slots = claimedOrders(intent)
    .filter((o) => perpetuals.has(o.symbol))
    .map((o) => ({
      symbol: o.symbol,
      slot: exitOf !== null && o.reduceOnly ? (`exit:${exitOf}` as const) : (wholeCloseOf(o, positions) ?? 'any'),
    }));
  const alone = new Set(slots.filter((s) => s.slot === 'any').map((s) => s.symbol));
  for (const { symbol, slot } of slots) hold(symbol, alone.has(symbol) ? 'any' : slot);
  return holds.sort((x, y) => (x.market < y.market ? -1 : x.market > y.market ? 1 : x.slot < y.slot ? -1 : 1));
}
