import { add, compare, div, formatAmount, isNegative, mul, parseAmount, sub, sum, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  assertSignatureMatches,
  assertSignerMaySign,
  VenueRefusalError,
  type AsOf,
  type MaybeKnown,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueBalance,
  type UserVenueMarket,
  type UserVenueOrder,
  type UserVenuePosition,
  type VenueSignature,
} from './user-venue.js';

/**
 * External: THE AGENT CAP — the most an agent key may commit, checked before it signs.
 *
 * WHY THE CAP IS OURS, AND WHY IT BINDS
 *
 * A venue agent key (Hyperliquid `approveAgent`) can trade the account it was
 * approved for and nothing else: it can never withdraw or approve (the venue's
 * rule, and `assertSignerMaySign`). It has no amount limit of its own. So the
 * person's cap ("my assistant may use at most 200 USDC") is ours to enforce,
 * and it can only bind if the agent key never signs without asking us:
 * INTAFACED holds the venue agent key, the person's assistant calls our API
 * with its own scoped API key, and every action the venue key signs goes
 * through `CappedAgentSigner.sign` below. An assistant that held the venue
 * agent key itself could sign around any cap of ours, so it never gets it
 * (J-agents-21: "our copy of the venue agent key").
 *
 * Two checks, one cap (J-agents-21 "Money"):
 *   · **Funding.** The person's own moves into the agent's sub-account, less
 *     the moves out, never exceed the cap (`assertAgentFundingWithinCap`),
 *     checked before the person's wallet is asked to sign the move.
 *   · **Orders.** Every agent order's commitment, added to what the agent
 *     account already has in use, never exceeds the cap
 *     (`checkAgentOrderWithinCap`), checked before the agent key signs. This
 *     is the backstop when the sub-account holds more than the cap: profits,
 *     or a transfer the person made on the venue directly.
 *
 * What "in use" means, in the cap's asset (the quote, USDC), as the venue
 * reports it: quote locked by resting orders, the margin of open positions,
 * and every other asset the account holds valued at its mark. A holding with
 * no known mark makes "in use" unknown, and an order that adds commitment is
 * then refused `agent_cap_unmeasured`, never waved through on a guess.
 *
 * What an order commits: a spot buy, its amount at its limit (or worst) price;
 * a perpetual, that notional divided by the account's leverage on the market
 * as the venue records it (its leverage read, else the leverage its open
 * position on that market reports), or the whole notional (1x) when it reports
 * neither; a spot sell and any reduce-only order, nothing. A cancel commits
 * nothing and is allowed even after the cap is revoked, so a revoke can cancel
 * the agent's resting orders before its key is dropped.
 *
 * One signer per agent key. Two agent orders checked at once would each see
 * the other's commitment missing, so `CappedAgentSigner` runs one check at a
 * time per account and reserves each signed order's commitment until the
 * caller reports the venue's definite answer (`settle`). When a `pending`
 * reader is supplied, every check also counts every stored signed action on
 * that account whose venue answer is not yet definite, so a process restart
 * never drops a signed order that can still land or be resent.
 */

export interface AgentCap {
  readonly account: UserVenueAccount;
  readonly agentAddress: string;
  readonly asset: string;
  readonly cap: Amount;
  readonly validUntil: Date | null;
  readonly revokedAt: Date | null;
}

export type AgentCapErrorCode =
  | 'agents.account_ceiling_unset'
  | 'agents.account_cap_above_ceiling'
  | 'agents.account_cap_exceeded'
  | 'agents.account_cap_invalid'
  | 'agents.order_bound_unset'
  | 'agents.price_bound_unset'
  | 'agents.markets_unset'
  | 'agents.order_above_bound'
  | 'agents.price_past_bound'
  | 'agents.market_not_allowed';

export class AgentCapError extends Error {
  constructor(
    readonly code: AgentCapErrorCode,
    readonly detail: string,
    readonly room: Amount | null = null,
  ) {
    super(`${code}: ${detail}`);
    this.name = 'AgentCapError';
  }
}

