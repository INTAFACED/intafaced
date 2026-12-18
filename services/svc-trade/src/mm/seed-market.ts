import {
  formatAmount,
  marketMakerOrderHoldAccount,
  mul,
  parseAmount,
  refusedWith,
  type Amount,
  type LedgerClient,
} from '@intafaced/ledger-client';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import type { EngineCancelResult, EngineCancellation, EngineSubmitResult, MatchingClient } from '../spot/matching-client.js';
import { mmSeedOrderIdFor } from '../spot/ids.js';
import { assertTradable } from '../spot/risk.js';
import { TradeError, type Market } from '../spot/types.js';
import { isCloseWait } from '../spot/trade-service/fill-booking.js';
import { classifySeedSubmitResult, MM_SEED_ORDER_SEEDED, seedSubmitShape } from './seed-honesty.js';
import { MM_MATCHING_ACCOUNT_ID } from './fill-account.js';
import { planSeedQuotes, type SeedLevelIntent, type SeedPlanInput } from './seed-planner.js';
import type { MarketLifecyclePort } from '../market-lifecycle.js';
import { createLifecycleAdmissionProof, type LifecycleAdmissionProof } from '../lifecycle-proof.js';

export { MM_MATCHING_ACCOUNT_ID };

export function isHouseMmAccount(accountId: string): boolean {
  return accountId === MM_MATCHING_ACCOUNT_ID;
}

export type SeedTradableMarket = Pick<Market, 'symbol' | 'kind' | 'status' | 'assetClass'>;

export interface SeedMarketSpec extends SeedPlanInput {
  marketId: string;
  baseAsset: string;
  quoteAsset: string;
  runId: string;
}

export interface SeedMarketDeps {
  ledger: RecipePoster;
  matching: Pick<MatchingClient, 'submit'>;
  market: SeedTradableMarket;
  lifecycleMarket?: Market;
  marketLifecycle?: MarketLifecyclePort;
  now?: () => Date;
  futuresEnabled?: boolean;
  orderIdFor?: (intent: SeedLevelIntent, index: number) => string;
  orders: Pick<SeedOrders, 'record' | 'held' | 'refused'>;
}

export interface SeedOrders {
  record(row: SeededOrderRecord): Promise<void>;
  held(orderId: string): Promise<void>;
  refused(orderId: string, reason: string): Promise<void>;
  cancelled(cancellation: EngineCancellation): Promise<void>;
}

export interface SeededOrderRecord {
  orderId: string;
  marketId: string;
  side: 'buy' | 'sell';
  price: string;
  qty: string;
  holdAsset: string;
  holdAmount: string;
  seeded: true;
  lifecycleProof: LifecycleAdmissionProof;
}

export type SeedPlacementStatus =
  'resting' | 'rejected' | 'record_failed' | 'hold_failed' | 'submit_indeterminate' | 'released_after_reject' | 'manufactured_cross';

export interface SeedPlacement {
  orderId: string;
  intent: SeedLevelIntent;
  holdAsset: string;
  holdAmount: string;
  status: SeedPlacementStatus;
  seeded: true;
  rejectCode?: string;
  rejectMessage?: string;
}

export type SeedMarketResult =
  { ok: false; reason: string; placements: SeedPlacement[] } | { ok: true; mid: string; placements: SeedPlacement[] };

function holdForSeed(
  side: 'buy' | 'sell',
  price: Amount,
  qty: Amount,
  baseAsset: string,
  quoteAsset: string,
): { assetId: string; amount: Amount } {
  return side === 'buy' ? { assetId: quoteAsset, amount: mul(price, qty, 'ceil') } : { assetId: baseAsset, amount: qty };
}

function defaultOrderId(runId: string, marketId: string, intent: SeedLevelIntent): string {
  return mmSeedOrderIdFor(runId, marketId, intent.side, intent.level);
}

async function closeRefused(orders: Pick<SeedOrders, 'refused'>, orderId: string, reason: string): Promise<boolean> {
  try {
    await orders.refused(orderId, reason);
    return true;
  } catch {
    return false;
  }
}

