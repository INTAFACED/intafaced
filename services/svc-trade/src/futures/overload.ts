import type { TradingOperationKind } from '../controls/trading-controls.js';
import { TradeError } from '../spot/types.js';
import type { WithinLimits } from './pretrade-limits.js';

export const SYSTEM_OVERLOAD = 'trade.system_overload' as const;

class DoorAsked {
  protected readonly asked = true;
}
export type OpenDoor = DoorAsked;

export function openOrderDoor(
  order: { readonly reduceOnly?: boolean; readonly closePosition?: boolean },
  Refused: new (message: string, code: typeof SYSTEM_OVERLOAD) => Error = TradeError,
  env: NodeJS.ProcessEnv = process.env,
): OpenDoor {
  if (env.TRADE_ORDER_OVERLOAD === 'true' && order.reduceOnly !== true && order.closePosition !== true) {
    throw new Refused(
      'the order door is overloaded — new risk is refused; a reduce-only or close-position order is still accepted',
      SYSTEM_OVERLOAD,
    );
  }
  return new DoorAsked();
}

export type RiskChecks =
  | { readonly door: OpenDoor; readonly limits: WithinLimits | 'seeded' }
  | 'reduces'
  | 'replays_stored_admission'
  | 'not_an_order_on_our_book';

export interface RiskPass {
  readonly kind: TradingOperationKind;
  readonly checks: RiskChecks;
}

export function riskPass(kind: TradingOperationKind, checks: RiskChecks): RiskPass {
  return { kind, checks };
}
