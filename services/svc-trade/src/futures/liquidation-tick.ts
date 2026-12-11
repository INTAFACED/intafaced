import { randomUUID } from 'node:crypto';
import {
  formatAmount,
  parseAmount,
  positionCollateralAccount,
  refusedWith,
  SCALE,
  type Amount,
  type LedgerClient,
} from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { callKey, futuresLossCall } from './close-calls.js';
import { type LiquidationPosition } from './liquidation-planner.js';
import { gateLiquidationRecipe } from './sub-account-loss.js';
import { planLiquidationFee } from './liquidation-fee.js';

async function postGuarded(
  ledger: RecipePoster,
  row: { readonly userId: string; readonly subAccountId?: string | null },
  call: PostRecipeCall,
): Promise<void> {
  const gate = gateLiquidationRecipe(row, postRecipeRequest(call).request);
  if (!gate.ok) {
    throw Object.assign(new Error(gate.reason), { code: gate.code });
  }
  await ledger.postRecipe(call);
}
import {
  DEPTH_UNKNOWN,
  FuturesLadderError,
  mayLiquidateFromExpiredMarginCallGrace,
  planLadderLiquidation,
  summarizeLadder,
  type FuturesLadderPolicy,
} from './maintenance-ladder.js';
import {
  DEFAULT_FUTURES_MARK_POLICY,
  acceptableForLiquidation,
  judgeLiquidationMark,
  type FuturesQuotedMark,
  type MarkPolicy,
  type PublishedLiquidationLimits,
} from './mark-policy.js';
import { breakerBasis, type AcceptedMarkStore } from './accepted-mark.js';
import { INSURANCE_UNDERFUNDED, checkInsuranceBound } from './insurance-bound.js';
import { parkUnderfundedWithAdl, type LiquidationAdlDeps } from './liquidation-adl-gate.js';
import { ADL_PAIR_REPLAYED } from './adl-pairing.js';
export type { LiquidationAdlDeps } from './liquidation-adl-gate.js';
import {
  RUNG_BODY_NOT_A_CALL,
  type LiquidationRungStore,
  type RungIdFactory,
  type RungPlan,
  type RungRecord,
} from './liquidation-rungs.js';
import { driveMatchedRung, type MatchedLiquidationPort } from './matched-liquidation.js';
export type { MatchedLiquidationPort } from './matched-liquidation.js';

export interface MarkRequest {
  marketId: string;
  symbol?: string;
  at: Date;
  authorisesSize?: Amount;
}

export interface MarkSource {
  markPrice(input: MarkRequest): Promise<string | null>;
  quote?(input: MarkRequest): Promise<FuturesQuotedMark | null>;
}

export interface QuotedMarkSource extends MarkSource {
  quote(input: MarkRequest): Promise<FuturesQuotedMark | null>;
}

export interface LiquidationPositionRow extends LiquidationPosition {
  marketId: string;
  symbol?: string;
}

export interface LiquidationPositionLoader {
  listOpen(): Promise<readonly LiquidationPositionRow[]>;
}

export interface PositionCloser {
  markLiquidated(positionId: string, meta: { liquidationId: string; reason: string }): Promise<void>;
  announceLiquidated?(positionId: string, meta: { liquidationId: string; reason: string }): Promise<void>;
}

export interface PositionReducer {
  reduce(
    positionId: string,
    input: { liquidationId: string; sizeClosed: Amount; marginRemaining: Amount; reason: string },
  ): Promise<boolean | void>;
}

export interface DepthNotionalSource {
  depthNotional(input: { marketId: string; side: 'long' | 'short'; symbol?: string }): Promise<Amount | null>;
}

export interface LiquidationLadderDeps {
  depth: DepthNotionalSource;
  reducer: PositionReducer;
  policy?: FuturesLadderPolicy;
}

export interface MarginCallNotifier {
  notifyMarginCall(input: {
    positionId: string;
    userId: string;
    marketId: string;
    healthBps: number;
    at: Date;
  }): Promise<{ delivered: boolean }>;
}

export const stubMarginCallNotifier: MarginCallNotifier = {
  async notifyMarginCall() {
    return { delivered: false };
  },
};

