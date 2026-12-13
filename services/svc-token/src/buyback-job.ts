import { formatAmount, houseFees, type Amount, type LedgerClient } from '@intafaced/ledger-client';
import { buybackBudget, type BuybackParams } from './economics/buyback.js';
import { TokenError } from './token-service.js';
import { YIELD_SOURCE_MODULES } from './yield-job.js';

export interface BuybackPlaceFill {
  readonly filledQty: Amount;
}

export interface BuybackSettleInput {
  readonly runId: string;
  readonly revenueWindow: { from: Date; to: Date };
  readonly revenueTotal: Record<string, string>;
  readonly tokensBought: Amount;
}

export interface BuybackRunResult {
  readonly runId: string;
  readonly tokensBought: Amount;
  readonly burned: Amount;
  readonly toRewards: Amount;
}

export interface BuybackJobDeps {
  readonly buybackJobEnabled: boolean;
  readonly assetId: string;
  readonly quoteAssetId: string;
  readonly ledger: Pick<LedgerClient, 'balance'>;
  readonly buybackParams: () => Promise<BuybackParams>;
  readonly placeIocMarketBuy: (input: { quoteBudget: Amount; clientOrderId: string }) => Promise<BuybackPlaceFill>;
  readonly settleBuyback: (input: BuybackSettleInput) => Promise<{ runId: string; burned: Amount; toRewards: Amount }>;
}

export interface BuybackWindowInput {
  readonly runId: string;
  readonly revenueWindow: { from: Date; to: Date };
}

export function buybackJobSet(settings: {
  readonly enabled: boolean;
  readonly quoteAssetId: string | undefined;
  readonly symbol: string | undefined;
  readonly internalSecret: string | undefined;
  readonly placePublished: boolean;
}): boolean {
  const present = (value: string | undefined) => value != null && value.trim() !== '';
  return (
    settings.placePublished &&
    settings.enabled &&
    present(settings.quoteAssetId) &&
    present(settings.symbol) &&
    present(settings.internalSecret)
  );
}

export async function runBuybackWindow(deps: BuybackJobDeps, input: BuybackWindowInput): Promise<BuybackRunResult> {
  if (input !== null && typeof input === 'object' && ('tokensBought' in input || 'revenueTotal' in input)) {
    throw new TokenError(
      'Buyback job does not accept caller-typed tokensBought — fill comes from placeIocMarketBuy',
      'token.buyback_job_unset',
    );
  }
  if (!deps.buybackJobEnabled) {
    throw new TokenError('Buyback market-buy job is unset (BUYBACK_JOB_ENABLED=false)', 'token.buyback_job_unset');
  }
  const quoteAssetId = deps.quoteAssetId.trim();
  if (!quoteAssetId) {
    throw new TokenError('BUYBACK_QUOTE_ASSET is unset — refusing to invent a quote', 'token.buyback_job_unset');
  }

  let revenue: Amount = 0n;
  for (const module of YIELD_SOURCE_MODULES) {
    const held = (await deps.ledger.balance(houseFees(module, quoteAssetId))).amount;
    if (held > 0n) revenue += held;
  }
  const params = await deps.buybackParams();
  const quoteBudget = buybackBudget(revenue, params);
  if (quoteBudget <= 0n) {
    throw new TokenError('No revenue to spend on a buyback for this window', 'token.buyback_revenue_invalid');
  }

  const placed = await deps.placeIocMarketBuy({ quoteBudget, clientOrderId: input.runId });
  if (placed.filledQty <= 0n) {
    throw new TokenError('Internal book has no depth for this IOC market-buy', 'token.buyback_book_empty');
  }

  const settled = await deps.settleBuyback({
    runId: input.runId,
    revenueWindow: input.revenueWindow,
    revenueTotal: { [quoteAssetId]: formatAmount(revenue) },
    tokensBought: placed.filledQty,
  });

  return {
    runId: settled.runId,
    tokensBought: placed.filledQty,
    burned: settled.burned,
    toRewards: settled.toRewards,
  };
}
