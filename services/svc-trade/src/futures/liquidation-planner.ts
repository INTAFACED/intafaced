import { mul, mulBps, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { futuresLossCall, futuresReleaseCall } from './close-calls.js';

export interface LiquidationPosition {
  positionId: string;
  userId: string;
  side: 'long' | 'short';
  size: Amount;
  entryPrice: Amount;
  margin: Amount;
  marginAsset: string;
  liqPrice?: Amount | null;
}

export interface LiquidationPlanInput {
  liquidationId: string;
  position: LiquidationPosition;
  markPrice: string;
  maintenanceBps?: number;
}

export interface LiquidationPlan {
  liquidate: true;
  equity: Amount;
  unrealizedPnl: Amount;
  loss: Amount;
  fromMargin: Amount;
  fromInsurance: Amount;
  residualRelease: Amount;
  calls: PostRecipeCall[];
  reason: string;
}

export type LiquidationDecision = LiquidationPlan | { liquidate: false; equity: Amount; unrealizedPnl: Amount; reason: string };

export function unrealizedPnl(side: 'long' | 'short', size: Amount, entry: Amount, mark: Amount): Amount {
  const diff = side === 'long' ? mark - entry : entry - mark;
  return mul(size, diff, 'floor');
}

export function planLiquidation(input: LiquidationPlanInput): LiquidationDecision {
  const mark = parseAmount(input.markPrice);
  if (mark <= 0n) {
    return { liquidate: false, equity: 0n, unrealizedPnl: 0n, reason: 'invalid_mark' };
  }

  const { position } = input;
  if (position.size <= 0n || position.margin <= 0n) {
    return { liquidate: false, equity: 0n, unrealizedPnl: 0n, reason: 'empty_position' };
  }

  const uPnL = unrealizedPnl(position.side, position.size, position.entryPrice, mark);
  const equity = position.margin + uPnL;

  const maintNamed = input.maintenanceBps;
  if (maintNamed !== undefined && (maintNamed < 0 || maintNamed > 10_000)) {
    return { liquidate: false, equity, unrealizedPnl: uPnL, reason: 'invalid_maintenance_bps' };
  }
  const maintenance = maintNamed === undefined ? null : mulBps(position.margin, maintNamed, 'ceil');

  let should = equity <= 0n || (maintenance !== null && equity <= maintenance);
  let reason = equity <= 0n ? 'equity_non_positive' : 'below_maintenance';

  if (position.liqPrice != null && position.liqPrice > 0n) {
    const consistentWithSide = position.side === 'long' ? position.liqPrice < position.entryPrice : position.liqPrice > position.entryPrice;
    if (!consistentWithSide) {
      return { liquidate: false, equity, unrealizedPnl: uPnL, reason: 'liq_price_inconsistent_with_side' };
    }

    const crossed = position.side === 'long' ? mark <= position.liqPrice : mark >= position.liqPrice;
    if (crossed) {
      should = true;
      reason = 'mark_crossed_liq_price';
    }
  }

  if (!should) {
    return {
      liquidate: false,
      equity,
      unrealizedPnl: uPnL,
      reason: maintNamed === undefined ? 'maintenance_bps_unset' : 'healthy',
    };
  }

  if (uPnL > 0n) {
    return { liquidate: false, equity, unrealizedPnl: uPnL, reason: 'refused_profitable_liquidation' };
  }

  const loss = uPnL < 0n ? -uPnL : 0n;
  const fromMargin = loss >= position.margin ? position.margin : loss;
  const fromInsurance = loss > position.margin ? loss - position.margin : 0n;
  const residualRelease = position.margin - fromMargin;

  const calls: PostRecipeCall[] = [];
  if (fromMargin > 0n || fromInsurance > 0n) {
    calls.push(
      futuresLossCall({
        positionId: position.positionId,
        userId: position.userId,
        assetId: position.marginAsset,
        fromMargin,
        fromInsurance,
        lossId: `${input.liquidationId}:loss`,
      }),
    );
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
    liquidate: true,
    equity,
    unrealizedPnl: uPnL,
    loss,
    fromMargin,
    fromInsurance,
    residualRelease,
    calls,
    reason,
  };
}