export interface LiquidationAttemptStore {
  isDone(liquidationId: string): Promise<boolean>;
  tryClaim(liquidationId: string): Promise<boolean>;
  markDone(liquidationId: string): Promise<void>;
}

export function defaultLiquidationId(positionId: string): string {
  return `liq:${positionId}`;
}

export interface LiquidationTickDeps {
  marks: MarkSource;
  positions: LiquidationPositionLoader;
  closer: PositionCloser;
  attempts: LiquidationAttemptStore;
  ledger: Pick<LedgerClient, 'balance'> & RecipePoster;
  rungs?: LiquidationRungStore;
  newRungId?: RungIdFactory;
  liquidationFeeFraction?: Amount | null;
  maintenanceBps?: number;
  now?: () => Date;
  liquidationIdFor?: (row: LiquidationPositionRow, at: Date) => string;
  markPolicy?: MarkPolicy;
  publishedLiquidationLimits?: PublishedLiquidationLimits | null;
  /**
   * Where the deviation breaker gets its basis, and where an accepted mark goes.
   *
   * REQUIRED, and required on purpose. This used to be
   * `previousMarkFor?: (row) => …` — optional, supplied by no production caller,
   * and therefore `null` on every tick, which is precisely the branch that skips
   * the breaker. An optional safety port is a disabled safety port. Making it
   * mandatory means a future call site that forgets it does not compile;
   * `memoryAcceptedMarkStore()` is the honest answer for a unit test, and
   * `sqlAcceptedMarkStore(sql)` for production.
   */
  acceptedMarks: AcceptedMarkStore;
  ladder?: LiquidationLadderDeps;
  notifyMarginCall?: MarginCallNotifier;
  adl?: LiquidationAdlDeps;
  increasingOrders?: IncreasingOrderBook;
  matched?: MatchedLiquidationPort;
}

export interface RestingIncreaseOrder {
  readonly orderId: string;
  readonly side: 'buy' | 'sell';
  readonly reduceOnly?: boolean;
}

export interface IncreasingOrderBook {
  list(marketId: string, accountId: string): Promise<readonly RestingIncreaseOrder[]>;
  cancelAndRelease(marketId: string, orderId: string): Promise<'released' | 'timeout'>;
}

export function orderIncreasesPosition(
  positionSide: 'long' | 'short',
  order: { readonly side: 'buy' | 'sell'; readonly reduceOnly?: boolean },
): boolean {
  if (order.reduceOnly === true) return false;
  return positionSide === 'long' ? order.side === 'buy' : order.side === 'sell';
}

export async function cancelIncreasingOrdersBeforeRung(
  book: IncreasingOrderBook,
  row: { readonly marketId: string; readonly userId: string; readonly side: 'long' | 'short' },
): Promise<{ readonly ok: true; readonly released: readonly string[] } | { readonly ok: false; readonly reason: 'timeout' }> {
  const resting = await book.list(row.marketId, row.userId);
  const released: string[] = [];
  for (const order of resting) {
    if (!orderIncreasesPosition(row.side, order)) continue;
    const result = await book.cancelAndRelease(row.marketId, order.orderId);
    if (result === 'timeout') return { ok: false, reason: 'timeout' };
    released.push(order.orderId);
  }
  return { ok: true, released };
}

export const ABANDONED_PARKED = 'trade.liquidation_abandoned_parked';

export interface LiquidationTickItemResult {
  positionId: string;
  outcome:
    | 'skipped_no_mark'
    | 'skipped_mark_unusable'
    | 'skipped_no_depth'
    | 'skipped_d3_unset'
    | 'skipped_healthy'
    | 'skipped_already'
    | 'skipped_insurance_underfunded'
    | 'adl_paired'
    | 'skipped_changed'
    | 'margin_call'
    | 'partially_liquidated'
    | 'liquidated'
    | 'invalid'
    | 'in_book'
    | 'errored';
  reason: string;
  summary?: string;
  alert?: { code: string; rungId: string; amount: string };
  releaseShort?: { code: string; rungId: string; amount: string };
  lossShort?: { code: string; rungId: string; amount: string };
  divergence?: { code: 'trade.liquidation_margin_divergence'; row: string; pot: string };
  insuranceGrown?: { code: 'trade.liquidation_insurance_grown'; rungId: string; amount: string };
  delivered?: boolean;
}

