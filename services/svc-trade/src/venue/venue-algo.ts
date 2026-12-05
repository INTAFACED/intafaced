import { randomUUID } from 'node:crypto';
import { compare, formatAmount, mul, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import type { PlaceUserOrderIntent, UserVenueAccount, UserVenueMarket } from '@intafaced/venue-contracts';
import { planTwapSlices } from '../algo/schedule.js';
import { TradeError, type TradeErrorCode } from '../spot/types.js';
import { SPOT_ENGINE_LABEL, SpotConditionalError, type VenueSpotConditionals } from './spot-conditionals.js';
import { LIVE_VENUE_ALGO_STATUSES, type VenueAlgoOrder, type VenueAlgoStatus, type VenueAlgoStore } from './venue-algo-store.js';
import { assertTradingLevel, type UserVenueDoor } from './user-venue-door.js';

/**
 * A TWAP ON THE PERSON'S OWN VENUE ACCOUNT, RUN BY OUR ENGINE (J-cex-spot-15 #6; SP-conditional-algo-04).
 *
 * Money (J-cex-spot-15 "Money"): API orders behave exactly as the desk, and the ledger posts nothing. The venue runs no
 * TWAP that waits for a trigger or can be amended, so the schedule is held here, the way a kind the venue lacks is held for
 * a conditional spot order (spot-conditionals.ts): once its trigger is reached on the venue's last traded price, each slice
 * is sent as one ordinary immediate-or-cancel order on the person's own venue account, signed by the spot-order agent key
 * the person approved in their own wallet (the agent permission), never by a key of ours alone. The venue holds the funds
 * and locks each slice while it trades; nothing rests after it, so a cancel stops the schedule and leaves nothing behind.
 *
 * Crash points (whose funds are stranded?): none. Each due slice is claimed against the order's current `active` status
 * (`active` -> `sending`) before anything is signed or sent, so a cancelled order sends nothing. A slice is sent under
 * its business key (`venue-algo:<owner>:<clientAlgoId>:<slice>`), from which the venue's client order id derives, before
 * the schedule moves past it; a worker that crashes after claiming or sending finishes the same slice under the same key
 * on its next pass, which the venue takes once. A cancel arriving while a slice is `sending` moves it to `cancelling` so
 * no further slice is claimed and it ends `cancelled` once that claimed slice settles. The funds only ever sit on the
 * person's own venue account.
 */

const DECIMAL_RE = /^\d+(\.\d+)?$/;
const CLIENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** The kinds our engine runs on the person's venue account; every other algo kind is refused by name there. */
const VENUE_ALGO_KINDS = ['twap'] as const;

export interface VenueAlgoRequest {
  readonly owner?: unknown;
  readonly kind?: unknown;
  readonly symbol?: unknown;
  readonly side?: unknown;
  readonly totalQty?: unknown;
  readonly durationMs?: unknown;
  readonly sliceIntervalMs?: unknown;
  readonly limitPrice?: unknown;
  readonly triggerPrice?: unknown;
  readonly clientAlgoId?: unknown;
}

/** The algo order API's states (algo/present.ts `algoApiState`), from this order's own status and its slices' fills. */
export type VenueAlgoState = 'live' | 'effective' | 'partially_effective' | 'canceled' | 'order_failed';

export interface VenueAlgoSliceView {
  readonly sliceIndex: number;
  readonly qty: string;
  readonly orderKey: string;
  readonly venueClientOrderId: string | null;
  /** The venue's own state of the slice's order, or `unknown` when it could not be read just now. */
  readonly status: string;
  readonly filled: string | null;
}

export interface VenueAlgoView {
  readonly id: string;
  readonly clientAlgoId: string;
  readonly kind: 'twap';
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly owner: string;
  readonly restsOn: 'engine';
  readonly label: string;
  readonly agentPermission: { readonly agentAddress: string };
  readonly totalQty: string;
  readonly durationMs: number;
  readonly sliceIntervalMs: number;
  readonly limitPrice: string | null;
  readonly triggerPrice: string | null;
  readonly triggerSource: 'last';
  readonly triggeredAt: string | null;
  readonly awaitingTrigger: boolean;
  readonly slicesPlanned: number;
  readonly nextSliceIndex: number;
  readonly childrenEmitted: number;
  /** The sum of the slices' fills as the venue reports them now: never a stored figure. */
  readonly filledQty: string;
  readonly status: VenueAlgoStatus;
  readonly state: VenueAlgoState;
  readonly failure: string | null;
  readonly createdAt: string;
  readonly children: readonly VenueAlgoSliceView[];
}

export interface VenueAlgoDeps {
  readonly door: UserVenueDoor;
  readonly store: VenueAlgoStore;
  /** The spot-order key the person approved: its approval read, and every slice signed and sent under it. */
  readonly agent: Pick<VenueSpotConditionals, 'agent' | 'sendAsAgent' | 'orderOf'> & {
    readonly freezeOwners?: VenueSpotConditionals['freezeOwners'];
  };
  readonly now: () => Date;
}

const bad = (message: string, code: TradeErrorCode = 'trade.algo_invalid_qty'): never => {
  throw new TradeError(message, code);
};
const given = (v: unknown) => v !== undefined && v !== null && v !== '';
const fmt = (v: Amount | null) => (v === null ? null : formatAmount(v));

function positive(v: unknown, field: string): Amount {
  if (typeof v !== 'string' || !DECIMAL_RE.test(v.trim())) return bad(`${field} must be a decimal string`);
  const amount = parseAmount(v.trim());
  if (compare(amount, ZERO) <= 0) bad(`${field} must be above zero`);
  return amount;
}

function wholeMs(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0)
    return bad(`${field} must be a whole number of milliseconds above zero`, 'trade.algo_invalid_schedule');
  return v;
}