export function assertAgentCapWithinCeiling(cap: Amount, ceiling: Amount | null, asset: string): void {
  if (ceiling === null) {
    throw new AgentCapError('agents.account_ceiling_unset', 'the owner has published no ceiling for agent accounts, so none can be made');
  }
  if (compare(cap, ZERO) <= 0) {
    throw new AgentCapError('agents.account_cap_invalid', `a cap must be above zero, got ${formatAmount(cap)} ${asset}`);
  }
  if (compare(cap, ceiling) > 0) {
    throw new AgentCapError(
      'agents.account_cap_above_ceiling',
      `a cap of ${formatAmount(cap)} ${asset} is above the ceiling of ${formatAmount(ceiling)} ${asset}`,
      ceiling,
    );
  }
}

export function agentFundingRoom(cap: Amount, movedIn: Amount, movedOut: Amount): { readonly net: Amount; readonly room: Amount } {
  const net = isNegative(sub(movedIn, movedOut)) ? ZERO : sub(movedIn, movedOut);
  const room = isNegative(sub(cap, net)) ? ZERO : sub(cap, net);
  return { net, room };
}

export function assertAgentFundingWithinCap(cap: AgentCap, movedIn: Amount, movedOut: Amount, move: Amount): void {
  if (compare(move, ZERO) <= 0) {
    throw new AgentCapError('agents.account_cap_invalid', `a move must be above zero, got ${formatAmount(move)} ${cap.asset}`);
  }
  const { room } = agentFundingRoom(cap.cap, movedIn, movedOut);
  if (compare(move, room) > 0) {
    throw new AgentCapError(
      'agents.account_cap_exceeded',
      `moving ${formatAmount(move)} ${cap.asset} would pass the cap of ${formatAmount(cap.cap)} ${cap.asset}; ${formatAmount(room)} ${cap.asset} of room is left`,
      room,
    );
  }
}

export interface AgentCapSnapshot {
  readonly markets: readonly UserVenueMarket[];
  readonly balances: readonly UserVenueBalance[];
  readonly openOrders: readonly UserVenueOrder[];
  readonly positions: readonly UserVenuePosition[];
  readonly leverage: (symbol: string) => MaybeKnown<number>;
}

export interface PendingAgentOrder {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly reduceOnly: boolean;
  readonly notional: Amount;
}

export interface AgentCapPending {
  readonly orders: ReadonlyMap<string, readonly PendingAgentOrder[]>;
  readonly leverage: readonly { readonly symbol: string; readonly leverageBps: number }[];
}

export type AgentCapMarks = (asset: string) => MaybeKnown<Amount>;

export interface AgentCapCheck {
  readonly commitment: Amount;
  readonly inUse: Amount | null;
  readonly room: Amount | null;
}

const ONE_X = 10_000;
const BPS_OF_1X = parseAmount(String(ONE_X));
const NOTHING: AgentCapCheck = { commitment: ZERO, inUse: null, room: null };

function refuse(
  account: UserVenueAccount,
  code:
    | 'agent_cap_exceeded'
    | 'agent_cap_inactive'
    | 'agent_cap_unmeasured'
    | 'agent_outside_capped_account'
    | 'unknown_market'
    | 'unknown_order',
  detail: string,
): never {
  throw new VenueRefusalError({ venueId: account.venueId, code, detail });
}

function sameAccount(a: UserVenueAccount, b: UserVenueAccount): boolean {
  return a.venueId === b.venueId && a.owner.toLowerCase() === b.owner.toLowerCase() && (a.subAccount ?? null) === (b.subAccount ?? null);
}

function maxOf(values: readonly Amount[]): Amount {
  return values.reduce((m, v) => (compare(v, m) > 0 ? v : m), ZERO);
}