export interface LiquidationTickResult {
  scanned: number;
  liquidated: number;
  partial: number;
  marginCalls: number;
  errored: number;
  parked: number;
  items: LiquidationTickItemResult[];
}

export async function runLiquidationTick(deps: LiquidationTickDeps): Promise<LiquidationTickResult> {
  const at = (deps.now ?? (() => new Date()))();
  const open = await deps.positions.listOpen();
  const items: LiquidationTickItemResult[] = [];
  let liquidated = 0;
  let partial = 0;
  let marginCalls = 0;
  let errored = 0;

  for (const row of open) {
    try {
      const liquidationId = deps.liquidationIdFor?.(row, at) ?? defaultLiquidationId(row.positionId);

      if (await deps.attempts.isDone(liquidationId)) {
        items.push({ positionId: row.positionId, outcome: 'skipped_already', reason: 'already_done' });
        continue;
      }

      if (deps.adl?.replayPlanned && (await deps.adl.replayPlanned(row.positionId))) {
        items.push({ positionId: row.positionId, outcome: 'adl_paired', reason: ADL_PAIR_REPLAYED });
        continue;
      }

      if (deps.rungs) {
        const live = await deps.rungs.findLive(row.positionId);
        if (live) {
          const item = await driveLive(deps, deps.rungs, row, live);
          items.push(item);
          if (item.outcome === 'liquidated') liquidated += 1;
          else if (item.outcome === 'partially_liquidated') partial += 1;
          else if (item.outcome === 'errored') errored += 1;
          continue;
        }

        if (await deps.rungs.isParked(row.positionId)) {
          items.push({
            positionId: row.positionId,
            outcome: 'skipped_already',
            reason: ABANDONED_PARKED,
            summary:
              "the position's latest liquidation rung was abandoned after its loss was booked — reconcile it, then mark the rung resolved",
          });
          continue;
        }
      }

      const authorisesSize = parseAmount(row.size);
      if (!deps.marks.quote) {
        items.push({
          positionId: row.positionId,
          outcome: 'skipped_no_mark',
          reason: 'no_labelled_quote',
          summary: `${row.marketId}: mark source has no labelled quote() — refuse inventing quality from bare markPrice`,
        });
        continue;
      }
      const quoted = await deps.marks.quote({ marketId: row.marketId, symbol: row.symbol, at, authorisesSize });
      if (!quoted) {
        items.push({ positionId: row.positionId, outcome: 'skipped_no_mark', reason: 'no_mark' });
        continue;
      }

      const previous = await deps.acceptedMarks.previous(row.positionId);
      const check =
        deps.publishedLiquidationLimits !== undefined
          ? judgeLiquidationMark(quoted, breakerBasis(previous), at, deps.publishedLiquidationLimits)
          : acceptableForLiquidation(quoted, breakerBasis(previous), at, deps.markPolicy ?? DEFAULT_FUTURES_MARK_POLICY);
      if (!check.ok) {
        items.push({
          positionId: row.positionId,
          outcome: 'skipped_mark_unusable',
          reason: check.code ?? 'trade.mark_unusable',
          summary: check.reason,
        });
        continue;
      }

      await deps.acceptedMarks.record(row.positionId, { price: quoted.price, at });

      if (!deps.ladder) {
        items.push({
          positionId: row.positionId,
          outcome: 'skipped_d3_unset',
          reason: 'trade.ladder_unset',
          summary: `${row.marketId}: no published ladder — will not flatten the book as a silent default`,
        });
        continue;
      }

      const outcomeItem = await runLadderRung(deps, deps.ladder, row, quoted.price, liquidationId);
      items.push(outcomeItem);
      if (outcomeItem.outcome === 'liquidated') liquidated += 1;
      else if (outcomeItem.outcome === 'partially_liquidated') partial += 1;
      else if (outcomeItem.outcome === 'margin_call') marginCalls += 1;
      else if (outcomeItem.outcome === 'errored') errored += 1;
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      items.push({
        positionId: row.positionId,
        outcome: 'errored',
        reason: typeof code === 'string' ? code : 'trade.liquidation_tick_error',
        summary: err instanceof Error ? err.message : String(err),
      });
      errored += 1;
    }
  }

  if (deps.rungs) {
    const failed = await announceMissing(deps, deps.rungs);
    if (failed) {
      items.push(failed);
      errored += 1;
    }
  }

  const parked = items.filter((i) => i.outcome === 'skipped_already').length;
  return { scanned: open.length, liquidated, partial, marginCalls, errored, parked, items };
}