/** The business key of one slice's venue order. */
export const venueAlgoKey = (row: Pick<VenueAlgoOrder, 'owner' | 'clientKey'>, slice: number) =>
  `venue-algo:${row.owner}:${row.clientKey}:${slice}`;

/** Whether `last` has reached the trigger, from the side of the last trade the trigger was set against. */
export function triggerReached(trigger: Amount, above: boolean, last: Amount): boolean {
  return above ? compare(last, trigger) >= 0 : compare(last, trigger) <= 0;
}

function stateOf(status: VenueAlgoStatus, filled: Amount, total: Amount): VenueAlgoState {
  if (status === 'active' || status === 'sending') return 'live';
  if (status === 'cancelled' || status === 'cancelling') return 'canceled';
  if (status === 'failed') return 'order_failed';
  return compare(filled, total) >= 0 ? 'effective' : compare(filled, ZERO) > 0 ? 'partially_effective' : 'order_failed';
}

export class VenueAlgoOrders {
  constructor(private readonly deps: VenueAlgoDeps) {}

  private async spotMarket(owner: string, symbol: string): Promise<{ account: UserVenueAccount; market: UserVenueMarket }> {
    const account = await this.deps.door.account(owner);
    const venue = await this.deps.door.venue();
    const market = (await venue.markets(account)).value.find((m) => m.symbol === symbol);
    if (!market || market.kind !== 'spot')
      return bad(`${symbol} is not a spot market on ${venue.venue.displayName}`, 'trade.market_not_found');
    return { account, market };
  }

  /** The venue's last traded price on `symbol`: the price a trigger here is judged on. Null where it publishes none. */
  private async lastPrice(symbol: string): Promise<Amount | null> {
    const venue = await this.deps.door.venue();
    if (!venue.trades) return null;
    return (await venue.trades(symbol, 1)).value[0]?.price ?? null;
  }

  /** The trigger's side of the last trade, or a refusal when there is no last trade to judge it on. */
  private async triggerSide(symbol: string, trigger: Amount): Promise<boolean> {
    const last = await this.lastPrice(symbol);
    if (last === null) {
      throw new TradeError(
        `the venue has no last trade on ${symbol} to judge a trigger price on yet, so nothing was placed`,
        'trade.algo_mark_missing',
      );
    }
    if (compare(last, trigger) === 0)
      bad(`the trigger price is the last trade (${formatAmount(last)}): it would start at once`, 'trade.algo_invalid_schedule');
    return compare(trigger, last) > 0;
  }

