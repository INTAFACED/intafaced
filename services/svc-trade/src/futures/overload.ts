import { TradeError, type TradeErrorCode } from '../spot/types.js';

export const SYSTEM_OVERLOAD = 'trade.system_overload' as const;

function orderDoorOverloaded(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TRADE_ORDER_OVERLOAD === 'true';
}

function admitUnderOverload(input: {
  readonly overloaded: boolean;
  readonly reduceOnly?: boolean;
  readonly closePosition?: boolean;
}): { readonly ok: true } | { readonly ok: false; readonly code: typeof SYSTEM_OVERLOAD; readonly reason: string } {
  if (!input.overloaded) return { ok: true };
  if (input.reduceOnly === true || input.closePosition === true) return { ok: true };
  return {
    ok: false,
    code: SYSTEM_OVERLOAD,
    reason: 'the order door is overloaded — new risk is refused; a reduce-only or close-position order is still accepted',
  };
}

export function assertAdmittedUnderOverload(
  input: { readonly reduceOnly?: boolean; readonly closePosition?: boolean },
  env: NodeJS.ProcessEnv = process.env,
): void {
  const decision = admitUnderOverload({
    overloaded: orderDoorOverloaded(env),
    reduceOnly: input.reduceOnly,
    closePosition: input.closePosition,
  });
  if (!decision.ok) throw new TradeError(decision.reason, decision.code as TradeErrorCode);
}