async function runLadderRung(
  deps: LiquidationTickDeps,
  ladder: LiquidationLadderDeps,
  row: LiquidationPositionRow,
  markPrice: Amount,
  liquidationId: string,
): Promise<LiquidationTickItemResult> {
  if (ladder.policy == null) {
    return {
      positionId: row.positionId,
      outcome: 'skipped_d3_unset',
      reason: 'trade.ladder_d3_unset',
      summary: `${row.marketId}: D3 ladder numbers are owner-unset — will not rate or seize on placeholder rungs`,
    };
  }

  let depthNotional: Amount | null;
  try {
    depthNotional = await ladder.depth.depthNotional({ marketId: row.marketId, side: row.side, symbol: row.symbol });
  } catch {
    depthNotional = null;
  }

  if (depthNotional == null || depthNotional <= 0n) {
    return {
      positionId: row.positionId,
      outcome: 'skipped_no_depth',
      reason: DEPTH_UNKNOWN,
      summary: `${row.marketId}: no readable ${row.side === 'long' ? 'bid' : 'ask'} depth to rate this position against`,
    };
  }

  const pot = (await deps.ledger.balance(positionCollateralAccount(row.userId, row.marginAsset, row.positionId))).amount;
  const planRow: LiquidationPositionRow = pot < row.margin ? { ...row, margin: pot < 0n ? 0n : pot } : row;
  const item = await planAndDrive(deps, ladder, row, planRow, ladder.policy, depthNotional, markPrice, liquidationId);
  return pot === row.margin
    ? item
    : { ...item, divergence: { code: 'trade.liquidation_margin_divergence', row: formatAmount(row.margin), pot: formatAmount(pot) } };
}