export async function seedMarket(spec: SeedMarketSpec, deps: SeedMarketDeps): Promise<SeedMarketResult> {
  try {
    assertTradable(deps.market as Market, { futuresEnabled: deps.futuresEnabled });
  } catch (err) {
    if (err instanceof TradeError) {
      return { ok: false, reason: err.code, placements: [] };
    }
    throw err;
  }

  const plan = planSeedQuotes({
    midPrice: spec.midPrice,
    halfSpreadBps: spec.halfSpreadBps,
    stepBps: spec.stepBps,
    levels: spec.levels,
    qtyPerLevel: spec.qtyPerLevel,
  });

  if (!plan.ok) {
    return { ok: false, reason: plan.reason, placements: [] };
  }

  if (!spec.marketId.trim() || !spec.baseAsset.trim() || !spec.quoteAsset.trim()) {
    return { ok: false, reason: 'invalid_market', placements: [] };
  }
  if (!spec.runId.trim()) {
    return { ok: false, reason: 'missing_run_id', placements: [] };
  }

  if (!deps.marketLifecycle || !deps.lifecycleMarket) {
    return { ok: false, reason: 'trade.lifecycle_authority_unavailable', placements: [] };
  }
  if (!deps.now) {
    return { ok: false, reason: 'trade.lifecycle_clock_unavailable', placements: [] };
  }
  let lifecycleProof: LifecycleAdmissionProof;
  try {
    const checkedAt = deps.now().toISOString();
    const snapshot = await deps.marketLifecycle.snapshot(deps.lifecycleMarket, { now: checkedAt });
    const decision = deps.marketLifecycle.admit(snapshot, 'PLACE_POST_ONLY');
    if (decision.decision !== 'ELIGIBLE' || decision.action !== 'PLACE_POST_ONLY') {
      return { ok: false, reason: decision.reasonCode ?? 'trade.lifecycle_proof_mismatch', placements: [] };
    }
    lifecycleProof = createLifecycleAdmissionProof(snapshot, decision, 'PLACE_POST_ONLY');
  } catch {
    return { ok: false, reason: 'trade.lifecycle_proof_mismatch', placements: [] };
  }

  const placements: SeedPlacement[] = [];

  for (let i = 0; i < plan.intents.length; i++) {
    const intent = plan.intents[i]!;
    const orderId = deps.orderIdFor?.(intent, i) ?? defaultOrderId(spec.runId, spec.marketId, intent);
    const price = parseAmount(intent.price);
    const qty = parseAmount(intent.qty);
    const hold = holdForSeed(intent.side, price, qty, spec.baseAsset, spec.quoteAsset);

    const placed = {
      orderId,
      intent,
      holdAsset: hold.assetId,
      holdAmount: formatAmount(hold.amount),
      seeded: MM_SEED_ORDER_SEEDED,
    };

    try {
      await deps.orders.record({
        orderId,
        marketId: spec.marketId,
        side: intent.side,
        price: intent.price,
        qty: intent.qty,
        holdAsset: hold.assetId,
        holdAmount: placed.holdAmount,
        seeded: MM_SEED_ORDER_SEEDED,
        lifecycleProof,
      });
    } catch {
      placements.push({ ...placed, status: 'record_failed' });
      continue;
    }

    try {
      await deps.ledger.postRecipe({
        recipe: 'marketMakerOrderHold',
        input: { orderId, assetId: hold.assetId, amount: placed.holdAmount },
      });
      await deps.orders.held(orderId);
    } catch (err) {
      if (refusedWith(err, ['ledger.insufficient_funds'])) await closeRefused(deps.orders, orderId, 'ledger.insufficient_funds');
      placements.push({ ...placed, status: 'hold_failed' });
      continue;
    }

    let result: EngineSubmitResult;
    try {
      result = await deps.matching.submit(
        spec.marketId,
        seedSubmitShape({
          orderId,
          accountId: MM_MATCHING_ACCOUNT_ID,
          side: intent.side,
          qty: intent.qty,
          price: intent.price,
          lifecycleProof,
        }),
      );
    } catch {
      placements.push({ ...placed, status: 'submit_indeterminate' });
      continue;
    }

    const honesty = classifySeedSubmitResult(result);
    if (honesty.ok) {
      placements.push({ ...placed, status: 'resting' });
      continue;
    }
    const refusal = {
      rejectCode: result.rejected?.code ?? honesty.reason,
      rejectMessage: result.rejected?.message ?? honesty.reason,
    };
    if (honesty.kind === 'manufactured_cross') {
      placements.push({ ...placed, ...refusal, status: 'manufactured_cross' });
      continue;
    }
    const released = await closeRefused(deps.orders, orderId, refusal.rejectCode);
    placements.push({ ...placed, ...refusal, status: released ? 'released_after_reject' : 'rejected' });
  }

  const anyResting = placements.some((p) => p.status === 'resting');
  if (!anyResting) {
    return { ok: false, reason: 'no_resting_orders', placements };
  }

  return { ok: true, mid: formatAmount(plan.mid), placements };
}

