import { randomUUID } from 'node:crypto';
import { compare, formatAmount, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { refuseKeys, type Principal } from '@intafaced/auth';
import type { SpreadRequest } from '@intafaced/contracts/trade-spread-procedures';
import { stopWorstPrice } from './close-slippage.js';
import { PRACTICE_VENUE_ID, VENUE_ORDER_FINAL, venueClientOrderId, type UserVenueFill } from '@intafaced/venue-contracts';
import { bringsItsStop, PIECE_MS, pieceKeys, spreadPlan, spreadProgress, spreadStopKey, takesSpreads, venueAlgoKey } from './spread.js';
import type { PlaceUserOrderIntent, PlaceUserOrdersIntent, UserVenueAccount, UserVenueMarket } from '@intafaced/venue-contracts';
import type { Switch } from './by-itself.js';
import { planTwapSlices } from '../algo/schedule.js';
import { botOrdersHalted, newBotPausedReason, type PlatformPauseDesk } from '../controls/platform-pauses.js';
import { inOrderLane } from './venue-lane.js';
import { TradeError, type TradeErrorCode } from '../spot/types.js';
import { engineActor } from './protections.js';
import { SPOT_ENGINE_LABEL, SpotConditionalError, type VenueSpotConditionals } from './spot-conditionals.js';
import { LIVE_VENUE_ALGO_STATUSES, type VenueAlgoOrder, type VenueAlgoStatus, type VenueAlgoStore } from './venue-algo-store.js';
import { assertTradingLevel, UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';

const DECIMAL_RE = /^\d+(\.\d+)?$/;
const CLIENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const VENUE_ALGO_KINDS = ['twap'] as const;
const VENUE_ALGO_SLICE_VIEW_CONCURRENCY = 8;
/** After a close that took nothing the next one waits so long, and after so long without any the exchange or our own rules won't have it. */
const CLOSE_AGAIN_MS = 15_000;
const CLOSE_FOR_MS = 10 * 60_000;

async function mapBounded<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];
  const results: R[] = Array.from({ length: items.length });
  const entries = items.entries();
  let failed = false;
  const worker = async () => {
    for (const [index, item] of entries) {
      if (failed) return;
      try {
        results[index] = await fn(item);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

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

export type VenueAlgoState = 'live' | 'effective' | 'partially_effective' | 'canceled' | 'order_failed';

export interface VenueAlgoSliceView {
  readonly sliceIndex: number;
  readonly qty: string;
  readonly orderKey: string;
  readonly venueClientOrderId: string | null;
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
  readonly pausedByPlatform: boolean;
  readonly slicesPlanned: number;
  readonly nextSliceIndex: number;
  readonly childrenEmitted: number;
  readonly filledQty: string;
  readonly status: VenueAlgoStatus;
  readonly state: VenueAlgoState;
  readonly failure: string | null;
  readonly createdAt: string;
  readonly children: readonly VenueAlgoSliceView[];
}

export interface VenueAlgoDeps {
  readonly closeSlippageBps?: number | null;
  readonly door: UserVenueDoor;
  readonly store: VenueAlgoStore;
  readonly agent: Pick<VenueSpotConditionals, 'agent' | 'sendAsAgent' | 'orderOf'> & {
    readonly freezeOwners?: VenueSpotConditionals['freezeOwners'];
  };
  readonly pauses: Pick<PlatformPauseDesk, 'snapshot' | 'symbolPausedMs'>;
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

const switchOf = ({ id }: Pick<VenueAlgoOrder, 'id'>): Switch => ({ sender: 'order_in_parts', id });

export { venueAlgoKey };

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
  /** Pieces that are over and filled nothing. That never changes, so each is asked about once. */
  private readonly foundNobody = new Set<string>();

  constructor(private readonly deps: VenueAlgoDeps) {}

  private async spreadVenue() {
    const venue = await this.deps.door.venue();
    if (!takesSpreads(venue.venue) || (venue.venue.practice === true) !== (venue.venue.id === PRACTICE_VENUE_ID))
      throw new TradeError('Spread orders are unavailable here.', 'trade.algo_bad_state');
    return venue;
  }

  async startSpread(principal: Principal, req: SpreadRequest, region: string) {
    const venue = await this.spreadVenue();
    const account = await this.deps.door.account(req.owner);
    const { symbol, side, minutes, vary, slipBps, clientAlgoId: clientKey } = req;
    const totalQty = positive(req.totalQty, 'totalQty');
    const trigger = req.stop === undefined ? undefined : positive(req.stop, 'stop');
    const durationMs = minutes * 60_000;
    const same = (row: VenueAlgoOrder) => {
      if (
        row.venueId !== venue.venue.id ||
        row.spreadBps !== slipBps ||
        row.stop?.trigger !== trigger ||
        row.varySize !== vary ||
        row.totalQty !== totalQty ||
        row.side !== side ||
        row.symbol !== symbol ||
        row.durationMs !== durationMs
      )
        throw new TradeError('That instruction already names a different order.', 'trade.client_order_id_conflict');
      return row.id;
    };
    const before = await this.deps.store.byClientKey(principal.userId, account.owner, clientKey);
    if (before) return same(before);
    assertTradingLevel(principal, 'place_order');
    const market = (await venue.markets(null)).value.find((m) => m.symbol === symbol && m.kind === 'perpetual');
    if (!market) throw new TradeError('Choose a perpetual market.', 'trade.market_not_found');
    const plan = spreadPlan(market, totalQty, req);
    if (trigger !== undefined) {
      if (!market.mark.known || (side === 'buy' ? trigger >= market.mark.value : trigger <= market.mark.value))
        throw new TradeError('The spread stop would already fire.', 'trade.algo_bad_state');
      const [positions, orders] = await Promise.all([venue.positions(account), venue.openOrders(account)]);
      if (positions.value.some((p) => p.symbol === symbol && p.size !== ZERO) || orders.value.some((o) => o.symbol === symbol))
        throw new TradeError('A protected spread needs a market with no open position or orders.', 'trade.algo_bad_state');
    }
    const stop =
      trigger === undefined
        ? undefined
        : {
            trigger,
            worst: stopWorstPrice(side === 'buy' ? 'sell' : 'buy', {
              from: trigger,
              tick: market.tickSize,
              closeSlippageBps: this.deps.closeSlippageBps,
            }),
          };
    const paused = newBotPausedReason(await this.deps.pauses.snapshot(), 'twap', symbol);
    if (paused) throw new TradeError(paused, 'trade.bots_paused_by_platform');
    const agent = await this.deps.agent.agent(principal, account.owner);
    if (!agent.approved) throw new TradeError('Allow INTAFACED to place each piece first.', 'trade.algo_bad_state');
    const now = this.deps.now();
    return same(
      await this.deps.store.createOnce({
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
        sliceIntervalMs: PIECE_MS,
        lotSize: market.lotSize,
        plan,
        nextSlice: 0,
        limitPrice: null,
        triggerPrice: null,
        triggerAbove: null,
        triggeredAt: null,
        spreadBps: slipBps,
        ...(stop ? { stop } : {}),
        varySize: vary,
        agentAddress: agent.agentAddress,
        region,
        status: 'active',
        failure: null,
        createdAt: now,
        updatedAt: now,
      }),
    );
  }

  async settleSpread(principal: Principal, owner: string, clientKey: string) {
    await this.spreadVenue();
    return this.deps.store.settleSpread(principal.userId, owner, clientKey);
  }

  async spreads(principal: Principal, owner: string) {
    const venue = await this.spreadVenue();
    const rows = (await this.deps.store.listForUser(principal.userId)).filter(
      (r) => r.spreadBps !== undefined && r.owner === owner && r.venueId === venue.venue.id,
    );
    const first = rows[0];
    if (!first) return { orders: [], asOf: this.deps.now().toISOString() };
    const account = await this.deps.door.account(owner);
    // Practice reads them from its own book. Elsewhere a page that polls would spend what an order needs: our own pieces renew that read by themselves.
    const read = await venue.fills(account, first.createdAt, false, { fresh: venue.venue.practice === true });
    const fills = new Map<string, UserVenueFill[]>();
    for (const fill of read.value) {
      const id = fill.venueClientOrderId;
      if (!id) continue;
      const group = fills.get(id) ?? [];
      group.push(fill);
      fills.set(id, group);
    }
    const pauses = await this.deps.pauses.snapshot();
    return {
      orders: rows.reverse().map((row) => spreadProgress(row, fills, botOrdersHalted(pauses, row.symbol))),
      asOf: read.asOf.toISOString(),
    };
  }

  async changeSpread(principal: Principal, { owner, id, action }: { owner: string; id: string; action: 'pause' | 'resume' | 'stop' }) {
    const row = await this.require(principal, id);
    if (row.owner !== owner || row.spreadBps === undefined) throw new TradeError('No such spread order.', 'trade.algo_not_found');
    if (action === 'stop') {
      await this.cancelSchedule(principal, id);
      return;
    }
    if (row.status !== 'active') throw new TradeError('A piece may already be on its way. Check the order again.', 'trade.algo_bad_state');
    const paused = action === 'pause';
    if (Boolean(row.paused) === paused) return;
    if (!(await this.deps.store.update(row, { paused }, this.deps.now())))
      throw new TradeError('The order changed. Check it again.', 'trade.algo_bad_state');
  }

  private async spotMarket(owner: string, symbol: string): Promise<{ account: UserVenueAccount; market: UserVenueMarket }> {
    const account = await this.deps.door.account(owner);
    const venue = await this.deps.door.venue();
    const market = (await venue.markets(null)).value.find((m) => m.symbol === symbol);
    if (!market || market.kind !== 'spot')
      return bad(`${symbol} is not a spot market on ${venue.venue.displayName}`, 'trade.market_not_found');
    return { account, market };
  }

  private async lastPrice(symbol: string): Promise<Amount | null> {
    const venue = await this.deps.door.venue();
    if (!venue.trades) return null;
    return (await venue.trades(symbol, 1)).value[0]?.price ?? null;
  }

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
    refuseKeys(principal);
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

    const pausedWhy = newBotPausedReason(await this.deps.pauses.snapshot(), kind, symbol);
    if (pausedWhy) throw new TradeError(pausedWhy, 'trade.bots_paused_by_platform');

    const triggerAbove = triggerPrice === null ? null : await this.triggerSide(symbol, triggerPrice);
    await this.assertFirstSliceFree({ account, market, side, qty: plan[0] ?? ZERO, price: limitPrice ?? triggerPrice });
    const now = this.deps.now();
    const id = randomUUID();
    const stored = await this.deps.store.createOnce({
      id,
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
    if (stored.id !== id)
      return this.replayOf(stored, { kind, symbol, side, totalQty, durationMs, sliceIntervalMs, limitPrice, triggerPrice });
    return this.view(stored);
  }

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
    // The owner may have asked for less, or for another start, since it was placed: then only what no change explains is another order.
    const untouched = row.updatedAt.getTime() === row.createdAt.getTime();
    const sameSizeAndStart = untouched
      ? row.totalQty === terms.totalQty && row.triggerPrice === terms.triggerPrice
      : row.totalQty <= terms.totalQty && (row.triggerPrice === null) === (terms.triggerPrice === null);
    const same =
      sameSizeAndStart &&
      row.spreadBps === undefined &&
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

  async amend(principal: Principal, id: string, change: { totalQty?: Amount; triggerPrice?: Amount }): Promise<VenueAlgoView> {
    refuseKeys(principal);
    const row = await this.require(principal, id);
    if (row.spreadBps !== undefined) throw new TradeError('Stop this spread before ordering a different size.', 'trade.algo_bad_state');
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

  /** What of theirs may still send a part. Called off while one was leaving, that part is on its way until it is answered. */
  async acting(userId: string): Promise<readonly { readonly id: string; readonly isOnItsWay: boolean }[]> {
    return (await this.deps.store.listForUser(userId))
      .filter(({ status }) => LIVE_VENUE_ALGO_STATUSES.includes(status))
      .map(({ id, status }) => ({ id, isOnItsWay: status === 'cancelling' }));
  }

  async cancel(principal: Principal, id: string): Promise<VenueAlgoView> {
    return this.view(await this.cancelSchedule(principal, id));
  }

  private async cancelSchedule(principal: Principal, id: string): Promise<VenueAlgoOrder> {
    const row = await this.require(principal, id);
    if (row.status === 'cancelled' || row.status === 'cancelling') {
      // An earlier press may have ended before this was written.
      await this.turnedOff(row);
      return row;
    }
    if (row.status !== 'active' && row.status !== 'sending')
      throw new TradeError(`cannot cancel algo in status ${row.status}`, 'trade.algo_bad_state');
    const nextStatus: VenueAlgoStatus = row.status === 'sending' ? 'cancelling' : 'cancelled';
    const updated = await this.deps.store.update(row, { status: nextStatus }, this.deps.now());
    if (!updated) return this.cancelSchedule(principal, id);
    await this.turnedOff(updated);
    return updated;
  }

  async activeCountForOwner(userId: string, owner: string): Promise<number> {
    const o = owner.toLowerCase();
    return (await this.deps.store.listForUser(userId)).filter(
      (r) => r.owner.toLowerCase() === o && LIVE_VENUE_ALGO_STATUSES.includes(r.status),
    ).length;
  }

  /** A replay of a signed exit cannot take back a later spread, or touch another wallet. */
  async stopSpreads({
    userId,
    account,
    symbol,
    at,
    whole,
  }: {
    userId: string;
    account: UserVenueAccount;
    symbol: string;
    at: Date;
    /** Asked only where such an order runs: whether this exit closes all of the trade. */
    whole?: () => Promise<boolean>;
  }): Promise<void> {
    // A strategy can exit the same market in its own account without ending a personal order.
    if (account.subAccount !== null) return;
    let all: boolean | null = null;
    for (const row of await this.deps.store.listForUser(userId)) {
      if (
        row.spreadBps === undefined ||
        row.venueId !== account.venueId ||
        row.owner.toLowerCase() !== account.owner.toLowerCase() ||
        row.symbol !== symbol ||
        row.createdAt > at ||
        !LIVE_VENUE_ALGO_STATUSES.includes(row.status)
      )
        continue;
      all ??= whole ? await whole() : true;
      if (!all) return;
      await this.cancelRow(row, 'position_closed');
    }
  }

  async cancelForOwner(userId: string, owner: string, reason: string): Promise<void> {
    const o = owner.toLowerCase();
    for (const row of await this.deps.store.listForUser(userId)) {
      if (row.owner.toLowerCase() !== o || (row.status !== 'active' && row.status !== 'sending')) continue;
      await this.cancelRow(row, reason);
    }
  }

  /** Nothing more is sent from here on. The key they share with the stops of open trades ends once those are handed over. */
  async applySelfFreeze(userId: string, stopsAreOver: Promise<unknown> = Promise.resolve()): Promise<void> {
    const rows = await this.deps.store.listForUser(userId);
    for (const row of rows) {
      if (row.status !== 'active' && row.status !== 'sending') continue;
      await this.cancelRow(row, 'account_frozen');
    }
    if (this.deps.agent.freezeOwners) {
      await stopsAreOver;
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
      if (updated) return this.turnedOff(updated);
      row = await this.deps.store.get(initial.userId, initial.id);
    }
    if (row?.status === 'cancelling') await this.turnedOff(row);
    if (row && (row.status === 'active' || row.status === 'sending'))
      throw new TradeError('The spread may still be running.', 'trade.algo_bad_state');
  }

  private async turnedOff(row: VenueAlgoOrder): Promise<void> {
    await this.deps.door.byItself.off(row.userId, switchOf(row));
  }

  private async halted(row: VenueAlgoOrder): Promise<boolean> {
    return botOrdersHalted(await this.deps.pauses.snapshot(), row.symbol);
  }

  // A slice that was signed may have reached the venue, so it is settled under its own key whatever has happened since.
  private async claimedSliceMayGoOn(row: VenueAlgoOrder): Promise<boolean> {
    const key = venueAlgoKey(row, row.nextSlice);
    if (row.status === 'cancelling') {
      await this.turnedOff(row);
      const unsent = await this.deps.door.withdrawUnsent(engineActor(row.userId, 'none'), key);
      if (unsent === 'signed') return true;
      if (unsent !== 'busy') await this.deps.store.update(row, { status: 'cancelled' }, this.deps.now());
      return false;
    }
    if (!(await this.halted(row))) return true;
    const sent = await this.deps.agent.orderOf(row, key);
    return sent !== null && sent.state !== 'not_sent';
  }

  /**
   * Nothing of this piece left. It is due again after the usual gap, under the same key, and everything is asked again first: in the meantime the stop
   * may have got them out, or they closed the trade themselves, and a piece that still goes would buy back in.
   */
  private async backInLine(row: VenueAlgoOrder): Promise<void> {
    await this.deps.store.update(row, { status: 'active' }, this.deps.now());
  }

  // The time a market stood paused doesn't count: the schedule goes on where it stopped, never with the missed slices at once.
  private async sliceDue(row: VenueAlgoOrder, now: Date): Promise<boolean> {
    if (row.paused || row.nextSlice >= row.plan.length) return false;
    // A restart or a pause never bunches overdue pieces together.
    const apart = (ms: number) => row.nextSlice === 0 || now.getTime() - row.updatedAt.getTime() >= ms;
    if (row.spreadBps !== undefined) return apart(PIECE_MS);
    const from = row.triggeredAt ?? row.createdAt;
    const due = (ms: number) => Math.floor(ms / row.sliceIntervalMs);
    const passed = now.getTime() - from.getTime();
    if (row.nextSlice > due(passed)) return false;
    const reached = due(passed - (await this.deps.pauses.symbolPausedMs(row.symbol, from, now)));
    // With a later one due as well, this one was missed.
    return row.nextSlice === reached || (row.nextSlice < reached && apart(row.sliceIntervalMs));
  }

  async tick(): Promise<{ readonly sent: number }> {
    let sent = 0;
    const prices = new Map<string, Amount | null>();
    for (let row of await this.deps.store.live()) {
      try {
        if (row.status === 'sending' || row.status === 'cancelling') {
          // Claimed before a restart and never signed: what was asked before the claim may be long over.
          if (row.status === 'sending' && row.nextSlice > 0 && bringsItsStop(row)) {
            const sent = await this.deps.agent.orderOf(row, venueAlgoKey(row, row.nextSlice));
            if (sent === null || sent.state === 'not_sent') {
              await this.backInLine(row);
              continue;
            }
          }
          if ((await this.claimedSliceMayGoOn(row)) && (await this.sendSlice(row))) sent += 1;
          continue;
        }
        const now = this.deps.now();
        // Stop monitoring continues while paused. The venue rechecks in the same transaction as every fill.
        if (row.stop && row.nextSlice > 0 && !bringsItsStop(row)) {
          const venue = await this.spreadVenue();
          const account = await this.deps.door.account(row.owner);
          const stop = (await venue.orderByClientId(account, venueClientOrderId(row.venueId, spreadStopKey(row)))).value;
          if (!stop || stop.status !== 'open' || stop.trigger?.state !== 'waiting' || stop.trigger.price !== row.stop.trigger) {
            await this.deps.store.update(row, { status: 'cancelled', failure: 'stop-ended' }, now);
            continue;
          }
        }
        if (row.triggerPrice !== null && row.triggeredAt === null) {
          if (!prices.has(row.symbol)) prices.set(row.symbol, await this.lastPrice(row.symbol));
          const last = prices.get(row.symbol) ?? null;
          if (last === null || !triggerReached(row.triggerPrice, row.triggerAbove ?? true, last)) continue;
          if (await this.halted(row)) continue;
          const started = await this.deps.store.update(row, { triggeredAt: now }, now);
          if (!started) continue;
          row = started;
        }
        if (!(await this.sliceDue(row, now)) || (await this.halted(row))) continue;
        if (bringsItsStop(row)) {
          const at = row;
          const stop = await inOrderLane(() => this.lastStop(at));
          if (stop === 'ended') await this.deps.store.update(row, { status: 'cancelled', failure: 'stop-ended' }, now);
          if (stop !== 'stands') continue;
        }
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

  /**
   * The stop of the newest piece that filled still waits, at the price that was confirmed. Nothing filled yet: nothing ended.
   * A stop that the exchange took and then refused protects nothing: that piece is closed again first.
   */
  private async lastStop(row: VenueAlgoOrder): Promise<'stands' | 'ended' | 'closing'> {
    const venue = await this.spreadVenue();
    const account = await this.deps.door.account(row.owner);
    for (let slice = row.nextSlice - 1; slice >= 0; slice -= 1) {
      const keys = pieceKeys(row, slice);
      const id = venueClientOrderId(row.venueId, keys.entry);
      if (this.foundNobody.has(id)) continue;
      const stop = (await venue.orderByClientId(account, venueClientOrderId(row.venueId, keys.stop))).value;
      if (stop?.status === 'open' && stop.trigger?.state === 'waiting')
        return stop.trigger.price === row.stop?.trigger ? 'stands' : 'ended';
      if ((await venue.orderByClientId(account, id)).value?.filled !== ZERO) {
        if (stop?.status === 'rejected' && !(await this.closeBare(row, slice))) return 'closing';
        return 'ended';
      }
      this.foundNobody.add(id);
    }
    return 'stands';
  }

  /**
   * External: Hyperliquid stands the stop as soon as some of the piece filled, and refuses one the price has already passed.
   * What filled without one is closed again, and no other piece follows. Until the exchange says how much that is, the piece isn't settled.
   * A close that took only a part, or nothing, is followed by one for the rest, each under its own key and only once the last one is settled.
   */
  private async closeBare(row: VenueAlgoOrder, index: number): Promise<boolean> {
    const venue = await this.spreadVenue();
    const account = await this.deps.door.account(row.owner);
    const actor = engineActor(row.userId, 'none');
    const keys = pieceKeys(row, index);
    const entry = (await venue.orderByClientId(account, venueClientOrderId(row.venueId, keys.entry))).value;
    if (!entry || !VENUE_ORDER_FINAL[entry.status]) return false;
    const held = async () => {
      const it = (await venue.positions(account)).value.find((one) => one.symbol === row.symbol && one.size !== ZERO);
      return it !== undefined && (it.side === 'long') === (row.side === 'buy') ? it.size : ZERO;
    };
    const now = this.deps.now().getTime();
    let left = entry.filled;
    /** Since when nothing was closed any more. */
    let since = row.updatedAt.getTime();
    for (let n = 1; left > ZERO; n += 1) {
      const key = keys.closed(n);
      const stored = await this.deps.door.stored(actor, key);
      const before = stored && (await this.deps.agent.orderOf(row, key));
      if (stored && before) {
        const sentAt = stored.createdAt.getTime();
        if (n === 1) since = sentAt;
        const wait = now - sentAt < CLOSE_AGAIN_MS;
        let over = before.state === 'refused';
        let took = ZERO;
        if (before.state === 'accepted') {
          if (!before.order || !VENUE_ORDER_FINAL[before.order.status]) return false;
          over = true;
          took = before.order.filled;
        } else if (before.state === 'not_sent' && !wait) {
          const unsent = await this.deps.door.withdrawUnsent(actor, key);
          over = unsent === 'withdrawn' || unsent === 'refused';
        }
        if (over) {
          left = sub(left, took);
          if (took !== ZERO) since = sentAt;
          else if (sentAt - since >= CLOSE_FOR_MS) return true;
          else if (wait) return false;
          continue;
        }
      } else if (n > 1) {
        // Somebody may have closed it, or some of it, themselves in the meantime.
        const size = await held();
        if (size === ZERO) return true;
        if (size < left) left = size;
      }
      const closed = await this.deps.agent.sendAsAgent(row, {
        kind: 'place_order',
        symbol: row.symbol,
        side: row.side === 'buy' ? 'sell' : 'buy',
        type: 'market',
        amount: left,
        price: ZERO,
        timeInForce: 'IOC',
        reduceOnly: true,
        clientOrderKey: key,
        builderFee: null,
      });
      if (closed.kind === 'done') return closed.order !== null && compare(closed.order.filled, left) >= 0;
      // The exchange's own no is written down and judged at the next look. What was refused before that left nothing to judge.
      if (closed.kind !== 'refused' || (await this.deps.door.stored(actor, key))) return false;
      return now - since >= CLOSE_FOR_MS || (await held()) === ZERO;
    }
    return true;
  }

  private withItsStop(
    row: VenueAlgoOrder,
    index: number,
    entry: PlaceUserOrderIntent,
    { trigger, worst }: NonNullable<VenueAlgoOrder['stop']>,
  ): PlaceUserOrdersIntent {
    const keys = pieceKeys(row, index);
    return {
      kind: 'place_orders',
      actionKey: venueAlgoKey(row, index),
      orders: [
        { ...entry, clientOrderKey: keys.entry },
        {
          kind: 'place_order',
          symbol: row.symbol,
          side: row.side === 'buy' ? 'sell' : 'buy',
          type: 'market',
          amount: entry.amount,
          price: worst,
          timeInForce: 'IOC',
          reduceOnly: true,
          clientOrderKey: keys.stop,
          parentClientOrderKey: keys.entry,
          trigger: { price: trigger, source: 'mark', role: 'stop_loss' },
          builderFee: null,
        },
      ],
    };
  }

  /** It is an order of theirs like any other: it takes the room kept for orders, not what our own work leaves over. */
  private sendSlice(claimed: VenueAlgoOrder): Promise<boolean> {
    return inOrderLane(() => this.sendsSlice(claimed));
  }

  private async sendsSlice(claimed: VenueAlgoOrder): Promise<boolean> {
    const index = claimed.nextSlice;
    const practice = claimed.venueId === PRACTICE_VENUE_ID;
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: claimed.symbol,
      side: claimed.side,
      type: claimed.limitPrice === null ? 'market' : 'limit',
      amount: claimed.plan[index] ?? ZERO,
      price: claimed.limitPrice ?? ZERO,
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: venueAlgoKey(claimed, index),
      ...(claimed.spreadBps === undefined || !practice ? {} : { practiceSpreadSinceMs: claimed.createdAt.getTime() }),
      ...(claimed.stop && practice
        ? {
            practiceSpreadStop: {
              trigger: claimed.stop.trigger,
              price: claimed.stop.worst,
              key: spreadStopKey(claimed),
              first: index === 0,
              total: claimed.totalQty,
            },
          }
        : {}),
      builderFee: null,
    };
    const isOn = async () => (await this.deps.store.get(claimed.userId, claimed.id))?.status === 'sending';
    const decide = () => this.deps.door.byItself.decide(claimed.userId, switchOf(claimed), isOn);
    if (claimed.spreadBps !== undefined && (await this.spreadVenue()).venue.id !== claimed.venueId) return false;
    const result = await this.deps.agent
      .sendAsAgent(claimed, claimed.stop && !practice ? this.withItsStop(claimed, index, intent, claimed.stop) : intent, {
        decide,
        ...(claimed.spreadBps === undefined ? {} : { tighterBps: claimed.spreadBps }),
      })
      .catch((err: unknown) => {
        if (
          claimed.spreadBps !== undefined &&
          err instanceof UserVenueDoorError &&
          ['trade.daily_loss_limit_reached', 'trade.cool_down_active', 'trade.trade_limit_reached'].includes(err.code)
        )
          return { kind: 'refused' as const, detail: err.code };
        throw err;
      });
    if (result.kind === 'pending') return false;
    const bare = result.kind === 'done' ? result.bare : undefined;
    if (bare !== undefined && !(await this.closeBare(claimed, index))) return false;
    const at = this.deps.now();
    if (claimed.status === 'cancelling') {
      await this.deps.store.update(claimed, { status: 'cancelled', nextSlice: index + 1 }, at);
      return true;
    }
    if (result.kind === 'not_sent') {
      await this.backInLine(claimed);
      return false;
    }
    if (result.kind === 'refused') {
      const saved = await this.deps.store.update(claimed, { status: 'failed', nextSlice: index + 1, failure: result.detail }, at);
      if (!saved) await this.finishIfCancelling(claimed, index + 1, at);
      return true;
    }
    if (bare !== undefined) {
      const saved = await this.deps.store.update(claimed, { status: 'failed', nextSlice: index + 1, failure: bare }, at);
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

  private async view(row: VenueAlgoOrder): Promise<VenueAlgoView> {
    const upTo = Math.min(row.nextSlice + 1, row.plan.length);
    const sliceIndices = Array.from({ length: upTo }, (_, i) => i);
    const [reads, pausedByPlatform] = await Promise.all([
      mapBounded(sliceIndices, VENUE_ALGO_SLICE_VIEW_CONCURRENCY, async (i) => {
        const key = venueAlgoKey(row, i);
        return { i, key, sent: await this.deps.agent.orderOf(row, key) };
      }),
      row.status === 'active' || row.status === 'sending' ? this.halted(row) : Promise.resolve(false),
    ]);
    const children: VenueAlgoSliceView[] = [];
    let filled = ZERO;
    for (const { i, key, sent } of reads) {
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
      pausedByPlatform,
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