export function checkAgentOrderWithinCap(
  prepared: PreparedVenueAction,
  cap: AgentCap,
  snapshot: AgentCapSnapshot,
  marks: AgentCapMarks,
  pending: AgentCapPending,
  now: Date,
): AgentCapCheck {
  const { account, signer, intent } = prepared;
  if (signer.role !== 'agent' || signer.address.toLowerCase() !== cap.agentAddress.toLowerCase()) {
    refuse(
      account,
      'agent_outside_capped_account',
      `${signer.address.toLowerCase()} is not this cap's agent key (${cap.agentAddress.toLowerCase()})`,
    );
  }
  if (!sameAccount(account, cap.account)) {
    refuse(
      account,
      'agent_outside_capped_account',
      `the agent key may trade only its own sub-account (${cap.account.subAccount ?? 'main'}), not ${account.subAccount ?? 'main'}`,
    );
  }
  assertSignerMaySign(account, signer, intent);

  if (intent.kind === 'cancel_order' || intent.kind === 'cancel_orders') return NOTHING;

  if (cap.revokedAt !== null)
    refuse(account, 'agent_cap_inactive', `the person revoked this agent at ${cap.revokedAt.toISOString()}; only cancels are allowed`);
  if (cap.validUntil !== null && now.getTime() >= cap.validUntil.getTime()) {
    refuse(account, 'agent_cap_inactive', `this agent's cap expired at ${cap.validUntil.toISOString()}; only cancels are allowed`);
  }
  if (intent.kind !== 'place_order' && intent.kind !== 'amend_order' && intent.kind !== 'update_leverage') {
    refuse(account, 'agent_outside_capped_account', `an agent key cannot sign ${intent.kind}`);
  }

  const marketOf = (symbol: string): UserVenueMarket => {
    const m = snapshot.markets.find((x) => x.symbol === symbol);
    if (!m) refuse(account, 'unknown_market', `${symbol} is not listed for this account`);
    if (m.quoteAsset !== cap.asset)
      refuse(account, 'agent_cap_unmeasured', `${symbol} is quoted in ${m.quoteAsset}; this cap is counted in ${cap.asset}`);
    return m;
  };

  const levCut = intent.kind === 'update_leverage' ? intent : null;
  if (levCut && (!Number.isInteger(levCut.leverageBps) || levCut.leverageBps < ONE_X)) {
    refuse(account, 'agent_cap_unmeasured', `a leverage of ${levCut.leverageBps} bps is below 1x`);
  }
  const recordedLeverage = (symbol: string): number => {
    const venue = snapshot.leverage(symbol);
    const position = snapshot.positions.find((p) => p.symbol === symbol);
    return venue.known ? venue.value : position ? position.leverageBps : ONE_X;
  };
  const leverageOf = (symbol: string): number => {
    let lev = recordedLeverage(symbol);
    if (!Number.isInteger(lev) || lev < ONE_X)
      refuse(account, 'agent_cap_unmeasured', `the venue reports a leverage of ${lev} bps on ${symbol}, below 1x`);
    for (const p of pending.leverage) if (p.symbol === symbol && p.leverageBps < lev) lev = p.leverageBps;
    if (levCut && levCut.symbol === symbol && levCut.leverageBps < lev) lev = levCut.leverageBps;
    return lev;
  };
  const commits = (o: { symbol: string; side: 'buy' | 'sell'; reduceOnly: boolean; notional: Amount }): Amount => {
    const m = marketOf(o.symbol);
    if (m.kind === 'spot') return o.side === 'buy' ? o.notional : ZERO;
    if (o.reduceOnly) return ZERO;
    return div(mul(o.notional, BPS_OF_1X, 'ceil'), parseAmount(String(leverageOf(o.symbol))), 'ceil');
  };

  let commitment = ZERO;
  let replaced: UserVenueOrder | null = null;
  if (intent.kind === 'amend_order') {
    const cloid = intent.venueClientOrderId;
    replaced = snapshot.openOrders.find((o) => o.venueClientOrderId === cloid) ?? null;
    if (!replaced) refuse(account, 'unknown_order', `no resting order with client id ${cloid} on this account`);
    if (replaced.symbol !== intent.symbol)
      refuse(account, 'unknown_order', `order ${cloid} rests on ${replaced.symbol}, not ${intent.symbol}`);
    commitment = commits({
      symbol: replaced.symbol,
      side: replaced.side,
      reduceOnly: replaced.reduceOnly,
      notional: mul(intent.amount, intent.price, 'ceil'),
    });
  } else if (intent.kind === 'place_order') {
    commitment = commits({
      symbol: intent.symbol,
      side: intent.side,
      reduceOnly: intent.reduceOnly,
      notional: mul(intent.amount, intent.price, 'ceil'),
    });
  } else {
    marketOf(intent.symbol);
    const before = recordedLeverage(intent.symbol);
    const lowestPending = pending.leverage.filter((p) => p.symbol === intent.symbol).reduce((m, p) => Math.min(m, p.leverageBps), before);
    if (intent.leverageBps >= lowestPending) return NOTHING;
  }
  if (!levCut && compare(commitment, ZERO) === 0) return NOTHING;

  const self = prepared.venueClientOrderId ?? replaced?.venueClientOrderId ?? null;
  const reservedFor = (id: string | null): Amount => (id === null ? ZERO : maxOf((pending.orders.get(id) ?? []).map(commits)));
  const parts: Amount[] = [];
  const live = new Set<string>();
  let selfHeld = reservedFor(self);
  for (const o of snapshot.openOrders) {
    if (o.venueClientOrderId !== null) live.add(o.venueClientOrderId);
    const lock = o.lockedAsset === cap.asset ? o.locked : ZERO;
    const own = commits({ symbol: o.symbol, side: o.side, reduceOnly: o.reduceOnly, notional: mul(o.remaining, o.price, 'ceil') });
    const held = maxOf([lock, own, reservedFor(o.venueClientOrderId)]);
    if (o === replaced || (self !== null && o.venueClientOrderId === self)) selfHeld = maxOf([selfHeld, held]);
    else parts.push(held);
  }
  for (const id of pending.orders.keys()) {
    if (id !== self && !live.has(id)) parts.push(reservedFor(id));
  }
  for (const p of snapshot.positions) {
    const m = marketOf(p.symbol);
    const atLev =
      m.kind === 'perpetual'
        ? div(
            mul(mul(p.size, p.markPrice, 'ceil'), BPS_OF_1X, 'ceil'),
            parseAmount(String(Math.min(p.leverageBps, leverageOf(p.symbol)))),
            'ceil',
          )
        : ZERO;
    parts.push(maxOf([p.margin, atLev]));
  }
  for (const b of snapshot.balances) {
    if (b.asset === cap.asset || compare(b.total, ZERO) === 0) continue;
    const mark = marks(b.asset);
    if (!mark.known) {
      refuse(
        account,
        'agent_cap_unmeasured',
        `the account holds ${formatAmount(b.total)} ${b.asset} and its mark in ${cap.asset} is not known, so the room under the cap is not known`,
      );
    }
    parts.push(mul(b.total, mark.value, 'ceil'));
  }
  const others = sum(parts);
  const inUse = add(others, selfHeld);
  const left = sub(cap.cap, inUse);
  const room = isNegative(left) ? ZERO : left;
  if (levCut) {
    if (compare(inUse, cap.cap) > 0) {
      refuse(
        account,
        'agent_cap_exceeded',
        `at ${levCut.leverageBps / ONE_X}x on ${levCut.symbol} the account would have ${formatAmount(inUse)} ${cap.asset} in use, past the cap of ${formatAmount(cap.cap)} ${cap.asset}`,
      );
    }
    return { commitment: ZERO, inUse, room };
  }
  if (compare(commitment, selfHeld) <= 0) return { commitment, inUse, room };
  const roomForKey = isNegative(sub(cap.cap, others)) ? ZERO : sub(cap.cap, others);
  if (compare(commitment, roomForKey) > 0) {
    refuse(
      account,
      'agent_cap_exceeded',
      `this order commits ${formatAmount(commitment)} ${cap.asset}; the cap is ${formatAmount(cap.cap)} ${cap.asset} and ${formatAmount(roomForKey)} ${cap.asset} of room is left`,
    );
  }
  return { commitment, inUse, room };
}