  async create(principal: Principal, req: VenueAlgoRequest, region = ''): Promise<VenueAlgoView> {
    const kind = typeof req.kind === 'string' ? req.kind.trim().toLowerCase() : 'twap';
    if (!VENUE_ALGO_KINDS.some((k) => k === kind)) {
      throw new TradeError(
        `A ${kind} algo order is not built on your venue account: our engine runs only a TWAP there`,
        'trade.algo_kind_not_built',
        { kind },
      );
    }
    const side = req.side === 'buy' || req.side === 'sell' ? req.side : bad('side must be buy or sell');
    const symbol = typeof req.symbol === 'string' && req.symbol.trim() !== '' ? req.symbol.trim() : bad('symbol is required');
    const clientKey =
      typeof req.clientAlgoId === 'string' && CLIENT_ID_RE.test(req.clientAlgoId)
        ? req.clientAlgoId
        : bad('clientAlgoId must be 1 to 64 letters, digits, - or _');
    const totalQty = positive(req.totalQty, 'totalQty');
    const durationMs = wholeMs(req.durationMs, 'durationMs');
    const sliceIntervalMs = wholeMs(req.sliceIntervalMs, 'sliceIntervalMs');
    const limitPrice = given(req.limitPrice) ? positive(req.limitPrice, 'limitPrice') : null;
    const triggerPrice = given(req.triggerPrice) ? positive(req.triggerPrice, 'triggerPrice') : null;

    const { account, market } = await this.spotMarket(typeof req.owner === 'string' ? req.owner : '', symbol);
    for (const [field, price] of [
      ['limitPrice', limitPrice],
      ['triggerPrice', triggerPrice],
    ] as const) {
      if (price !== null && market.tickSize !== ZERO && price % market.tickSize !== ZERO)
        bad(`${field} must be a multiple of the tick size (${formatAmount(market.tickSize)}) on ${symbol}`, 'trade.invalid_price');
    }
    const plan = planTwapSlices({ totalQty, durationMs, sliceIntervalMs, lotSize: market.lotSize === ZERO ? 1n : market.lotSize }).slices;
    if (plan.length === 0) bad(`no slice of this schedule is a whole lot (${formatAmount(market.lotSize)}) on ${symbol}`);

    // The slices it sends later are new orders: judged here as the door judges one, under the permission they need.
    assertTradingLevel(principal, 'place_order');
    const agent = await this.deps.agent.agent(principal, account.owner);
    if (!agent.approved) {
      throw new SpotConditionalError(
        'trade.spot_agent_unapproved',
        'a TWAP on your venue account runs on our engine, which needs your agent permission on the venue: approve it in your wallet first',
        409,
      );
    }
    const existing = await this.deps.store.byClientKey(principal.userId, account.owner, clientKey);
    if (existing) return this.replayOf(existing, { kind, symbol, side, totalQty, durationMs, sliceIntervalMs, limitPrice, triggerPrice });

    const triggerAbove = triggerPrice === null ? null : await this.triggerSide(symbol, triggerPrice);
    await this.assertFirstSliceFree({ account, market, side, qty: plan[0] ?? ZERO, price: limitPrice ?? triggerPrice });
    const now = this.deps.now();
    const stored = await this.deps.store.createOnce({
      id: randomUUID(),
      userId: principal.userId,
      venueId: account.venueId,
      owner: account.owner,
      clientKey,
      kind: 'twap',
      symbol,
      side,
      totalQty,
      durationMs,
      sliceIntervalMs,
      lotSize: market.lotSize,
      plan,
      nextSlice: 0,
      limitPrice,
      triggerPrice,
      triggerAbove,
      triggeredAt: null,
      agentAddress: agent.agentAddress,
      region,
      status: 'active',
      failure: null,
      createdAt: now,
      updatedAt: now,
    });
    if (stored.createdAt.getTime() !== now.getTime())
      return this.replayOf(stored, { kind, symbol, side, totalQty, durationMs, sliceIntervalMs, limitPrice, triggerPrice });
    return this.view(stored);
  }

  /** A create sent again under the same client algo id answers the order it made; other terms under it are a conflict. */
  private async replayOf(
    row: VenueAlgoOrder,
    terms: {
      kind: string;
      symbol: string;
      side: string;
      totalQty: Amount;
      durationMs: number;
      sliceIntervalMs: number;
      limitPrice: Amount | null;
      triggerPrice: Amount | null;
    },
  ): Promise<VenueAlgoView> {
    const same =
      row.kind === terms.kind &&
      row.symbol === terms.symbol &&
      row.side === terms.side &&
      row.durationMs === terms.durationMs &&
      row.sliceIntervalMs === terms.sliceIntervalMs &&
      row.limitPrice === terms.limitPrice;
    if (!same) {
      throw new TradeError(
        `clientAlgoId ${row.clientKey} already names another algo order on this account`,
        'trade.client_order_id_conflict',
        {
          algoId: row.id,
          kind: row.kind,
        },
      );
    }
    return this.view(row);
  }

