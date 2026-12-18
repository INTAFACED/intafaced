import type { Principal } from '@intafaced/auth';
import { TradeError } from './types.js';
import { TradeService, type PlaceOrderInput } from './trade-service.js';
import type { EngineFill, EngineSubmitResult, EngineTriggerOutcome } from './matching-client.js';
import type { Market } from './types.js';

const SELF_TRADE = 'self_trade' as const;

const SELF_TRADE_MESSAGE = 'incoming order would match the same account; trade does not invent a self-fill';

function matchingSelfTradeRefuse(rejected: { readonly code: string; readonly message?: string } | null | undefined): TradeError | null {
  if (rejected?.code !== SELF_TRADE) return null;
  return new TradeError(SELF_TRADE_MESSAGE, 'trade.self_trade');
}

function matchingSelfFillRefuse(
  fills: ReadonlyArray<{ readonly makerAccountId?: string; readonly takerAccountId?: string }> | null | undefined,
): TradeError | null {
  if (fills == null) return null;
  for (const fill of fills) {
    const maker = fill.makerAccountId ?? '';
    const taker = fill.takerAccountId ?? '';
    if (maker.length > 0 && taker.length > 0 && maker === taker) {
      return new TradeError(SELF_TRADE_MESSAGE, 'trade.self_trade');
    }
  }
  return null;
}

function fillsFromTriggers(triggered: readonly EngineTriggerOutcome[] | null | undefined): EngineFill[] {
  if (triggered == null) return [];
  const out: EngineFill[] = [];
  for (const t of triggered) out.push(...t.fills);
  return out;
}

function selfTradeRejectResult(): EngineSubmitResult {
  return {
    accepted: false,
    sequence: null,
    fills: [],
    resting: null,
    rejected: { code: SELF_TRADE, message: SELF_TRADE_MESSAGE },
    cancellations: [],
    triggered: [],
  };
}

export function withSelfTradePlace(Base: typeof TradeService): typeof TradeService {
  return class SelfTradePlace extends Base {
    override async placeOrder(principal: Principal, input: PlaceOrderInput): ReturnType<TradeService['placeOrder']> {
      const order = await super.placeOrder(principal, input);
      const refuse = matchingSelfTradeRefuse(order.rejectCode ? { code: order.rejectCode } : null);
      if (refuse) throw refuse;
      return order;
    }

    override async applySubmitResult(
      market: Market,
      orderId: string,
      result: EngineSubmitResult,
    ): ReturnType<TradeService['applySubmitResult']> {
      const fillRefuse = matchingSelfFillRefuse(result.fills) ?? matchingSelfFillRefuse(fillsFromTriggers(result.triggered));
      if (fillRefuse) {
        await super.applySubmitResult(market, orderId, selfTradeRejectResult());
        throw fillRefuse;
      }
      return super.applySubmitResult(market, orderId, result);
    }
  };
}
