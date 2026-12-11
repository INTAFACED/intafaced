import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { TradeError, type OrderSide } from '../spot/types.js';
import { acceptableForAlgo, algoMarkMissing, withinPriceBand, type AlgoMarkPolicy, DEFAULT_ALGO_MARK_POLICY } from './mark-gate.js';
import { planTwapSlices } from './schedule.js';
import { planPovSliceQty, planVwapSlices, sliceCount } from './volume-plan.js';
import type {
  AlgoChildRef,
  AlgoMiss,
  AlgoMissCode,
  AlgoQuotedMark,
  AlgoScheduleStretchReason,
  CreateTwapInput,
  TwapParent,
} from './types.js';
import { awaitingTrigger, POV_BASES, type PovBasis } from './types.js';

export const CANCEL_INCOMPLETE_HALT = 'cancel_incomplete';

export const TRIGGER_EXPIRED_HALT = 'trigger_expired';

export const CHASE_MAX_DISTANCE_HALT = 'chase_max_distance';

export const CHASE_EXPIRED_HALT = 'chase_expired';

export const CHASE_CHILD_UNACCOUNTED_HALT = 'chase_child_unaccounted';

export interface ChaseChildState {
  readonly filledQty: Amount;
  readonly openOrderIds: ReadonlySet<string>;
  readonly unaccountedOrderIds: ReadonlySet<string>;
}

function beyondChaseDistance(side: OrderSide, start: Amount, price: Amount, maxBps: number): boolean {
  const moved = side === 'buy' ? price - start : start - price;
  return moved * 10_000n > start * BigInt(maxBps);
}

export function chaseFurthestPrice(side: OrderSide, start: Amount, maxBps: number): Amount {
  const span = (start * BigInt(maxBps)) / 10_000n;
  return side === 'buy' ? start + span : start - span;
}

export interface PlaceChildRequest {
  readonly parentId: string;
  readonly sliceIndex: number;
  readonly clientOrderId: string;
  readonly marketId: string;
  readonly symbol: string;
  readonly side: OrderSide;
  readonly qty: Amount;
  readonly limitPrice: Amount | null;
  readonly subAccountId: string | null;
}

export interface PlaceChildResult {
  readonly orderId: string;
}

export interface TwapEnginePorts {
  placeChild(req: PlaceChildRequest): Promise<PlaceChildResult>;
  platformHalted?(parent: TwapParent): Promise<boolean>;
  cancelChild(orderId: string): Promise<void>;
  bestOpposingPrice(marketId: string, side: OrderSide): Promise<Amount | null>;
  markFor(marketId: string): Promise<AlgoQuotedMark | null>;
  recordArrivalMark?(parentId: string, mark: AlgoQuotedMark): Promise<unknown>;
  intervalTakerVolume?(marketId: string, from: Date, to: Date): Promise<Amount>;
  oppositeBookQty?(marketId: string, side: OrderSide, limitPrice: Amount | null): Promise<Amount>;
  chaseChildState?(orderIds: readonly string[]): Promise<ChaseChildState>;
  chaseChildByClientOrderId?(
    parent: TwapParent,
    clientOrderId: string,
  ): Promise<{ orderId: string; qty: Amount; price: Amount | null; placedAt: Date } | null>;
  now(): Date;
  randomId(): string;
}

export interface TwapEngineOptions {
  markPolicy?: AlgoMarkPolicy;
  maxDurationMs?: number;
  minSliceIntervalMs?: number;
  onChange?: (parent: TwapParent, plan: readonly Amount[]) => void | Promise<void>;
}

export type SliceTickResult =
  | { readonly kind: 'placed'; readonly child: AlgoChildRef }
  | { readonly kind: 'miss'; readonly miss: AlgoMiss }
  | { readonly kind: 'halted'; readonly reason: string; readonly code: AlgoMissCode }
  | {
      readonly kind: 'idle';
      readonly reason:
        | 'paused'
        | 'cancelled'
        | 'completed'
        | 'halted'
        | 'ahead_of_schedule'
        | 'awaiting_trigger'
        | 'no_book_move'
        | 'superseded'
        | 'adopted'
        | 'child_open'
        | 'awaiting_fills'
        | 'paused_by_platform';
    }
  | { readonly kind: 'completed' };

export type AlgoTickReport = { readonly id: string; readonly result: SliceTickResult | { readonly kind: 'failed' } };

function projectTwapEndsAt(fromMs: number, remainingSlices: number, sliceIntervalMs: number): Date {
  return new Date(fromMs + remainingSlices * sliceIntervalMs);
}

export function triggerReached(parent: Pick<TwapParent, 'triggerPrice' | 'triggerAbove'>, mark: Amount): boolean {
  if (parent.triggerPrice == null) return true;
  return parent.triggerAbove ? mark >= parent.triggerPrice : mark <= parent.triggerPrice;
}

