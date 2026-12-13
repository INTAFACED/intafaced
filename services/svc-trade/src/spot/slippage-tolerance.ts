import { TradeError } from './types.js';
import { carriedPlacementBody } from './placement-extras.js';
import type { PlaceOrderInput } from './trade-service.js';

export function slippageToleranceFor(input: PlaceOrderInput, orderType: string, ownerCapBps: number | null): number | null {
  return validateSlippageTolerance(carriedPlacementBody(input)?.maxSlippageBps, orderType, ownerCapBps);
}

export function validateSlippageTolerance(raw: unknown, orderType: string, ownerCapBps: number | null): number | null {
  if (raw === undefined || raw === null) return null;
  if (orderType !== 'market') {
    throw new TradeError('maxSlippageBps applies to market orders only', 'trade.slippage_tolerance_invalid');
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
    throw new TradeError('maxSlippageBps must be a whole number of basis points, at least 1', 'trade.slippage_tolerance_invalid');
  }
  if (ownerCapBps != null && raw > ownerCapBps) {
    throw new TradeError(`maxSlippageBps ${raw} is looser than the owner cap ${ownerCapBps}`, 'trade.slippage_tolerance_invalid');
  }
  return raw;
}