export interface AgentDrainBounds {
  readonly maxOrderNotional: Amount | null;
  readonly worstPriceBps: Amount | null;
  readonly markets: readonly string[] | null;
}

const TEN_THOUSAND = parseAmount('10000');

export function checkAgentOrderWithinBounds(
  prepared: PreparedVenueAction,
  bounds: AgentDrainBounds,
  markets: readonly UserVenueMarket[],
  marks: AgentCapMarks,
  side: 'buy' | 'sell' | null,
): void {
  const { intent, account } = prepared;
  if (intent.kind === 'cancel_order' || intent.kind === 'cancel_orders') return;
  if (intent.kind !== 'place_order' && intent.kind !== 'amend_order' && intent.kind !== 'update_leverage') return;
  if (bounds.markets === null) {
    throw new AgentCapError(
      'agents.markets_unset',
      'the owner has published no markets an assistant may trade, so no agent order is signed',
    );
  }
  if (!bounds.markets.includes(intent.symbol)) {
    throw new AgentCapError(
      'agents.market_not_allowed',
      `an assistant may trade ${bounds.markets.length ? bounds.markets.join(', ') : 'no market'}, not ${intent.symbol}`,
    );
  }
  if (intent.kind === 'update_leverage') return;
  if (bounds.maxOrderNotional === null) {
    throw new AgentCapError('agents.order_bound_unset', 'the owner has published no largest agent order, so no agent order is signed');
  }
  if (bounds.worstPriceBps === null) {
    throw new AgentCapError(
      'agents.price_bound_unset',
      'the owner has published no worst price against the mark for agent orders, so no agent order is signed',
    );
  }
  const market = markets.find((m) => m.symbol === intent.symbol);
  if (!market) refuse(account, 'unknown_market', `${intent.symbol} is not listed for this account`);
  if (compare(bounds.worstPriceBps, TEN_THOUSAND) >= 0) {
    throw new AgentCapError(
      'agents.price_bound_unset',
      'the worst price bound must be below 10000 bps, or a sell could name no price at all',
    );
  }
  const notional = mul(intent.amount, intent.price, 'ceil');
  if (compare(notional, bounds.maxOrderNotional) > 0) {
    throw new AgentCapError(
      'agents.order_above_bound',
      `this order is ${formatAmount(notional)} ${market.quoteAsset}; an assistant's largest order is ${formatAmount(bounds.maxOrderNotional)} ${market.quoteAsset}`,
      bounds.maxOrderNotional,
    );
  }
  if (side === null) refuse(account, 'unknown_order', `no resting order to amend on ${intent.symbol}`);
  const mark = marks(market.baseAsset);
  if (!mark.known) {
    refuse(account, 'agent_cap_unmeasured', `the mark of ${market.baseAsset} is not known, so the price bound can't be judged`);
  }
  const worst =
    side === 'buy'
      ? div(mul(mark.value, add(TEN_THOUSAND, bounds.worstPriceBps), 'floor'), TEN_THOUSAND, 'floor')
      : div(mul(mark.value, sub(TEN_THOUSAND, bounds.worstPriceBps), 'ceil'), TEN_THOUSAND, 'ceil');
  const past = side === 'buy' ? compare(intent.price, worst) > 0 : compare(intent.price, worst) < 0;
  if (past) {
    throw new AgentCapError(
      'agents.price_past_bound',
      `a ${side} at ${formatAmount(intent.price)} is past the worst price an assistant may take, ${formatAmount(worst)} (${formatAmount(bounds.worstPriceBps)} bps from the mark ${formatAmount(mark.value)})`,
      worst,
    );
  }
}