export class TwapEngine {
  private readonly parents = new Map<string, TwapParent>();
  private readonly plans = new Map<string, readonly Amount[]>();
  private readonly markPolicy: AlgoMarkPolicy;
  private readonly maxDurationMs: number;
  private readonly minSliceIntervalMs: number;
  private readonly onChange: ((parent: TwapParent, plan: readonly Amount[]) => void | Promise<void>) | null;
  private readonly saves = new Map<string, Promise<void>>();

  constructor(
    private readonly ports: TwapEnginePorts,
    options: TwapEngineOptions = {},
  ) {
    this.markPolicy = options.markPolicy ?? DEFAULT_ALGO_MARK_POLICY;
    this.maxDurationMs = options.maxDurationMs ?? 86_400_000;
    this.minSliceIntervalMs = options.minSliceIntervalMs ?? 1_000;
    this.onChange = options.onChange ?? null;
  }

  get(parentId: string): TwapParent | undefined {
    return this.parents.get(parentId);
  }

  hydrate(parent: TwapParent, plan: readonly Amount[]): void {
    this.parents.set(parent.id, parent);
    this.plans.set(parent.id, plan);
  }

  planOf(parentId: string): readonly Amount[] | undefined {
    return this.plans.get(parentId);
  }

  listForUser(userId: string): TwapParent[] {
    return [...this.parents.values()].filter((p) => p.userId === userId);
  }

  create(userId: string, input: CreateTwapInput, lotSize: Amount): TwapParent {
    const { parent, plan } = this.prepare(userId, input, lotSize);
    this.hydrate(parent, plan);
    this.emitChange(parent);
    return parent;
  }

  previewTwapPlan(
    input: { totalQty: Amount; durationMs: number; sliceIntervalMs: number; randomSeed?: number | null },
    lotSize: Amount,
  ): readonly Amount[] {
    this.assertScheduleBounds(input.durationMs, input.sliceIntervalMs);
    return planTwapSlices({ ...input, lotSize, randomSeed: input.randomSeed ?? null }).slices;
  }

  private assertScheduleBounds(durationMs: number, sliceIntervalMs: number): void {
    if (durationMs > this.maxDurationMs) {
      throw new TradeError(`algo duration exceeds max ${this.maxDurationMs}ms`, 'trade.algo_invalid_schedule');
    }
    if (sliceIntervalMs < this.minSliceIntervalMs) {
      throw new TradeError(`algo sliceIntervalMs below min ${this.minSliceIntervalMs}ms`, 'trade.algo_invalid_schedule');
    }
  }

