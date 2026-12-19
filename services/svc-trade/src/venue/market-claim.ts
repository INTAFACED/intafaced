import type { PlaceUserOrderIntent, UserVenueAccount, UserVenuePosition, VenueIntent } from '@intafaced/venue-contracts';

type CloseSlot = `close:${'long' | 'short'}:${bigint}`;
type ClaimSlot = 'any' | CloseSlot | `exit:${string}`;

export interface MarketHold {
  readonly market: string;
  readonly slot: ClaimSlot;
  readonly alone: boolean;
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

const closeIn = (slot: string) => {
  const [, side, size] = /^close:(long|short):(\d+)$/u.exec(slot) ?? [];
  return side !== undefined && size !== undefined ? { side, size: BigInt(size) } : null;
};

function sameExit(held: string, asked: string): boolean {
  const [first, second] = [closeIn(held), closeIn(asked)];
  return first && second ? first.side === second.side && first.size >= second.size : held === asked;
}

export function blockingHolder(claim: MarketClaim, held: readonly MarketHolder[], at: Date): MarketHolder | null {
  const others = held.filter((h) => !holdsMarkets(h, claim) && (h.until === null || h.until.getTime() > at.getTime()));
  for (const { market, slot, alone } of claim.holds) {
    const blocker = others.find((h) => h.market === market && (alone || sameExit(h.slot, slot)));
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

const closedSide = (order: PlaceUserOrderIntent) => (order.side === 'sell' ? 'long' : 'short');

const closesAtMarket = (order: PlaceUserOrderIntent): boolean => order.reduceOnly && order.type === 'market' && !order.trigger;

export interface ClaimFacts {
  readonly account: UserVenueAccount;
  readonly intent: VenueIntent;
  readonly perpetuals: ReadonlySet<string>;
  readonly exitOf: string | null;
}

export function marketHolds({ account, intent, perpetuals, exitOf }: ClaimFacts): readonly MarketHold[] {
  const holds: MarketHold[] = [];
  const hold = (symbol: string, slot: ClaimSlot, subAccount = account.subAccount) => {
    const market = marketOf(account, subAccount, symbol);
    if (!holds.some((h) => h.market === market && h.slot === slot)) holds.push({ market, slot, alone: !slot.startsWith('exit:') });
  };
  if (intent.kind === 'amend_order' && perpetuals.has(intent.symbol)) hold(intent.symbol, 'any');
  if (intent.kind === 'move_position' && perpetuals.has(intent.symbol)) {
    hold(intent.symbol, 'any');
    hold(intent.symbol, 'any', intent.subAccount);
  }
  const slotOf = (o: PlaceUserOrderIntent): ClaimSlot => {
    if (exitOf !== null && o.reduceOnly) return `exit:${exitOf}`;
    return closesAtMarket(o) ? `close:${closedSide(o)}:${o.amount}` : 'any';
  };
  const slots = claimedOrders(intent)
    .filter((o) => perpetuals.has(o.symbol))
    .map((o) => ({ symbol: o.symbol, slot: slotOf(o) }));
  const plain = new Set(slots.filter((s) => s.slot === 'any').map((s) => s.symbol));
  for (const { symbol, slot } of slots) hold(symbol, plain.has(symbol) ? 'any' : slot);
  return holds.sort((x, y) => (x.market < y.market ? -1 : x.market > y.market ? 1 : x.slot < y.slot ? -1 : 1));
}

export const mayBeFullClose = ({ holds }: MarketClaim): boolean => holds.some(({ slot }) => closeIn(slot) !== null);

export function fullClosesPass(claim: MarketClaim, account: UserVenueAccount, positions: readonly UserVenuePosition[]): MarketClaim {
  const full = new Set(positions.map((p) => `${marketOf(account, account.subAccount, p.symbol)} close:${p.side}:${p.size}`));
  const waits = new Set(claim.holds.filter((h) => h.alone && !full.has(`${h.market} ${h.slot}`)).map((h) => h.market));
  return { ...claim, holds: claim.holds.map((h) => ({ ...h, alone: waits.has(h.market) })) };
}