export interface AgentCapLeverageRead {
  leverage(account: UserVenueAccount, symbol: string): Promise<AsOf<{ readonly leverageBps: number } | null>>;
}

export type AgentCapVenue = Pick<UserVenue, 'markets' | 'balances' | 'openOrders' | 'positions'> & Partial<AgentCapLeverageRead>;

export type AgentKeySign = (prepared: PreparedVenueAction) => Promise<VenueSignature>;

export class CappedAgentSigner {
  readonly #signRaw: AgentKeySign;
  readonly #venue: AgentCapVenue;
  readonly #marks: AgentCapMarks;
  readonly #bounds: AgentDrainBounds;
  readonly #priceMarks: AgentCapMarks;
  readonly #pending: ((account: UserVenueAccount) => Promise<AgentCapPending>) | null;
  readonly #now: () => Date;
  readonly #orders = new Map<string, PendingAgentOrder[]>();
  readonly #leverage = new Map<string, { readonly symbol: string; readonly leverageBps: number }>();
  #queue: Promise<unknown> = Promise.resolve();

  constructor(opts: {
    readonly sign: AgentKeySign;
    readonly venue: AgentCapVenue;
    readonly marks: AgentCapMarks;
    readonly bounds: AgentDrainBounds;
    readonly priceMarks?: AgentCapMarks;
    readonly pending?: (account: UserVenueAccount) => Promise<AgentCapPending>;
    readonly now?: () => Date;
  }) {
    this.#signRaw = opts.sign;
    this.#venue = opts.venue;
    this.#marks = opts.marks;
    this.#bounds = opts.bounds;
    this.#priceMarks = opts.priceMarks ?? opts.marks;
    this.#pending = opts.pending ?? null;
    this.#now = opts.now ?? (() => new Date());
  }