  /** The venue account holds free what the first slice needs when it is sent; nothing is locked now. */
  private async assertFirstSliceFree(slice: {
    readonly account: UserVenueAccount;
    readonly market: UserVenueMarket;
    readonly side: 'buy' | 'sell';
    readonly qty: Amount;
    readonly price: Amount | null;
  }): Promise<void> {
    const { account, market, side, qty, price } = slice;
    const venue = await this.deps.door.venue();
    const balances = (await venue.balances(account)).value;
    const asset = side === 'sell' ? market.baseAsset : market.quoteAsset;
    const free = balances.find((b) => b.asset === asset)?.free ?? ZERO;
    // A market buy with no trigger has no price to cover yet: the venue judges each slice when it is sent.
    if (side === 'buy' && price === null) return;
    const need = side === 'sell' || price === null ? qty : mul(qty, price, 'ceil');
    if (compare(free, need) < 0) {
      throw new TradeError(
        `the first slice needs ${formatAmount(need)} ${asset} free on the venue when it is sent, and ${formatAmount(free)} is free; nothing was placed`,
        'trade.algo_insufficient_balance',
        { asset, required: formatAmount(need), available: formatAmount(free) },
      );
    }
  }

  /** The caller's own venue TWAP by id, or null when the id names none (it may be an order on our own book). */
  async find(principal: Principal, id: string): Promise<VenueAlgoOrder | null> {
    return this.deps.store.get(principal.userId, id);
  }

  async get(principal: Principal, id: string): Promise<VenueAlgoView> {
    return this.view(await this.require(principal, id));
  }

  private async require(principal: Principal, id: string): Promise<VenueAlgoOrder> {
    const row = await this.deps.store.get(principal.userId, id);
    if (!row) throw new TradeError(`algo ${id} not found`, 'trade.algo_not_found');
    return row;
  }

  /**
   * Amend: the quantity down, or the trigger while it still waits for it; nothing else. Slices already sent stay as they
   * were; the quantity left is planned again over the slices left, so the schedule's end does not move. The codes are the
   * own book's (algo/twap-engine.ts `amend`).
   */
  async amend(principal: Principal, id: string, change: { totalQty?: Amount; triggerPrice?: Amount }): Promise<VenueAlgoView> {
    const row = await this.require(principal, id);
    if (row.status !== 'active') throw new TradeError(`cannot amend algo in status ${row.status}`, 'trade.algo_bad_state');
    let next: { totalQty?: Amount; plan?: Amount[]; triggerPrice?: Amount; triggerAbove?: boolean } = {};
    if (change.triggerPrice !== undefined && change.triggerPrice !== row.triggerPrice) {
      if (row.triggerPrice === null || row.triggeredAt !== null) {
        throw new TradeError(
          row.triggerPrice === null
            ? 'this order has no trigger price to change'
            : 'the trigger price was already reached; the schedule is running',
          'trade.algo_bad_state',
        );
      }
      next = { triggerPrice: change.triggerPrice, triggerAbove: await this.triggerSide(row.symbol, change.triggerPrice) };
    }
    if (change.totalQty !== undefined && change.totalQty !== row.totalQty) {
      if (change.totalQty > row.totalQty) {
        throw new TradeError(
          `an algo order's quantity only goes down: ${formatAmount(change.totalQty)} is over ${formatAmount(row.totalQty)}`,
          'trade.amend_qty_up',
        );
      }
      const sent = row.plan.slice(0, row.nextSlice).reduce((sum, q) => sum + q, 0n);
      const left = row.plan.length - row.nextSlice;
      if (change.totalQty <= sent || left <= 0) {
        throw new TradeError(
          `${formatAmount(sent)} is already sent: the new quantity must be over it (cancel stops the order)`,
          'trade.algo_amend_below_placed',
        );
      }
      const rest = planTwapSlices({
        totalQty: change.totalQty - sent,
        durationMs: left * row.sliceIntervalMs,
        sliceIntervalMs: row.sliceIntervalMs,
        lotSize: row.lotSize === ZERO ? 1n : row.lotSize,
      }).slices;
      if (rest.length === 0) bad(`no slice of what is left is a whole lot (${formatAmount(row.lotSize)})`);
      next = { ...next, totalQty: change.totalQty, plan: [...row.plan.slice(0, row.nextSlice), ...rest] };
    }
    if (Object.keys(next).length === 0) return this.view(row);
    const updated = await this.deps.store.update(row, next, this.deps.now());
    if (!updated) throw new TradeError('that order moved on while it was being changed; nothing was changed', 'trade.algo_bad_state');
    return this.view(updated);
  }

