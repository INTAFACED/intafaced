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
  readonly failed: readonly DatedSettlementRestingOrderFailure[];
}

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
      readonly unsettled: readonly DatedFuturesUnsettled[];
    };

const DATED_FUTURES_SETTLEMENT_UNPAID = 'trade.dated_futures_settlement_unpaid';
const DATED_FUTURES_SETTLEMENT_FAILED = 'trade.dated_futures_settlement_failed';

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

export interface DatedSettlementClaim {
  settle(positionId: string, settle: (position: DatedFuturesSettlementPosition) => Promise<boolean>): Promise<'settled' | 'skipped'>;
}

export async function runDatedFuturesSettlementJob(input: {
  readonly style: FuturesContractStyle | null;
  readonly expiryAt: Date | null;
  readonly now: Date;
  readonly ownerSettlementPrice: string | null | undefined;
  readonly lastTradePrice?: string | null;
  readonly markPrice?: string | null;
  readonly positions: readonly DatedFuturesSettlementPosition[];
  readonly ledger: RecipePoster;
  readonly markClosed?: (positionId: string) => Promise<void>;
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

export async function runDatedFuturesSettlementScan(input: {
  readonly now: Date;
  readonly settlementFixingConfigured: string | null | undefined;
  readonly ownerSettlementPriceFor?: (marketId: string) => string | null | undefined | Promise<string | null | undefined>;
  readonly lastTradePrice?: string | null;
  readonly markPrice?: string | null;
  readonly markets: DatedSettlementMarkets;
  readonly positions: DatedSettlementPositions;
  readonly ledger: RecipePoster;
  readonly markClosed?: (positionId: string) => Promise<void>;
  readonly claim?: DatedSettlementClaim;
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