  prepare(userId: string, input: CreateTwapInput, lotSize: Amount): { parent: TwapParent; plan: readonly Amount[] } {
    this.assertScheduleBounds(input.durationMs, input.sliceIntervalMs);

    const clientAlgoId = typeof input.clientAlgoId === 'string' ? input.clientAlgoId.trim() : '';
    if (!clientAlgoId) {
      throw new TradeError('clientAlgoId is required so a retried create cannot start a second parent', 'trade.client_order_id_required');
    }
    if (input.limitPrice !== null && input.limitPrice <= 0n) {
      throw new TradeError('algo limitPrice must be strictly positive when set', 'trade.algo_price_band');
    }

    const kind = input.kind ?? 'twap';
    if (kind !== 'twap' && (input.randomSeed !== undefined || input.triggerPrice !== undefined)) {
      throw new TradeError('random sizes and a trigger price are TWAP options', 'trade.algo_invalid_schedule');
    }
    if (input.povBasis !== undefined && (kind !== 'pov' || !POV_BASES.includes(input.povBasis))) {
      throw new TradeError(
        'a participation basis is a POV option: traded volume or opposite-side liquidity',
        'trade.algo_invalid_schedule',
      );
    }
    if (kind !== 'chase' && (input.chaseMaxDistanceBps !== undefined || input.chaseStartPrice !== undefined)) {
      throw new TradeError('a maximum chase distance is a chase option', 'trade.algo_invalid_schedule');
    }
    if (input.triggerPrice !== undefined && (input.triggerPrice <= 0n || input.triggerAbove === undefined)) {
      throw new TradeError('a trigger price must be strictly positive and read against the mark at create', 'trade.algo_invalid_schedule');
    }
    let slices: readonly Amount[];
    let participationBps: number | null = null;
    let povBasis: PovBasis | null = null;
    let chaseMaxDistanceBps: number | null = null;
    let chaseStartPrice: Amount | null = null;

    if (kind === 'twap') {
      slices = planTwapSlices({
        totalQty: input.totalQty,
        durationMs: input.durationMs,
        sliceIntervalMs: input.sliceIntervalMs,
        lotSize,
        randomSeed: input.randomSeed ?? null,
      }).slices;
    } else if (kind === 'vwap') {
      const profile = input.volumeProfile;
      if (profile == null || profile.length === 0) {
        throw new TradeError(
          'VWAP requires an observed lookback volume profile — refuse rather than invent a curve',
          'trade.algo_volume_immature',
        );
      }
      slices = planVwapSlices({ totalQty: input.totalQty, volumes: profile, lotSize }).slices;
    } else if (kind === 'pov') {
      const bps = input.participationBps;
      if (bps == null || !Number.isInteger(bps) || bps < 1 || bps > 10_000) {
        throw new TradeError(
          'POV participationBps must be an integer 1..10000 — refuse rather than invent a participation rate',
          'trade.algo_invalid_schedule',
        );
      }
      participationBps = bps;
      povBasis = input.povBasis ?? 'traded_volume';
      const n = sliceCount(input.durationMs, input.sliceIntervalMs);
      slices = Array.from({ length: n }, () => 0n);
    } else if (kind === 'chase') {
      const bps = input.chaseMaxDistanceBps;
      if (bps === undefined) {
        throw new TradeError(
          'a chase needs a maximum chase distance — refuse rather than follow the book without a bound',
          'trade.algo_chase_distance_required',
        );
      }
      if (!Number.isInteger(bps) || bps < 1 || bps > 10_000) {
        throw new TradeError('the maximum chase distance must be an integer 1..10000 bps', 'trade.algo_invalid_schedule');
      }
      if (input.limitPrice !== null) {
        throw new TradeError("a chase's bound is its maximum distance, not a limit price", 'trade.algo_invalid_schedule');
      }
      if (input.chaseStartPrice === undefined || input.chaseStartPrice <= 0n) {
        throw new TradeError('a chase starts from the best price on its own side, and none was read', 'trade.algo_mark_missing');
      }
      chaseMaxDistanceBps = bps;
      chaseStartPrice = input.chaseStartPrice;
      slices = [input.totalQty];
    } else {
      throw new TradeError(`algo kind "${String(kind)}" is not available`, 'trade.algo_unsupported_kind');
    }

    const now = this.ports.now();
    const id = `algo-${userId.slice(0, 8)}-${clientAlgoId}`;

    if (this.parents.has(id)) {
      throw new TradeError(`algo id ${id} already exists`, 'trade.algo_duplicate_id');
    }

    const parent: TwapParent = {
      id,
      userId,
      subAccountId: input.subAccountId,
      marketId: input.marketId,
      symbol: input.symbol,
      side: input.side,
      kind,
      totalQty: input.totalQty,
      durationMs: input.durationMs,
      sliceIntervalMs: input.sliceIntervalMs,
      limitPrice: input.limitPrice,
      status: 'active',
      createdAt: now,
      startedAt: now,
      nextDueAt: now,
      projectedEndsAt:
        kind === 'chase'
          ? new Date(now.getTime() + input.durationMs)
          : projectTwapEndsAt(now.getTime(), slices.length, input.sliceIntervalMs),
      scheduleStretchReason: null,
      pausedAt: null,
      haltReason: null,
      lotSize,
      participationBps,
      povBasis,
      slicesPlanned: slices.length,
      nextSliceIndex: 0,
      children: [],
      misses: [],
      randomSeed: input.randomSeed ?? null,
      triggerPrice: input.triggerPrice ?? null,
      triggerAbove: input.triggerAbove ?? null,
      triggeredAt: null,
      chaseMaxDistanceBps,
      chaseStartPrice,
    };

    return { parent, plan: slices };
  }

  pause(userId: string, parentId: string): TwapParent {
    const parent = this.requireOwner(userId, parentId);
    if (parent.haltReason === CANCEL_INCOMPLETE_HALT) {
      throw new TradeError(
        'cannot pause after a partial cancel — call cancel again until every child is cancelled',
        'trade.algo_cancel_incomplete',
      );
    }
    if (parent.status !== 'active') {
      throw new TradeError(`cannot pause algo in status ${parent.status}`, 'trade.algo_bad_state');
    }
    return this.replace(parentId, {
      ...parent,
      status: 'paused',
      pausedAt: this.ports.now(),
    });
  }