  /** Cancel: no slice is sent after it. Every slice is immediate-or-cancel, so nothing rests on the venue for it. */
  async cancel(principal: Principal, id: string): Promise<VenueAlgoView> {
    const row = await this.require(principal, id);
    if (row.status === 'cancelled' || row.status === 'cancelling') return this.view(row);
    if (row.status !== 'active' && row.status !== 'sending')
      throw new TradeError(`cannot cancel algo in status ${row.status}`, 'trade.algo_bad_state');
    const nextStatus: VenueAlgoStatus = row.status === 'sending' ? 'cancelling' : 'cancelled';
    const updated = await this.deps.store.update(row, { status: nextStatus }, this.deps.now());
    if (updated) return this.view(updated);
    // A pass of the engine moved it at the same moment: read it again and cancel what is still live.
    return this.cancel(principal, id);
  }

  /** Number of active venue TWAPs for `(userId, owner)` sharing the spot-orders agent key. */
  async activeCountForOwner(userId: string, owner: string): Promise<number> {
    const o = owner.toLowerCase();
    return (await this.deps.store.listForUser(userId)).filter(
      (r) => r.owner.toLowerCase() === o && LIVE_VENUE_ALGO_STATUSES.includes(r.status),
    ).length;
  }

  /** Cancels every active venue TWAP for `(userId, owner)` when the shared spot-orders key is revoked. */
  async cancelForOwner(userId: string, owner: string, reason: string): Promise<void> {
    const o = owner.toLowerCase();
    for (const row of await this.deps.store.listForUser(userId)) {
      if (row.owner.toLowerCase() !== o || (row.status !== 'active' && row.status !== 'sending')) continue;
      await this.cancelRow(row, reason);
    }
  }

  /**
   * Account freeze (self, support or staff): cancels every active venue TWAP of `userId` so no slice is sent during or
   * after the freeze, and stops the shared spot-orders key for every owner that held a TWAP.
   */
  async applySelfFreeze(userId: string): Promise<void> {
    const rows = await this.deps.store.listForUser(userId);
    for (const row of rows) {
      if (row.status !== 'active' && row.status !== 'sending') continue;
      await this.cancelRow(row, 'account_frozen');
    }
    if (this.deps.agent.freezeOwners) {
      await this.deps.agent.freezeOwners(
        userId,
        rows.map((r) => ({ venueId: r.venueId, owner: r.owner })),
      );
    }
  }

  private async cancelRow(initial: VenueAlgoOrder, reason: string): Promise<void> {
    let row: VenueAlgoOrder | null = initial;
    for (let attempt = 0; attempt < 5 && row && (row.status === 'active' || row.status === 'sending'); attempt += 1) {
      const nextStatus: VenueAlgoStatus = row.status === 'sending' ? 'cancelling' : 'cancelled';
      const updated = await this.deps.store.update(row, { status: nextStatus, failure: reason }, this.deps.now());
      if (updated) return;
      row = await this.deps.store.get(initial.userId, initial.id);
    }
  }

  /**
   * One pass of our engine over every live TWAP: a trigger reached on the venue's last trade starts its schedule, and a
   * slice that is due is claimed (`active` -> `sending`) against the order's current status before it is signed and sent
   * once under its key. A slice left `sending` or `cancelling` by a stopped worker is finished under the same key.
   */
  async tick(): Promise<{ readonly sent: number }> {
    let sent = 0;
    const prices = new Map<string, Amount | null>();
    for (let row of await this.deps.store.live()) {
      try {
        if (row.status === 'sending' || row.status === 'cancelling') {
          if (await this.sendSlice(row)) sent += 1;
          continue;
        }
        const now = this.deps.now();
        if (row.triggerPrice !== null && row.triggeredAt === null) {
          if (!prices.has(row.symbol)) prices.set(row.symbol, await this.lastPrice(row.symbol));
          const last = prices.get(row.symbol) ?? null;
          if (last === null || !triggerReached(row.triggerPrice, row.triggerAbove ?? true, last)) continue;
          const started = await this.deps.store.update(row, { triggeredAt: now }, now);
          if (!started) continue;
          row = started;
        }
        const from = (row.triggeredAt ?? row.createdAt).getTime();
        const due = Math.floor((now.getTime() - from) / row.sliceIntervalMs);
        if (row.nextSlice > due || row.nextSlice >= row.plan.length) continue;
        const claimed = await this.deps.store.update(row, { status: 'sending' }, now);
        if (!claimed) continue;
        if (await this.sendSlice(claimed)) sent += 1;
      } catch (err) {
        process.stderr.write(
          `${JSON.stringify({ level: 'warn', msg: 'trade.venue_algo_engine.pass_failed', algo: row.id, message: err instanceof Error ? err.message : String(err) })}\n`,
        );
      }
    }
    return { sent };
  }

