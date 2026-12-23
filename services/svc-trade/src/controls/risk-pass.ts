import type { TradingOperationKind } from './trading-controls.js';

export interface RiskPass {
  readonly kind: TradingOperationKind;
  readonly checks: 'not_an_order_on_our_book';
}

export function riskPass(kind: TradingOperationKind, checks: RiskPass['checks']): RiskPass {
  return { kind, checks };
}