  resume(userId: string, parentId: string): TwapParent {
    const parent = this.requireOwner(userId, parentId);
    if (parent.status !== 'paused') {
      throw new TradeError(`cannot resume algo in status ${parent.status}`, 'trade.algo_bad_state');
    }
    if (parent.haltReason === CANCEL_INCOMPLETE_HALT) {
      throw new TradeError(
        'cannot resume after a partial cancel — call cancel again until every child is cancelled',
        'trade.algo_cancel_incomplete',
      );
    }
    const plan = this.plans.get(parentId);
    if (!plan) throw new TradeError(`algo plan missing for ${parentId}`, 'trade.algo_not_found');

    const now = this.ports.now();
    if (parent.kind === 'chase') {
      return this.replace(parentId, { ...parent, status: 'active', pausedAt: null, nextDueAt: now });
    }
    const remaining = plan.length - parent.nextSliceIndex;
    const projectedEndsAt = projectTwapEndsAt(now.getTime(), remaining, parent.sliceIntervalMs);
    const spanMs = projectedEndsAt.getTime() - (parent.triggeredAt ?? parent.startedAt).getTime();
    if (!awaitingTrigger(parent) && spanMs > 2 * parent.durationMs) {
      throw new TradeError(
        `resume would more than double original duration (projected end ${projectedEndsAt.toISOString()}, started ${parent.startedAt.toISOString()}, durationMs ${parent.durationMs})`,
        'trade.algo_resume_extends_too_far',
      );
    }

    return this.replace(parentId, {
      ...parent,
      status: 'active',
      pausedAt: null,
      nextDueAt: now,
      projectedEndsAt,
      scheduleStretchReason: awaitingTrigger(parent) ? parent.scheduleStretchReason : 'user_pause',
    });
  }

  amend(
    userId: string,
    parentId: string,
    change: { readonly totalQty?: Amount; readonly triggerPrice?: Amount; readonly triggerAbove?: boolean },
  ): TwapParent {
    const parent = this.requireOwner(userId, parentId);
    if (parent.haltReason === CANCEL_INCOMPLETE_HALT) {
      throw new TradeError(
        'cannot amend after a partial cancel — call cancel again until every child is cancelled',
        'trade.algo_cancel_incomplete',
      );
    }
    if (parent.status !== 'active' && parent.status !== 'paused') {
      throw new TradeError(`cannot amend algo in status ${parent.status}`, 'trade.algo_bad_state');
    }
    if (parent.kind !== 'twap') {
      throw new TradeError(`a ${parent.kind} order is not amended: cancel it and place a new one`, 'trade.algo_params_immutable');
    }
    if (change.totalQty === undefined && change.triggerPrice === undefined) {
      throw new TradeError('an amend names a new totalQty, a new triggerPrice, or both', 'trade.algo_invalid_qty');
    }
    let next: TwapParent = parent;
    let plan = this.plans.get(parentId);
    if (!plan) throw new TradeError(`algo plan missing for ${parentId}`, 'trade.algo_not_found');

    if (change.triggerPrice !== undefined && change.triggerPrice !== parent.triggerPrice) {
      if (!awaitingTrigger(parent)) {
        throw new TradeError(
          parent.triggerPrice == null
            ? 'this order has no trigger price to change'
            : 'the trigger price was already reached; the schedule is running',
          'trade.algo_bad_state',
        );
      }
      if (change.triggerPrice <= 0n || change.triggerAbove === undefined) {
        throw new TradeError('a trigger price must be strictly positive and read against the mark', 'trade.algo_invalid_schedule');
      }
      next = { ...next, triggerPrice: change.triggerPrice, triggerAbove: change.triggerAbove };
    }

    if (change.totalQty !== undefined && change.totalQty !== parent.totalQty) {
      if (change.totalQty > parent.totalQty) {
        throw new TradeError(
          `an algo order's quantity only goes down: ${formatAmount(change.totalQty)} is over ${formatAmount(parent.totalQty)}`,
          'trade.amend_qty_up',
        );
      }
      const scheduled = plan.slice(0, parent.nextSliceIndex).reduce((sum, q) => sum + q, 0n);
      const left = plan.length - parent.nextSliceIndex;
      if (change.totalQty <= scheduled || left <= 0) {
        throw new TradeError(
          `${formatAmount(scheduled)} is already scheduled: the new quantity must be over it (cancel stops the order)`,
          'trade.algo_amend_below_placed',
        );
      }
      if (parent.lotSize == null) {
        throw new TradeError('this order has no lot size recorded, so its slices cannot be planned again', 'trade.algo_bad_state');
      }
      const rest = planTwapSlices({
        totalQty: change.totalQty - scheduled,
        durationMs: left * parent.sliceIntervalMs,
        sliceIntervalMs: parent.sliceIntervalMs,
        lotSize: parent.lotSize,
        randomSeed: parent.randomSeed ?? null,
      }).slices;
      plan = [...plan.slice(0, parent.nextSliceIndex), ...rest];
      next = {
        ...next,
        totalQty: change.totalQty,
        slicesPlanned: plan.length,
        projectedEndsAt: projectTwapEndsAt(parent.nextDueAt.getTime(), rest.length, parent.sliceIntervalMs),
      };
    }

    if (next === parent) return parent;
    this.plans.set(parentId, plan);
    return this.replace(parentId, next);
  }