  /** The claimed slice, sent under its key; the schedule moves past it once the venue has answered it definitely. */
  private async sendSlice(claimed: VenueAlgoOrder): Promise<boolean> {
    const index = claimed.nextSlice;
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: claimed.symbol,
      side: claimed.side,
      type: claimed.limitPrice === null ? 'market' : 'limit',
      amount: claimed.plan[index] ?? ZERO,
      // A market slice's worst price is the owner's protection, read when it is first prepared (sendAsAgent).
      price: claimed.limitPrice ?? ZERO,
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: venueAlgoKey(claimed, index),
      builderFee: null,
    };
    const result = await this.deps.agent.sendAsAgent(claimed, intent);
    if (result.kind === 'pending') return false;
    const at = this.deps.now();
    if (claimed.status === 'cancelling') {
      await this.deps.store.update(claimed, { status: 'cancelled', nextSlice: index + 1 }, at);
      return true;
    }
    if (result.kind === 'refused') {
      const saved = await this.deps.store.update(claimed, { status: 'failed', nextSlice: index + 1, failure: result.detail }, at);
      if (!saved) await this.finishIfCancelling(claimed, index + 1, at);
      return true;
    }
    const last = index + 1 >= claimed.plan.length;
    const saved = await this.deps.store.update(
      claimed,
      last ? { status: 'completed', nextSlice: index + 1 } : { status: 'active', nextSlice: index + 1 },
      at,
    );
    if (!saved) await this.finishIfCancelling(claimed, index + 1, at);
    return true;
  }

  private async finishIfCancelling(seen: VenueAlgoOrder, nextSlice: number, at: Date): Promise<void> {
    const current = await this.deps.store.get(seen.userId, seen.id);
    if (current?.status === 'cancelling') await this.deps.store.update(current, { status: 'cancelled', nextSlice }, at);
  }

  /** One order as the algo order API answers it: its terms, each slice the venue holds a record of, and their fills. */
  private async view(row: VenueAlgoOrder): Promise<VenueAlgoView> {
    const children: VenueAlgoSliceView[] = [];
    let filled = ZERO;
    // A slice may have been sent just before a crash or a cancel, and not yet counted: the next one is read too.
    const upTo = Math.min(row.nextSlice + 1, row.plan.length);
    for (let i = 0; i < upTo; i += 1) {
      const key = venueAlgoKey(row, i);
      const sent = await this.deps.agent.orderOf(row, key);
      if (!sent || sent.state === 'not_sent') continue;
      if (sent.order) filled += sent.order.filled;
      children.push({
        sliceIndex: i,
        qty: formatAmount(row.plan[i] ?? ZERO),
        orderKey: key,
        venueClientOrderId: sent.venueClientOrderId,
        status: sent.state === 'refused' ? 'refused' : (sent.order?.status ?? 'unknown'),
        filled: sent.order ? formatAmount(sent.order.filled) : null,
      });
    }
    return {
      id: row.id,
      clientAlgoId: row.clientKey,
      kind: row.kind,
      symbol: row.symbol,
      side: row.side,
      owner: row.owner,
      restsOn: 'engine',
      label: SPOT_ENGINE_LABEL,
      agentPermission: { agentAddress: row.agentAddress },
      totalQty: formatAmount(row.totalQty),
      durationMs: row.durationMs,
      sliceIntervalMs: row.sliceIntervalMs,
      limitPrice: fmt(row.limitPrice),
      triggerPrice: fmt(row.triggerPrice),
      triggerSource: 'last',
      triggeredAt: row.triggeredAt?.toISOString() ?? null,
      awaitingTrigger: row.status === 'active' && row.triggerPrice !== null && row.triggeredAt === null,
      slicesPlanned: row.plan.length,
      nextSliceIndex: row.nextSlice,
      childrenEmitted: children.length,
      filledQty: formatAmount(filled),
      status: row.status,
      state: stateOf(row.status, filled, row.totalQty),
      failure: row.failure,
      createdAt: row.createdAt.toISOString(),
      children,
    };
  }
}