export interface CancelSeedSpec {
  marketId: string;
  baseAsset: string;
  quoteAsset: string;
  levels: number;
  runId: string;
}

export interface CancelSeedDeps {
  ledger: Pick<LedgerClient, 'balance'>;
  matching: Pick<MatchingClient, 'cancel'>;
  orders: Pick<SeedOrders, 'cancelled'>;
  orderIdFor?: (side: 'buy' | 'sell', level: number) => string;
}

export type CancelSeedPlacementStatus =
  'cancelled_and_closed' | 'close_waits_for_fill' | 'not_live_hold_kept' | 'not_live_no_hold' | 'cancel_indeterminate' | 'release_failed';

export interface CancelSeedPlacement {
  orderId: string;
  side: 'buy' | 'sell';
  level: number;
  status: CancelSeedPlacementStatus;
  engineCancelled: boolean | null;
}

export type CancelSeedResult =
  { ok: true; placements: CancelSeedPlacement[] } | { ok: false; reason: string; placements: CancelSeedPlacement[] };

export interface SeedOrderRef {
  orderId: string;
  side: 'buy' | 'sell';
  level: number;
}

function seedOrderIdsForRun(
  runId: string,
  marketId: string,
  levels: number,
  orderIdFor?: (side: 'buy' | 'sell', level: number) => string,
): SeedOrderRef[] {
  const out: SeedOrderRef[] = [];
  if (!Number.isInteger(levels) || levels < 1) return out;
  for (let level = 1; level <= levels; level++) {
    for (const side of ['buy', 'sell'] as const) {
      const orderId = orderIdFor?.(side, level) ?? mmSeedOrderIdFor(runId, marketId, side, level);
      out.push({ orderId, side, level });
    }
  }
  return out;
}

async function holdsAny(ledger: CancelSeedDeps['ledger'], orderId: string, assets: readonly string[]): Promise<boolean> {
  for (const assetId of assets) {
    try {
      if ((await ledger.balance(marketMakerOrderHoldAccount(assetId, orderId))).amount > 0n) return true;
    } catch {
      continue;
    }
  }
  return false;
}

export async function cancelSeedMarket(spec: CancelSeedSpec, deps: CancelSeedDeps): Promise<CancelSeedResult> {
  if (!spec.marketId.trim() || !spec.baseAsset.trim() || !spec.quoteAsset.trim()) {
    return { ok: false, reason: 'invalid_market', placements: [] };
  }
  if (!spec.runId.trim()) {
    return { ok: false, reason: 'missing_run_id', placements: [] };
  }
  if (!Number.isInteger(spec.levels) || spec.levels < 1 || spec.levels > 50) {
    return { ok: false, reason: 'invalid_levels', placements: [] };
  }

  const placements: CancelSeedPlacement[] = [];
  let anyIndeterminate = false;
  let anyReleaseFailed = false;

  for (const ref of seedOrderIdsForRun(spec.runId, spec.marketId, spec.levels, deps.orderIdFor)) {
    let cancelResult: EngineCancelResult | null;
    try {
      cancelResult = await deps.matching.cancel(spec.marketId, ref.orderId);
    } catch {
      cancelResult = null;
    }
    if (cancelResult === null || (cancelResult.cancelled && cancelResult.cancellation === null)) {
      anyIndeterminate = true;
      placements.push({ ...ref, status: 'cancel_indeterminate', engineCancelled: cancelResult === null ? null : true });
      continue;
    }

    if (cancelResult.cancellation === null || !cancelResult.cancelled) {
      const holdKept = await holdsAny(deps.ledger, ref.orderId, [spec.baseAsset, spec.quoteAsset]);
      placements.push({ ...ref, status: holdKept ? 'not_live_hold_kept' : 'not_live_no_hold', engineCancelled: false });
      continue;
    }

    let status: CancelSeedPlacementStatus = 'cancelled_and_closed';
    try {
      await deps.orders.cancelled(cancelResult.cancellation);
    } catch (err) {
      status = isCloseWait(err) ? 'close_waits_for_fill' : 'release_failed';
    }
    if (status === 'release_failed') anyReleaseFailed = true;
    placements.push({ ...ref, status, engineCancelled: true });
  }

  if (anyIndeterminate) {
    return { ok: false, reason: 'cancel_indeterminate', placements };
  }
  if (anyReleaseFailed) {
    return { ok: false, reason: 'release_failed', placements };
  }
  return { ok: true, placements };
}