async function planAndDrive(
  deps: LiquidationTickDeps,
  ladder: LiquidationLadderDeps,
  row: LiquidationPositionRow,
  planRow: LiquidationPositionRow,
  policy: FuturesLadderPolicy,
  depthNotional: Amount,
  markPrice: Amount,
  liquidationId: string,
): Promise<LiquidationTickItemResult> {
  const rungId = deps.rungs ? (deps.newRungId ?? randomUUID)() : undefined;

  let decision;
  try {
    decision = planLadderLiquidation({
      liquidationId,
      position: planRow,
      markPrice,
      depthNotional,
      policy,
      ...(rungId !== undefined ? { rungId } : {}),
    });
  } catch (err) {
    const code = err instanceof FuturesLadderError ? err.code : 'trade.ladder_failed';
    return { positionId: row.positionId, outcome: 'invalid', reason: code, summary: (err as Error).message };
  }

  if (!decision.liquidate) {
    if (decision.rung.action === 'margin-call') {
      const at = (deps.now ?? (() => new Date()))();
      const notifier = deps.notifyMarginCall ?? stubMarginCallNotifier;
      const delivery = await notifier.notifyMarginCall({
        positionId: row.positionId,
        userId: row.userId,
        marketId: row.marketId,
        healthBps: decision.rung.healthBps,
        at,
      });
      const seizeFromGrace = mayLiquidateFromExpiredMarginCallGrace({
        delivered: delivery.delivered,
        graceExpiresAt: null,
        now: at,
      });
      if (seizeFromGrace) {
        return {
          positionId: row.positionId,
          outcome: 'margin_call',
          reason: 'margin_call_grace_not_wired',
          summary: `${summarizeLadder(decision)}; refused seize-from-grace without durable grace state`,
        };
      }
      return {
        positionId: row.positionId,
        outcome: 'margin_call',
        reason: decision.reason,
        summary: summarizeLadder(decision),
        delivered: delivery.delivered,
      };
    }

    const outcome =
      decision.rung.action === 'refuse' &&
      (decision.reason === 'invalid_mark' || decision.reason === 'empty_position' || decision.reason === 'invalid_margin')
        ? 'invalid'
        : decision.rung.action === 'refuse'
          ? 'invalid'
          : 'skipped_healthy';
    return { positionId: row.positionId, outcome, reason: decision.reason, summary: summarizeLadder(decision) };
  }

  if (deps.increasingOrders) {
    const pulled = await cancelIncreasingOrdersBeforeRung(deps.increasingOrders, row);
    if (!pulled.ok) {
      return {
        positionId: row.positionId,
        outcome: 'errored',
        reason: 'trade.liquidation_increasing_cancel_timeout',
        summary: `${row.marketId}: a resting order that increases the position did not cancel; the rung was not posted`,
      };
    }
  }

  if (deps.matched?.enabled) {
    if (!deps.rungs || rungId === undefined) {
      return {
        positionId: row.positionId,
        outcome: 'errored',
        reason: 'trade.liquidation_matched_needs_rungs',
        summary: `${row.marketId}: a liquidation through the book needs the rung store; nothing was posted`,
      };
    }
    const notReady = deps.matched.readiness();
    if (notReady) {
      return {
        positionId: row.positionId,
        outcome: 'errored',
        reason: notReady,
        summary: `${row.marketId}: the liquidation cannot be worked in the book (${notReady}) and is never closed at the mark instead`,
      };
    }
    const sizeClosed = await deps.matched.trancheFor({ marketId: row.marketId, positionSize: row.size, sizeClosed: decision.sizeClosed });
    const begunMatched = await deps.rungs.begin({
      rungId,
      positionId: row.positionId,
      liquidationId,
      kind: 'matched',
      fromSize: row.size,
      fromMargin: row.margin,
      plan: {
        calls: [],
        sizeClosed,
        marginRemaining: 0n,
        marginTaken: 0n,
        releaseShort: 0n,
        lossShort: 0n,
        reason: decision.reason,
        fromInsurance: 0n,
        marginAsset: row.marginAsset,
        markPrice,
      },
    });
    if (begunMatched.status === 'changed') {
      return {
        positionId: row.positionId,
        outcome: 'skipped_changed',
        reason: 'trade.liquidation_row_changed_before_plan',
        summary: `${row.marketId}: the position moved (or closed) since it was read; nothing was placed — the next tick reads it again`,
      };
    }
    return driveLive(deps, deps.rungs, row, begunMatched.rung);
  }

  const insurance = await checkInsuranceBound({
    assetId: row.marginAsset,
    fromInsurance: decision.fromInsurance,
    balance: (ref) => deps.ledger.balance(ref),
  });
  if (!insurance.ok) {
    return parkUnderfundedWithAdl({
      adl: deps.adl,
      row,
      fromInsurance: decision.fromInsurance,
      insuranceReason: insurance.reason ?? INSURANCE_UNDERFUNDED,
      at: (deps.now ?? (() => new Date()))(),
    });
  }

  if (deps.rungs && rungId !== undefined) {
    const begun = await deps.rungs.begin({
      rungId,
      positionId: row.positionId,
      liquidationId,
      kind: decision.closesPosition ? 'closing' : 'partial',
      fromSize: row.size,
      fromMargin: row.margin,
      plan: {
        calls: [...decision.calls],
        sizeClosed: decision.sizeClosed,
        marginRemaining: decision.marginRemaining,
        marginTaken: decision.fromMargin,
        releaseShort: 0n,
        lossShort: 0n,
        reason: decision.reason,
        fromInsurance: decision.fromInsurance,
        marginAsset: row.marginAsset,
        ...rungFeeDecision(deps.liquidationFeeFraction, rungId, decision.sizeClosed, markPrice, feeLeftoverCollateral(decision)),
      },
    });
    if (begun.status === 'changed') {
      return {
        positionId: row.positionId,
        outcome: 'skipped_changed',
        reason: 'trade.liquidation_row_changed_before_plan',
        summary: `${row.marketId}: the position moved (or closed) since it was read; nothing was posted — the next tick reads it again`,
      };
    }
    return driveLive(deps, deps.rungs, row, begun.rung);
  }

  if (decision.closesPosition) {
    if (!(await deps.attempts.tryClaim(liquidationId))) {
      return { positionId: row.positionId, outcome: 'skipped_already', reason: 'already_done' };
    }
  }

  for (const call of decision.calls) {
    await postGuarded(deps.ledger, row, call);
  }

  if (decision.closesPosition) {
    await deps.closer.markLiquidated(row.positionId, { liquidationId, reason: decision.reason });
    await deps.attempts.markDone(liquidationId);
  } else {
    const moved = await ladder.reducer.reduce(row.positionId, {
      liquidationId,
      sizeClosed: decision.sizeClosed,
      marginRemaining: decision.marginRemaining,
      reason: decision.reason,
    });
    if (moved === false) {
      return {
        positionId: row.positionId,
        outcome: 'errored',
        reason: 'trade.liquidation_row_changed_after_post',
        summary: `${row.marketId}: the partial rung's loss is booked but the position row did not move (it changed since it was read)`,
      };
    }
  }

  return {
    positionId: row.positionId,
    outcome: decision.closesPosition ? 'liquidated' : 'partially_liquidated',
    reason: decision.reason,
    summary: summarizeLadder(decision),
  };
}