  sign(prepared: PreparedVenueAction, cap: AgentCap): Promise<{ readonly signature: VenueSignature; readonly check: AgentCapCheck }> {
    const run = this.#queue.then(() => this.#checkAndSign(prepared, cap));
    this.#queue = run.catch(() => undefined);
    return run;
  }

  settle(key: string): void {
    this.#orders.delete(key);
    this.#leverage.delete(key);
  }

  async #checkAndSign(prepared: PreparedVenueAction, cap: AgentCap) {
    const { account, intent } = prepared;
    const [markets, balances, openOrders, positions, storedPending] = await Promise.all([
      this.#venue.markets(account),
      this.#venue.balances(account),
      this.#venue.openOrders(account),
      this.#venue.positions(account),
      this.#pending && intent.kind !== 'cancel_order' && intent.kind !== 'cancel_orders'
        ? this.#pending(account)
        : Promise.resolve<AgentCapPending | null>(null),
    ]);
    const mergedOrders = new Map<string, PendingAgentOrder[]>();
    const addPending = (src: ReadonlyMap<string, readonly PendingAgentOrder[]>) => {
      for (const [id, list] of src) {
        const dst = mergedOrders.get(id) ?? [];
        dst.push(...list);
        mergedOrders.set(id, dst);
      }
    };
    addPending(this.#orders);
    if (storedPending) addPending(storedPending.orders);
    const mergedLeverage = [...this.#leverage.values(), ...(storedPending?.leverage ?? [])];

    const perps = new Set(markets.value.filter((m) => m.kind === 'perpetual').map((m) => m.symbol));
    const symbols = new Set<string>();
    if (intent.kind === 'place_order' || intent.kind === 'amend_order' || intent.kind === 'update_leverage') symbols.add(intent.symbol);
    for (const o of openOrders.value) symbols.add(o.symbol);
    for (const p of positions.value) symbols.add(p.symbol);
    for (const list of mergedOrders.values()) for (const o of list) symbols.add(o.symbol);
    const levRead = this.#venue.leverage?.bind(this.#venue);
    const levs = new Map<string, number>();
    if (levRead) {
      await Promise.all(
        [...symbols]
          .filter((s) => perps.has(s))
          .map(async (s) => {
            const r = await levRead(account, s);
            if (r.value) levs.set(s, r.value.leverageBps);
          }),
      );
    }
    const snapshot: AgentCapSnapshot = {
      markets: markets.value,
      balances: balances.value,
      openOrders: openOrders.value,
      positions: positions.value,
      leverage: (s) => (levs.has(s) ? { known: true, value: levs.get(s)! } : { known: false }),
    };
    const pending: AgentCapPending = { orders: mergedOrders, leverage: mergedLeverage };
    const check = checkAgentOrderWithinCap(prepared, cap, snapshot, this.#marks, pending, this.#now());
    const restingSide =
      intent.kind === 'amend_order'
        ? (openOrders.value.find((o) => o.venueClientOrderId === prepared.venueClientOrderId)?.side ?? null)
        : null;
    checkAgentOrderWithinBounds(
      prepared,
      this.#bounds,
      markets.value,
      this.#priceMarks,
      intent.kind === 'place_order' ? intent.side : restingSide,
    );
    const signature = await this.#signRaw(prepared);
    assertSignatureMatches(prepared, signature);
    if (intent.kind === 'update_leverage') {
      this.#leverage.set(prepared.nonce, { symbol: intent.symbol, leverageBps: intent.leverageBps });
    } else if ((intent.kind === 'place_order' || intent.kind === 'amend_order') && prepared.venueClientOrderId !== null) {
      const resting = openOrders.value.find((o) => o.venueClientOrderId === prepared.venueClientOrderId);
      const side = intent.kind === 'place_order' ? intent.side : resting!.side;
      const reduceOnly = intent.kind === 'place_order' ? intent.reduceOnly : resting!.reduceOnly;
      const list = this.#orders.get(prepared.venueClientOrderId) ?? [];
      list.push({ symbol: intent.symbol, side, reduceOnly, notional: mul(intent.amount, intent.price, 'ceil') });
      this.#orders.set(prepared.venueClientOrderId, list);
    }
    return { signature, check };
  }
}
