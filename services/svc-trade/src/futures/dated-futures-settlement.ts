/**
 * Dated futures settlement job (CARD F3 / PTX-M10-R03, JobHost H6).
 *
 * Hitch: existing `runDatedFuturesExpiryTick` (owner decimal fixing only) +
 * existing `planClose` recipes — `futuresRealizeProfit`, `futuresRealizeLoss`,
 * `futuresMarginRelease`. Does not invent a fixing. Does not recut router.ts,
 * trade-service.ts, types.ts, or ccxt-errors.ts. JobHost wiring lives in
 * `futures-jobs.ts` (`futures.dated_settlement`).
 *
 * Given a dated market past expiry and an owner decimal fixing string, names
 * planClose's recipes on the ledger's `postRecipe` door; the ledger builds each post. Blank TRADE_FUTURES_SETTLEMENT_FIXING or
 * blank/invalid owner decimal → `trade.dated_futures_settlement_price_unset`
 * and zero posts. lastTrade / mark are accepted only so tests can prove they
 * are ignored. Never last trade as fixing. Never invent a default for
 * TRADE_FUTURES_SETTLEMENT_FIXING.
 *
 * Idempotent on settlement id (`dated-settle:${positionId}`).
 */
import { LedgerError } from '@intafaced/ledger-client';
import type { PostRecipeCall, RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { planClose, type ClosePosition } from './close-planner.js';
import {
  DATED_FUTURES_SETTLEMENT_PRICE_UNSET,
  runDatedFuturesExpiryTick,
  type DatedFuturesSettlementResult,
  type FuturesContractStyle,
} from './dated-futures.js';

export { DATED_FUTURES_SETTLEMENT_PRICE_UNSET };

/** Stable settlement id — one close per position, never per attempt. */
export function datedSettlementIdFor(positionId: string): string {
  return `dated-settle:${positionId}`;
}

export type DatedFuturesSettlementPosition = ClosePosition;

export interface DatedSettlementRestingOrderFailure {
  readonly orderId: string;
  readonly code: string;
  readonly message: string;
}

export interface DatedSettlementRestingOrdersCancelResult {
  readonly cancelledOrderIds: readonly string[];
  /** Orders not yet confirmed off the book; settlement of this market defers to the next scan when non-empty. */
  readonly failed: readonly DatedSettlementRestingOrderFailure[];
}

/**
 * Cancels every non-liquidation resting or unsent order on an expired dated market before positions are settled,
 * releasing any unused opening holds. Runs at expiry even while the owner fixing is blank.
 */
export interface DatedSettlementRestingOrders {
  cancelForMarket(marketId: string): Promise<DatedSettlementRestingOrdersCancelResult>;
}

export type DatedFuturesSettlementJobResult =
  | (DatedFuturesSettlementResult & { readonly calls: readonly PostRecipeCall[] })
  | {
      readonly status: 'resting_cancel_failed';
      readonly marketId: string;
      readonly cancelledOrderIds: readonly string[];
      readonly failed: readonly DatedSettlementRestingOrderFailure[];
      readonly calls: readonly PostRecipeCall[];
    }
  | {
      readonly status: 'settled';
      readonly settlementPrice: string;
      readonly source: 'owner_fixing';
      readonly calls: readonly PostRecipeCall[];
      readonly settlementIds: readonly string[];
      readonly settledPositionIds: readonly string[];
      /** Positions that could not be settled this run; they stay open and are replayed next run. */
      readonly unsettled: readonly DatedFuturesUnsettled[];
    };

export const DATED_FUTURES_SETTLEMENT_UNPAID = 'trade.dated_futures_settlement_unpaid';
export const DATED_FUTURES_SETTLEMENT_FAILED = 'trade.dated_futures_settlement_failed';

/**
 * Words only: which code an unsettled position is reported under. Both leave the position open for the next run, which
 * replays the same keys; neither says whether a post of this run booked.
 */
const UNSETTLED_CODE_OF: Readonly<Record<string, typeof DATED_FUTURES_SETTLEMENT_UNPAID>> = {
  'ledger.insufficient_funds': DATED_FUTURES_SETTLEMENT_UNPAID,
};

export interface DatedFuturesUnsettled {
  readonly positionId: string;
  readonly code: typeof DATED_FUTURES_SETTLEMENT_UNPAID | typeof DATED_FUTURES_SETTLEMENT_FAILED;
  readonly message: string;
}

export interface DatedSettlementMarket {
  readonly marketId: string;
  readonly style: FuturesContractStyle | null;
  readonly expiryAt: Date | null;
}

export interface DatedSettlementMarkets {
  listExpiredDated(now: Date): Promise<readonly DatedSettlementMarket[]>;
}

export interface DatedSettlementPositions {
  listOpenForMarket(marketId: string): Promise<readonly DatedFuturesSettlementPosition[]>;
}

/**
 * Settles one listed position in three steps via `claimRow`: the list is a snapshot, and a reduce fill, a close or a
 * rung may have moved the position since. Under the row lock, every guard the list applied is checked again and
 * settlement's mark is committed on the row; `settle` then posts with no lock held while the mark keeps other writers
 * off the row; finally the row is closed (and the mark cleared) under the row lock. Resolves `skipped` when the
 * position is no longer settleable or `settle` closed nothing; a throw during `settle` leaves the row open and marked
 * so the next scan replays the same keys.
 */
export interface DatedSettlementClaim {
  settle(positionId: string, settle: (position: DatedFuturesSettlementPosition) => Promise<boolean>): Promise<'settled' | 'skipped'>;
}

export async function runDatedFuturesSettlementJob(input: {
  readonly style: FuturesContractStyle | null;
  readonly expiryAt: Date | null;
  readonly now: Date;
  /** Owner-published settlement/fixing price (decimal string). Empty refuses. */
  readonly ownerSettlementPrice: string | null | undefined;
  /** MUST NOT be used. Present so tests can prove last-trade is not settlement. */
  readonly lastTradePrice?: string | null;
  /** MUST NOT be used. Present so tests can prove mark is not settlement. */
  readonly markPrice?: string | null;
  readonly positions: readonly DatedFuturesSettlementPosition[];
  /** The ledger's `postRecipe` door: no `post`, so a settlement leg the caller assembled does not compile here. */
  readonly ledger: RecipePoster;
  /** Called as soon as one position is settled, so a later failure never leaves it open. Unused with `claim`. */
  readonly markClosed?: (positionId: string) => Promise<void>;
  /** Production's: each position settled under its row lock. Without it (in-memory tests), the list is settled as listed. */
  readonly claim?: DatedSettlementClaim;
}): Promise<DatedFuturesSettlementJobResult> {
  void input.lastTradePrice;
  void input.markPrice;
  const resolved = runDatedFuturesExpiryTick({
    style: input.style,
    expiryAt: input.expiryAt,
    now: input.now,
    ownerSettlementPrice: input.ownerSettlementPrice,
    lastTradePrice: input.lastTradePrice,
    markPrice: input.markPrice,
  });
  if (resolved.status !== 'ready') {
    return { ...resolved, calls: [] };
  }

  const calls: PostRecipeCall[] = [];
  const settlementIds: string[] = [];
  const unsettled: DatedFuturesUnsettled[] = [];
  for (const listed of input.positions) {
    const settlementId = datedSettlementIdFor(listed.positionId);
    // One position per try: a winner the pot cannot pay stays open (keys are stable, so the
    // next run replays it) and must not strand the positions behind it.
    const posted: PostRecipeCall[] = [];
    const postClose = async (position: DatedFuturesSettlementPosition): Promise<boolean> => {
      const plan = planClose({ closeId: settlementId, position, exitPrice: resolved.settlementPrice });
      if (!plan.close) return false;
      for (const call of plan.calls) {
        await input.ledger.postRecipe(call);
        posted.push(call);
      }
      return true;
    };
    try {
      if (input.claim) {
        if ((await input.claim.settle(listed.positionId, postClose)) === 'skipped') {
          calls.push(...posted);
          continue;
        }
      } else {
        if (!(await postClose(listed))) continue;
        await input.markClosed?.(listed.positionId);
      }
    } catch (err) {
      calls.push(...posted);
      unsettled.push({
        positionId: listed.positionId,
        code: (err instanceof LedgerError ? UNSETTLED_CODE_OF[err.code] : undefined) ?? DATED_FUTURES_SETTLEMENT_FAILED,
        message: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    calls.push(...posted);
    settlementIds.push(settlementId);
  }

  return {
    status: 'settled',
    settlementPrice: resolved.settlementPrice,
    source: 'owner_fixing',
    calls,
    settlementIds,
    settledPositionIds: settlementIds.map((id) => id.slice('dated-settle:'.length)),
    unsettled,
  };
}

async function resolveOwnerDecimal(
  source: ((marketId: string) => string | null | undefined | Promise<string | null | undefined>) | undefined,
  marketId: string,
): Promise<string> {
  if (source == null) return '';
  const raw = await source(marketId);
  return (raw ?? '').trim();
}

/**
 * Scan expired dated markets and run the mill per market.
 *
 * Blank `settlementFixingConfigured` (TRADE_FUTURES_SETTLEMENT_FIXING) forces
 * an empty owner price — the mill refuses, last trade / mark are never read.
 * Production omits `ownerSettlementPriceFor`; tests inject a decimal string.
 */
export async function runDatedFuturesSettlementScan(input: {
  readonly now: Date;
  readonly settlementFixingConfigured: string | null | undefined;
  readonly ownerSettlementPriceFor?: (marketId: string) => string | null | undefined | Promise<string | null | undefined>;
  readonly lastTradePrice?: string | null;
  readonly markPrice?: string | null;
  readonly markets: DatedSettlementMarkets;
  readonly positions: DatedSettlementPositions;
  /** The ledger's `postRecipe` door: no `post`, so a settlement leg the caller assembled does not compile here. */
  readonly ledger: RecipePoster;
  readonly markClosed?: (positionId: string) => Promise<void>;
  readonly claim?: DatedSettlementClaim;
  /** Cancels resting orders on each expired market before settling positions (and even when fixing is blank). */
  readonly restingOrders?: DatedSettlementRestingOrders;
}): Promise<readonly DatedFuturesSettlementJobResult[]> {
  void input.lastTradePrice;
  void input.markPrice;
  const fixing = (input.settlementFixingConfigured ?? '').trim();
  const markets = await input.markets.listExpiredDated(input.now);
  const results: DatedFuturesSettlementJobResult[] = [];
  for (const market of markets) {
    if (input.restingOrders) {
      const cancel = await input.restingOrders.cancelForMarket(market.marketId);
      if (cancel.failed.length > 0) {
        results.push({
          status: 'resting_cancel_failed',
          marketId: market.marketId,
          cancelledOrderIds: cancel.cancelledOrderIds,
          failed: cancel.failed,
          calls: [],
        });
        continue;
      }
    }
    const ownerSettlementPrice = fixing.length === 0 ? '' : await resolveOwnerDecimal(input.ownerSettlementPriceFor, market.marketId);
    const positions = await input.positions.listOpenForMarket(market.marketId);
    const result = await runDatedFuturesSettlementJob({
      style: market.style,
      expiryAt: market.expiryAt,
      now: input.now,
      ownerSettlementPrice,
      lastTradePrice: input.lastTradePrice,
      markPrice: input.markPrice,
      positions,
      ledger: input.ledger,
      markClosed: input.markClosed,
      claim: input.claim,
    });
    results.push(result);
  }
  return results;
}