async function driveLive(
  deps: LiquidationTickDeps,
  rungs: LiquidationRungStore,
  row: LiquidationPositionRow,
  rung: RungRecord,
): Promise<LiquidationTickItemResult> {
  return rung.kind === 'matched' ? driveMatchedRung(deps, rungs, row, rung) : driveRung(deps, rungs, row, rung);
}

async function driveRung(
  deps: LiquidationTickDeps,
  rungs: LiquidationRungStore,
  row: LiquidationPositionRow,
  rung: RungRecord,
  depth = 0,
): Promise<LiquidationTickItemResult> {
  const { plan } = rung;
  const closing = rung.kind === 'closing';
  const outcome = closing ? ('liquidated' as const) : ('partially_liquidated' as const);
  const label = `rung ${rung.rungId} (${rung.kind}) close=${formatAmount(plan.sizeClosed)} marginTaken=${formatAmount(plan.marginTaken)}`;

  let releaseShort = plan.releaseShort;
  let lossShort = plan.lossShort;
  let insuranceGrown = 0n;

  if (rung.state === 'planned') {
    let current: RungPlan = plan;
    let version = rung.planVersion;
    const amend = async (next: RungPlan): Promise<boolean> => {
      const v = await rungs.amendPlan(rung.rungId, next, version);
      if (v === null) return false;
      version = v;
      current = next;
      return true;
    };
    const rereadAndDrive = async (): Promise<LiquidationTickItemResult> => {
      const fresh = await rungs.findLive(row.positionId);
      if (!fresh || depth >= 3) throw new Error(`rung ${rung.rungId} changed under a concurrent amendment — replayed next tick`);
      return driveRung(deps, rungs, row, fresh, depth + 1);
    };
    const replace = (key: string, call: PostRecipeCall | null): PostRecipeCall[] =>
      current.calls.flatMap((c) => (callKey(c) !== key ? [c] : call ? [call] : []));
    const underfundedItem = async (fromInsurance: Amount, why: string): Promise<LiquidationTickItemResult> => {
      const parked = await parkUnderfundedWithAdl({
        adl: deps.adl,
        row,
        fromInsurance,
        insuranceReason: INSURANCE_UNDERFUNDED,
        at: (deps.now ?? (() => new Date()))(),
      });
      return {
        positionId: row.positionId,
        outcome: 'errored',
        reason: 'trade.liquidation_insurance_underfunded_on_replay',
        summary: `${label}: ${why} ${formatAmount(fromInsurance)} — rung stays live and is retried every tick (${parked.summary})`,
      };
    };

    if (plan.bodiesNotCalls?.length) {
      return {
        positionId: row.positionId,
        outcome: 'errored',
        reason: RUNG_BODY_NOT_A_CALL,
        summary: `${label}: stored before rungs kept door calls, and no door call rebuilds ${plan.bodiesNotCalls.join(', ')} exactly — not replayed; an operator reconciles the rung`,
      };
    }
    for (const storedCall of plan.calls) {
      const stored = postRecipeRequest(storedCall).request;
      try {
        await postGuarded(deps.ledger, row, storedCall);
      } catch (err) {
        if (!refusedWith(err, ['ledger.insufficient_funds'])) throw err;
        const potEntry = stored.entries.find((e) => e.direction === 'credit' && e.account.kind === 'collateral');

        if (stored.reason === 'futures.margin.release' && potEntry) {
          const pot = (await deps.ledger.balance(potEntry.account)).amount;
          if (pot >= potEntry.amount) throw err;
          const amended = pot > 0n ? pot : 0n;
          const recipe: PostRecipeCall | null =
            amended > 0n ? ({ ...storedCall, input: { ...storedCall.input, amount: formatAmount(amended) } } as PostRecipeCall) : null;
          releaseShort += potEntry.amount - amended;
          if (!(await amend({ ...current, calls: replace(stored.idempotencyKey, recipe), releaseShort }))) return rereadAndDrive();
          if (recipe) await postGuarded(deps.ledger, row, recipe);
        } else if (
          stored.reason === 'futures.loss.realized' &&
          potEntry &&
          (await deps.ledger.balance(potEntry.account)).amount < potEntry.amount
        ) {
          const pot = (await deps.ledger.balance(potEntry.account)).amount;
          const potLegNow = pot > 0n ? pot : 0n;
          const shift = potEntry.amount - potLegNow;
          const lossId = stored.idempotencyKey.slice('futures.loss:'.length);
          let recipe: PostRecipeCall | null;
          let next: RungPlan;
          if (closing) {
            const fromInsurance = current.fromInsurance + shift;
            const bound = await checkInsuranceBound({
              assetId: plan.marginAsset,
              fromInsurance,
              balance: (ref) => deps.ledger.balance(ref),
            });
            if (!bound.ok)
              return underfundedItem(fromInsurance, 'the position pot shrank and the insurance fund cannot cover the grown leg of');
            recipe = futuresLossCall({
              positionId: row.positionId,
              userId: row.userId,
              assetId: plan.marginAsset,
              fromMargin: potLegNow,
              fromInsurance,
              lossId,
            });
            next = { ...current, calls: replace(stored.idempotencyKey, recipe), fromInsurance, marginTaken: potLegNow };
          } else {
            recipe =
              potLegNow > 0n
                ? futuresLossCall({
                    positionId: row.positionId,
                    userId: row.userId,
                    assetId: plan.marginAsset,
                    fromMargin: potLegNow,
                    fromInsurance: 0n,
                    lossId,
                  })
                : null;
            lossShort += shift + current.fromInsurance;
            next = {
              ...current,
              calls: replace(stored.idempotencyKey, recipe),
              marginTaken: potLegNow,
              fromInsurance: 0n,
              lossShort,
            };
          }
          if (!(await amend(next))) return rereadAndDrive();
          if (closing) insuranceGrown += shift;
          if (recipe) await postGuarded(deps.ledger, row, recipe);
        } else if (current.fromInsurance > 0n) {
          const bound = await checkInsuranceBound({
            assetId: plan.marginAsset,
            fromInsurance: current.fromInsurance,
            balance: (ref) => deps.ledger.balance(ref),
          });
          if (bound.ok) throw err;
          if (closing || stored.reason !== 'futures.loss.realized') {
            return underfundedItem(current.fromInsurance, 'the ledger refused the insurance leg of');
          }
          const gap = current.fromInsurance;
          const lossId = stored.idempotencyKey.slice('futures.loss:'.length);
          const marginLeg = potEntry?.amount ?? 0n;
          const recipe: PostRecipeCall | null =
            marginLeg > 0n
              ? futuresLossCall({
                  positionId: row.positionId,
                  userId: row.userId,
                  assetId: plan.marginAsset,
                  fromMargin: marginLeg,
                  fromInsurance: 0n,
                  lossId,
                })
              : null;
          lossShort += gap;
          if (!(await amend({ ...current, calls: replace(stored.idempotencyKey, recipe), fromInsurance: 0n, lossShort }))) {
            return rereadAndDrive();
          }
          if (recipe) await postGuarded(deps.ledger, row, recipe);
        } else {
          throw err;
        }
      }
    }
    await rungs.markPosted(rung.rungId);
  }

  const applied = await rungs.apply(row.positionId, rung.rungId);
  switch (applied.status) {
    case 'applied':
    case 'already_applied': {
      if (closing) await deps.attempts.markDone(rung.liquidationId);
      const alert = applied.status === 'applied' ? applied.alert : undefined;
      return {
        positionId: row.positionId,
        outcome,
        reason: plan.reason,
        summary: `${label} ${applied.status === 'applied' ? 'applied' : 'already applied'}${alert ? ` — ${alert.code} ${formatAmount(alert.amount)}` : ''}`,
        ...(alert ? { alert: { code: alert.code, rungId: rung.rungId, amount: formatAmount(alert.amount) } } : {}),
        ...(lossShort > 0n && applied.status === 'applied'
          ? { lossShort: { code: 'trade.liquidation_loss_short', rungId: rung.rungId, amount: formatAmount(lossShort) } }
          : {}),
        ...(insuranceGrown > 0n && applied.status === 'applied'
          ? {
              insuranceGrown: {
                code: 'trade.liquidation_insurance_grown' as const,
                rungId: rung.rungId,
                amount: formatAmount(insuranceGrown),
              },
            }
          : {}),
        ...(releaseShort > 0n && applied.status === 'applied'
          ? { releaseShort: { code: 'trade.liquidation_release_short', rungId: rung.rungId, amount: formatAmount(releaseShort) } }
          : {}),
      };
    }
    case 'abandoned':
      return {
        positionId: row.positionId,
        outcome: 'errored',
        reason: 'trade.liquidation_row_changed_after_post',
        summary: `${label}: the position row cannot be reconciled with the booked loss (${applied.reason}) — rung abandoned and the position parked; operator must reconcile, then mark the rung resolved`,
      };
    case 'not_live':
      return {
        positionId: row.positionId,
        outcome: 'errored',
        reason: 'trade.liquidation_rung_not_live',
        summary: `${label}: the rung was abandoned before it could apply`,
      };
  }
}

