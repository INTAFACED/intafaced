import { parseAmount, type Amount } from '@intafaced/ledger-client';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { futuresLossCall, futuresProfitCall, futuresReleaseCall } from './close-calls.js';
import { unrealizedPnl } from './liquidation-planner.js';

export interface ClosePosition {
  positionId: string;
  userId: string;
  side: 'long' | 'short';
  size: Amount;
  entryPrice: Amount;
  margin: Amount;
  marginAsset: string;
}

export interface ClosePlanInput {
  closeId: string;
  position: ClosePosition;
  exitPrice: string;
}

export type ClosePlan =
  | {
      close: true;
      exitPrice: Amount;
      realizedPnl: Amount;
      profit: Amount;
      loss: Amount;
      fromMargin: Amount;
      fromInsurance: Amount;
      residualRelease: Amount;
      calls: PostRecipeCall[];
      profitId: string | null;
      reason: 'profit' | 'loss' | 'flat';
    }
  | { close: false; reason: string };

export function planClose(input: ClosePlanInput): ClosePlan {
  const exit = parseAmount(input.exitPrice);
  if (exit <= 0n) {
    return { close: false, reason: 'invalid_exit' };
  }
  const { position } = input;
  if (position.size <= 0n) {
    return { close: false, reason: 'empty_position' };
  }
  if (position.margin < 0n) {
    return { close: false, reason: 'invalid_margin' };
  }

  const pnl = unrealizedPnl(position.side, position.size, position.entryPrice, exit);
  const calls: PostRecipeCall[] = [];
  let profitId: string | null = null;

  let profit = 0n;
  let loss = 0n;
  let fromMargin = 0n;
  let fromInsurance = 0n;
  let residualRelease = position.margin;
  let reason: 'profit' | 'loss' | 'flat' = 'flat';

  if (pnl > 0n) {
    reason = 'profit';
    profit = pnl;
    profitId = `${input.closeId}:profit`;
    calls.push(
      futuresProfitCall({
        positionId: position.positionId,
        userId: position.userId,
        assetId: position.marginAsset,
        amount: profit,
        profitId,
      }),
    );
  } else if (pnl < 0n) {
    reason = 'loss';
    loss = -pnl;
    fromMargin = loss >= position.margin ? position.margin : loss;
    fromInsurance = loss > position.margin ? loss - position.margin : 0n;
    residualRelease = position.margin - fromMargin;
    if (fromMargin > 0n || fromInsurance > 0n) {
      calls.push(
        futuresLossCall({
          positionId: position.positionId,
          userId: position.userId,
          assetId: position.marginAsset,
          fromMargin,
          fromInsurance,
          lossId: `${input.closeId}:loss`,
        }),
      );
    }
  }

  if (residualRelease > 0n) {
    calls.push(
      futuresReleaseCall({
        positionId: position.positionId,
        userId: position.userId,
        assetId: position.marginAsset,
        amount: residualRelease,
        releaseId: 1,
      }),
    );
  }

  return {
    close: true,
    exitPrice: exit,
    realizedPnl: pnl,
    profit,
    loss,
    fromMargin,
    fromInsurance,
    residualRelease,
    calls,
    profitId,
    reason,
  };
}