  async cancel(userId: string, parentId: string): Promise<TwapParent> {
    const parent = this.requireOwner(userId, parentId);
    if (parent.status === 'cancelled') return parent;
    if (parent.status === 'completed') {
      throw new TradeError('cannot cancel a completed algo', 'trade.algo_bad_state');
    }

    const results = await Promise.allSettled(parent.children.map((child) => this.ports.cancelChild(child.orderId)));
    const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failures.length > 0) {
      const first = failures[0]!.reason;
      const message = first instanceof Error ? first.message : String(first);
      if (parent.status === 'active' || parent.status === 'paused') {
        const parked: TwapParent = {
          ...parent,
          status: 'paused',
          pausedAt: this.ports.now(),
          haltReason: CANCEL_INCOMPLETE_HALT,
        };
        this.parents.set(parentId, parked);
        await this.emitChange(parked);
      }
      throw new TradeError(
        `algo cancel refused: ${failures.length} of ${parent.children.length} child cancel(s) failed — parent left paused (re-cancel required; resume refused): ${message}`,
        first instanceof TradeError && first.code === 'trade.algo_principal_unavailable'
          ? 'trade.algo_principal_unavailable'
          : 'trade.algo_child_cancel_failed',
      );
    }

    return this.replace(parentId, {
      ...parent,
      status: 'cancelled',
      haltReason: null,
    });
  }

  async tick(parentId: string): Promise<SliceTickResult> {
    const parent = this.parents.get(parentId);
    if (!parent) throw new TradeError(`algo ${parentId} not found`, 'trade.algo_not_found');

    if (parent.status === 'paused' && parent.kind === 'chase' && parent.haltReason !== CANCEL_INCOMPLETE_HALT) {
      return this.tickChase(parent, false);
    }
    if (parent.status === 'paused') return { kind: 'idle', reason: 'paused' };
    if (parent.status === 'cancelled') return { kind: 'idle', reason: 'cancelled' };
    if (parent.status === 'halted') return { kind: 'idle', reason: 'halted' };
    if (parent.status === 'completed') return { kind: 'idle', reason: 'completed' };
    if (await this.ports.platformHalted?.(parent)) return { kind: 'idle', reason: 'paused_by_platform' };
    if (parent.kind === 'chase') return this.tickChase(parent, true);

    const plan = this.plans.get(parentId);
    if (!plan) throw new TradeError(`algo plan missing for ${parentId}`, 'trade.algo_not_found');

    if (parent.nextSliceIndex >= plan.length) {
      this.replace(parentId, { ...parent, status: 'completed' });
      return { kind: 'completed' };
    }

    const now = this.ports.now();
    let working = parent;
    if (awaitingTrigger(parent)) {
      if (now.getTime() - parent.createdAt.getTime() > this.maxDurationMs) {
        this.replace(parentId, { ...parent, status: 'halted', haltReason: TRIGGER_EXPIRED_HALT });
        return { kind: 'idle', reason: 'halted' };
      }
      const mark = await this.ports.markFor(parent.marketId);
      if (!mark || !acceptableForAlgo(mark, now, this.markPolicy).ok || !triggerReached(parent, mark.price)) {
        return { kind: 'idle', reason: 'awaiting_trigger' };
      }
      working = this.replace(parentId, {
        ...parent,
        triggeredAt: now,
        nextDueAt: now,
        projectedEndsAt: projectTwapEndsAt(now.getTime(), plan.length - parent.nextSliceIndex, parent.sliceIntervalMs),
      });
    }

    if (now.getTime() < working.nextDueAt.getTime()) {
      return { kind: 'idle', reason: 'ahead_of_schedule' };
    }

    const overdueBy = now.getTime() - working.nextDueAt.getTime();
    if (overdueBy > working.sliceIntervalMs) {
      const remaining = plan.length - working.nextSliceIndex;
      working = this.replace(parentId, {
        ...working,
        scheduleStretchReason: 'tick_outage' satisfies AlgoScheduleStretchReason,
        projectedEndsAt: projectTwapEndsAt(now.getTime(), remaining, working.sliceIntervalMs),
      });
    }

    const mark = await this.ports.markFor(working.marketId);
    if (!mark) {
      const check = algoMarkMissing(working.marketId);
      return this.halt(working, check.reason!, 'trade.algo_mark_missing');
    }
    const markOk = acceptableForAlgo(mark, now, this.markPolicy);
    if (!markOk.ok) {
      const code: AlgoMissCode = markOk.code === 'trade.algo_mark_missing' ? 'trade.algo_mark_missing' : 'trade.algo_mark_unusable';
      return this.halt(working, markOk.reason!, code);
    }
    await this.ports.recordArrivalMark?.(working.id, mark);

    const opposing = await this.ports.bestOpposingPrice(working.marketId, working.side);
    if (opposing === null || opposing <= 0n) {
      return this.recordMiss(working, {
        sliceIndex: working.nextSliceIndex,
        code: 'trade.algo_no_liquidity',
        reason: `${working.symbol}: no opposing liquidity for slice ${working.nextSliceIndex} — recorded miss, no fill invented`,
        at: now,
      });
    }

    if (!withinPriceBand(working.side, opposing, working.limitPrice)) {
      return this.recordMiss(working, {
        sliceIndex: working.nextSliceIndex,
        code: 'trade.algo_price_band',
        reason:
          `${working.symbol}: opposing ${formatAmount(opposing)} outside limit band ` +
          `${working.limitPrice === null ? 'none' : formatAmount(working.limitPrice)} — slice skipped`,
        at: now,
      });
    }

    let qty = plan[working.nextSliceIndex]!;
    let basisQty: Amount | null = null;
    if (working.kind === 'pov') {
      const bps = working.participationBps;
      const lot = working.lotSize;
      if (bps == null || lot == null || lot <= 0n) {
        return this.halt(working, 'POV parent missing participationBps or lotSize — refuse rather than invent', 'trade.algo_child_refused');
      }
      let remaining = working.totalQty;
      for (const c of working.children) remaining -= c.qty;
      if (working.povBasis === 'opposite_liquidity') {
        basisQty = this.ports.oppositeBookQty ? await this.ports.oppositeBookQty(working.marketId, working.side, working.limitPrice) : 0n;
      } else {
        const to = now;
        const from = new Date(now.getTime() - working.sliceIntervalMs);
        basisQty = this.ports.intervalTakerVolume ? await this.ports.intervalTakerVolume(working.marketId, from, to) : 0n;
      }
      qty = planPovSliceQty({ intervalVolume: basisQty, participationBps: bps, remainingQty: remaining, lotSize: lot });
    }

    if (qty <= 0n) {
      const what = working.povBasis === 'opposite_liquidity' ? 'opposite-side book quantity' : 'non-seeded taker volume';
      return this.recordMiss(working, {
        sliceIndex: working.nextSliceIndex,
        code: 'trade.algo_no_volume',
        reason: `${working.symbol}: not enough ${what} for slice ${working.nextSliceIndex} — recorded miss, no fill invented`,
        at: now,
      });
    }
    const clientOrderId = `algo:${working.id}:${working.nextSliceIndex}`;

    try {
      const placed = await this.ports.placeChild({
        parentId: working.id,
        sliceIndex: working.nextSliceIndex,
        clientOrderId,
        marketId: working.marketId,
        symbol: working.symbol,
        side: working.side,
        qty,
        limitPrice: working.limitPrice,
        subAccountId: working.subAccountId,
      });

      const child: AlgoChildRef = {
        sliceIndex: working.nextSliceIndex,
        orderId: placed.orderId,
        clientOrderId,
        qty,
        placedAt: now,
        ...(basisQty !== null ? { basisQty } : {}),
      };

      const next = working.nextSliceIndex + 1;
      const remaining = plan.length - next;
      const updated: TwapParent = {
        ...working,
        nextSliceIndex: next,
        children: [...working.children, child],
        nextDueAt: new Date(now.getTime() + working.sliceIntervalMs),
        projectedEndsAt: projectTwapEndsAt(now.getTime() + working.sliceIntervalMs, remaining, working.sliceIntervalMs),
        status: next >= plan.length ? 'completed' : working.status,
      };
      this.parents.set(working.id, updated);
      await this.emitChange(updated);
      return { kind: 'placed', child };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const code =
        err instanceof TradeError && err.code === 'trade.algo_insufficient_balance'
          ? 'trade.algo_insufficient_balance'
          : err instanceof TradeError && err.code.startsWith('ledger')
            ? 'trade.algo_insufficient_balance'
            : 'trade.algo_child_refused';

      if (code === 'trade.algo_insufficient_balance' || message.toLowerCase().includes('insufficient')) {
        return this.halt(working, `insufficient balance mid-schedule: ${message}`, 'trade.algo_insufficient_balance');
      }

      if (err instanceof TradeError && err.code === 'trade.algo_principal_unavailable') {
        return this.halt(working, message, 'trade.algo_principal_unavailable');
      }

      return this.recordMiss(working, {
        sliceIndex: working.nextSliceIndex,
        code: 'trade.algo_child_refused',
        reason: `child place refused: ${message}`,
        at: now,
      });
    }
  }

  private async tickChase(parent: TwapParent, follow: boolean): Promise<SliceTickResult> {
    const now = this.ports.now();
    const start = parent.chaseStartPrice ?? null;
    const bps = parent.chaseMaxDistanceBps ?? null;
    const lot = parent.lotSize;
    const readChildren = this.ports.chaseChildState;
    if (start === null || bps === null || lot === null || lot <= 0n || !readChildren) {
      return this.halt(
        parent,
        'chase parent missing its distance, start price, lot or child reader — refuse rather than guess',
        'trade.algo_child_refused',
      );
    }
    const superseded = (): SliceTickResult => ({
      kind: 'idle',
      reason: this.parents.get(parent.id)?.status === 'paused' ? 'paused' : 'superseded',
    });
    const ids = parent.children.map((c) => c.orderId);
    let state: ChaseChildState =
      ids.length > 0 ? await readChildren(ids) : { filledQty: 0n, openOrderIds: new Set<string>(), unaccountedOrderIds: new Set<string>() };
    if (this.parents.get(parent.id) !== parent) return superseded();
    if (parent.totalQty - state.filledQty <= 0n) {
      this.replace(parent.id, { ...parent, status: 'completed' });
      return { kind: 'completed' };
    }
    const open = parent.children.filter((c) => state.openOrderIds.has(c.orderId));
    const last = parent.children.length > 0 ? parent.children[parent.children.length - 1]! : null;
    const lastOpen = last !== null && state.openOrderIds.has(last.orderId);

    if (now.getTime() - parent.startedAt.getTime() >= parent.durationMs) {
      return this.stopChase(parent, open, state.unaccountedOrderIds.size > 0 ? CHASE_CHILD_UNACCOUNTED_HALT : CHASE_EXPIRED_HALT);
    }

    const best = await this.ports.bestOpposingPrice(parent.marketId, parent.side === 'buy' ? 'sell' : 'buy');
    if (this.parents.get(parent.id) !== parent) return superseded();
    if (best === null || best <= 0n) return { kind: 'idle', reason: follow ? 'no_book_move' : 'paused' };
    if (beyondChaseDistance(parent.side, start, best, bps)) {
      return this.stopChase(parent, open, CHASE_MAX_DISTANCE_HALT);
    }
    if (!follow) return { kind: 'idle', reason: 'paused' };
    if (lastOpen && last.price != null) {
      const improved = parent.side === 'buy' ? best > last.price : best < last.price;
      if (!improved) return { kind: 'idle', reason: 'no_book_move' };
    }

    const sliceIndex = parent.children.length;
    const clientOrderId = `algo:${parent.id}:${sliceIndex}`;
    const orphan = this.ports.chaseChildByClientOrderId ? await this.ports.chaseChildByClientOrderId(parent, clientOrderId) : null;
    if (this.parents.get(parent.id) !== parent) return superseded();
    if (orphan) {
      const adopted: AlgoChildRef = {
        sliceIndex,
        orderId: orphan.orderId,
        clientOrderId,
        qty: orphan.qty,
        placedAt: orphan.placedAt,
        price: orphan.price,
      };
      const updated: TwapParent = { ...parent, nextSliceIndex: sliceIndex + 1, children: [...parent.children, adopted], nextDueAt: now };
      this.parents.set(parent.id, updated);
      await this.emitChange(updated);
      return { kind: 'idle', reason: 'adopted' };
    }

    for (const child of open) {
      const parked = await this.cancelChaseChild(parent, child);
      if (parked) return parked;
    }
    if (open.length > 0) {
      if (this.parents.get(parent.id) !== parent) return superseded();
      state = await readChildren(ids);
      if (this.parents.get(parent.id) !== parent) return superseded();
      if (state.openOrderIds.size > 0) return { kind: 'idle', reason: 'child_open' };
    }
    if (state.unaccountedOrderIds.size > 0) return { kind: 'idle', reason: 'awaiting_fills' };
    const rest = parent.totalQty - state.filledQty;
    const qty = rest - (rest % lot);
    if (qty <= 0n) {
      this.replace(parent.id, { ...parent, status: 'completed' });
      return { kind: 'completed' };
    }

    let placed: { orderId: string };
    try {
      placed = await this.ports.placeChild({
        parentId: parent.id,
        sliceIndex,
        clientOrderId,
        marketId: parent.marketId,
        symbol: parent.symbol,
        side: parent.side,
        qty,
        limitPrice: best,
        subAccountId: parent.subAccountId,
      });
    } catch (err) {
      const live = this.parents.get(parent.id);
      if (live !== parent) return superseded();
      const message = err instanceof Error ? err.message : String(err);
      const insufficient =
        (err instanceof TradeError && (err.code === 'trade.algo_insufficient_balance' || err.code.startsWith('ledger'))) ||
        message.toLowerCase().includes('insufficient');
      if (insufficient) return this.halt(parent, `insufficient balance for the chase child: ${message}`, 'trade.algo_insufficient_balance');
      if (err instanceof TradeError && err.code === 'trade.algo_principal_unavailable') {
        return this.halt(parent, message, 'trade.algo_principal_unavailable');
      }
      return this.halt(parent, `chase child refused: ${message}`, 'trade.algo_child_refused');
    }
    const child: AlgoChildRef = { sliceIndex, orderId: placed.orderId, clientOrderId, qty, placedAt: now, price: best };
    const live = this.parents.get(parent.id) ?? parent;
    const recorded: TwapParent = {
      ...live,
      nextSliceIndex: Math.max(live.nextSliceIndex, sliceIndex + 1),
      children: live.children.some((c) => c.orderId === child.orderId) ? live.children : [...live.children, child],
      nextDueAt: now,
    };
    this.parents.set(parent.id, recorded);
    await this.emitChange(recorded);
    if (live === parent || recorded.status === 'active') return { kind: 'placed', child };
    const parked = await this.cancelChaseChild(recorded, child);
    return parked ?? superseded();
  }

  private async cancelChaseChild(parent: TwapParent, child: AlgoChildRef): Promise<SliceTickResult | null> {
    try {
      await this.ports.cancelChild(child.orderId);
      return null;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const live = this.parents.get(parent.id) ?? parent;
      const parked: TwapParent = { ...live, status: 'paused', pausedAt: this.ports.now(), haltReason: CANCEL_INCOMPLETE_HALT };
      this.parents.set(parent.id, parked);
      await this.emitChange(parked);
      return { kind: 'halted', reason: `chase child cancel failed: ${message}`, code: 'trade.algo_child_refused' };
    }
  }

  private async stopChase(parent: TwapParent, open: readonly AlgoChildRef[], reason: string): Promise<SliceTickResult> {
    for (const child of open) {
      const parked = await this.cancelChaseChild(parent, child);
      if (parked) return parked;
    }
    const live = this.parents.get(parent.id);
    if (live !== parent && live?.status === 'cancelled') return { kind: 'idle', reason: 'cancelled' };
    this.replace(parent.id, { ...(live ?? parent), status: 'halted', haltReason: reason });
    return { kind: 'idle', reason: 'halted' };
  }

  async tickAll(): Promise<AlgoTickReport[]> {
    const reports: AlgoTickReport[] = [];
    for (const [id, parent] of this.parents) {
      const pausedChase = parent.status === 'paused' && parent.kind === 'chase' && parent.haltReason !== CANCEL_INCOMPLETE_HALT;
      if (parent.status !== 'active' && !pausedChase) continue;
      try {
        reports.push({ id, result: await this.tick(id) });
      } catch {
        reports.push({ id, result: { kind: 'failed' } });
      }
    }
    return reports;
  }

  private halt(parent: TwapParent, reason: string, code: AlgoMissCode): SliceTickResult {
    const now = this.ports.now();
    const miss: AlgoMiss = {
      sliceIndex: parent.nextSliceIndex,
      code,
      reason,
      at: now,
    };
    this.replace(parent.id, {
      ...parent,
      status: 'halted',
      haltReason: reason,
      misses: [...parent.misses, miss],
    });
    return { kind: 'halted', reason, code };
  }

  private async recordMiss(parent: TwapParent, miss: AlgoMiss): Promise<SliceTickResult> {
    const plan = this.plans.get(parent.id)!;
    const next = parent.nextSliceIndex + 1;
    const remaining = plan.length - next;
    const now = miss.at;
    const updated: TwapParent = {
      ...parent,
      nextSliceIndex: next,
      misses: [...parent.misses, miss],
      nextDueAt: new Date(now.getTime() + parent.sliceIntervalMs),
      projectedEndsAt: projectTwapEndsAt(now.getTime() + parent.sliceIntervalMs, remaining, parent.sliceIntervalMs),
      status: next >= plan.length ? 'completed' : parent.status,
    };
    this.parents.set(parent.id, updated);
    await this.emitChange(updated);
    return { kind: 'miss', miss };
  }

  private requireOwner(userId: string, parentId: string): TwapParent {
    const parent = this.parents.get(parentId);
    if (!parent) throw new TradeError(`algo ${parentId} not found`, 'trade.algo_not_found');
    if (parent.userId !== userId) throw new TradeError('not the algo owner', 'trade.not_owner');
    return parent;
  }

  private replace(id: string, parent: TwapParent): TwapParent {
    this.parents.set(id, parent);
    void this.emitChange(parent);
    return parent;
  }

  whenSaved(parentId: string): Promise<void> {
    return this.saves.get(parentId) ?? Promise.resolve();
  }

  private emitChange(parent: TwapParent): Promise<void> {
    const onChange = this.onChange;
    if (!onChange) return Promise.resolve();
    const plan = this.plans.get(parent.id) ?? [];
    const write = (this.saves.get(parent.id) ?? Promise.resolve())
      .then(() => onChange(parent, plan))
      .catch(() => {
      });
    this.saves.set(parent.id, write);
    void write.then(() => {
      if (this.saves.get(parent.id) === write) this.saves.delete(parent.id);
    });
    return write;
  }
}