async function announceRung(deps: LiquidationTickDeps, rungs: LiquidationRungStore, rung: RungRecord): Promise<void> {
  await deps.closer.announceLiquidated?.(rung.positionId, { liquidationId: rung.liquidationId, reason: rung.plan.reason });
  await rungs.markAnnounced(rung.rungId);
}

async function announceMissing(deps: LiquidationTickDeps, rungs: LiquidationRungStore): Promise<LiquidationTickItemResult | null> {
  let pending: RungRecord[];
  try {
    pending = await rungs.listUnannounced(50);
  } catch (err) {
    return {
      positionId: 'announce-scan',
      outcome: 'errored',
      reason: 'trade.liquidation_announce_failed',
      summary: `could not list unannounced liquidations (${err instanceof Error ? err.message : String(err)})`,
    };
  }
  for (const rung of pending) {
    try {
      await announceRung(deps, rungs, rung);
    } catch (err) {
      return {
        positionId: rung.positionId,
        outcome: 'errored',
        reason: 'trade.liquidation_announce_failed',
        summary: `rung ${rung.rungId}: the liquidation closed the position but its announcement did not publish (${err instanceof Error ? err.message : String(err)}) — retried next tick, ${pending.length} unannounced`,
      };
    }
  }
  return null;
}

export function memoryLiquidationAttemptStore(): LiquidationAttemptStore {
  const done = new Set<string>();
  return {
    async isDone(id) {
      return done.has(id);
    },
    async tryClaim(id) {
      if (done.has(id)) return false;
      done.add(id);
      return true;
    },
    async markDone(id) {
      done.add(id);
    },
  };
}

function feeLeftoverCollateral(decision: { marginRemaining: Amount; residualRelease: Amount }): Amount {
  return decision.marginRemaining + decision.residualRelease;
}

function rungFeeDecision(
  fraction: Amount | null | undefined,
  rungId: string,
  sizeClosed: Amount,
  markPrice: Amount,
  leftoverCollateral: Amount,
): { feeState?: 'fee_unset' | 'ledger_job_pending'; plannedFee?: Amount } {
  if (fraction === undefined) return {};
  const plan = planLiquidationFee({
    rungId,
    fraction,
    notionalClosed: (sizeClosed * markPrice) / SCALE,
    leftoverCollateral,
  });
  return plan.state === 'planned' ? { feeState: plan.chargeState, plannedFee: plan.fee } : { feeState: plan.state };
}
