import type { Principal } from '@intafaced/auth';
import { ZERO, formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { TradeError } from './types.js';
import { TradeService, type PlaceOrderInput } from './trade-service.js';
import type { EngineSubmitRequest } from './matching-client.js';
import { carriedPlacementBody } from './placement-extras.js';
import type { Sql } from 'postgres';
import { forgetOcoIntentWithoutOrder, rememberOcoIntent } from './oco-intent.js';

export type OcoLeg = {
  readonly price?: string;
  readonly stopPrice: string;
};

export type PlaceWithOco = PlaceOrderInput & {
  oco?: boolean;
  takeProfit?: Amount | OcoLeg | string | null;
  stopLoss?: Amount | OcoLeg | string | null;
};

function clientKey(rec: Readonly<Record<string, unknown>>): string | null {
  return typeof rec.clientOrderId === 'string' && rec.clientOrderId.length > 0 ? rec.clientOrderId : null;
}

function refuseIeee(field: string): never {
  throw new TradeError(`${field} is a JSON number — decimal string required`, 'trade.ieee_money');
}

function asLeg(raw: unknown): OcoLeg | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') refuseIeee('stopPrice');
  if (typeof raw === 'string') {
    const stopPrice = raw.trim();
    return stopPrice.length > 0 ? { stopPrice } : null;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.stopPrice === 'number' || typeof rec.price === 'number') refuseIeee('stopPrice');
  const stop = typeof rec.stopPrice === 'string' ? rec.stopPrice : typeof rec.price === 'string' ? rec.price : '';
  if (stop.length === 0) return null;
  const leg: OcoLeg = { stopPrice: stop };
  if (typeof rec.price === 'string' && rec.price.length > 0) return { ...leg, price: rec.price };
  return leg;
}

function triggerOf(raw: unknown): Amount | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'bigint') return raw <= ZERO ? null : (raw as Amount);
  const leg = asLeg(raw);
  if (!leg) return null;
  try {
    const qty = parseAmount(leg.stopPrice);
    if (qty <= ZERO) return null;
    return qty;
  } catch {
    return null;
  }
}

function wantsOco(rec: { readonly oco?: boolean; readonly takeProfit?: unknown; readonly stopLoss?: unknown }): boolean {
  return rec.oco === true || rec.takeProfit !== undefined || rec.stopLoss !== undefined;
}

export function readOcoFromBody(rec: Readonly<Record<string, unknown>>): { takeProfit: OcoLeg; stopLoss: OcoLeg } | null {
  if (rec.bracket === true) return null;
  if (rec.takeProfit == null && rec.stopLoss == null && rec.oco == null) return null;
  if (!clientKey(rec)) {
    throw new TradeError('clientOrderId is required (1–64 chars) so a retry cannot open a second hold', 'trade.client_order_id_required');
  }
  return {
    takeProfit: asLeg(rec.takeProfit) ?? { stopPrice: '' },
    stopLoss: asLeg(rec.stopLoss) ?? { stopPrice: '' },
  };
}

export function bindOco(input: PlaceOrderInput): PlaceWithOco {
  const extra = input as PlaceWithOco;
  if (wantsOco(extra)) return extra;
  const body = carriedPlacementBody(extra);
  const stashed = body === null ? null : readOcoFromBody(body);
  if (!stashed) return extra;
  return { ...extra, oco: true, takeProfit: stashed.takeProfit, stopLoss: stashed.stopLoss };
}

function takeProfitRefuse(takeProfit: Amount | null): TradeError | null {
  if (takeProfit !== null) return null;
  return new TradeError('an OCO take-profit is missing; trade does not invent a trigger', 'trade.missing_oco_trigger');
}

function stopLossRefuse(stopLoss: Amount | null): TradeError | null {
  if (stopLoss !== null) return null;
  return new TradeError('an OCO stop-loss is missing; trade does not invent a trigger', 'trade.missing_oco_trigger');
}

function stopLimitOf(raw: unknown): Amount | null {
  const leg = asLeg(raw);
  if (!leg || leg.price === undefined) return null;
  try {
    const limit = parseAmount(leg.price);
    return limit > ZERO ? limit : null;
  } catch {
    return null;
  }
}

function buyHoldPrice(takeProfit: Amount, stopTrigger: Amount, stopLimit: Amount | null): Amount {
  if (stopLimit === null) {
    throw new TradeError(
      'a buy OCO needs a stop-loss limit price (stopLoss.price): the single hold is sized at the worst price the stop may pay',
      'trade.oco_stop_limit_required',
    );
  }
  if (takeProfit >= stopTrigger || stopLimit < stopTrigger) {
    throw new TradeError(
      'a buy OCO needs take-profit below the stop trigger, and the stop-loss limit at or above it',
      'trade.oco_price_order',
    );
  }
  return stopLimit;
}

export function withOcoPlace(Base: typeof TradeService): typeof TradeService {
  return class OcoPlace extends Base {
    override async placeOrder(principal: Principal, input: PlaceOrderInput): ReturnType<TradeService['placeOrder']> {
      const bound = bindOco(input);
      if (!wantsOco(bound)) return super.placeOrder(principal, bound);
      const missingTp = takeProfitRefuse(triggerOf(bound.takeProfit));
      if (missingTp) throw missingTp;
      const missingSl = stopLossRefuse(triggerOf(bound.stopLoss));
      if (missingSl) throw missingSl;
      const tp = triggerOf(bound.takeProfit)!;
      const sl = triggerOf(bound.stopLoss)!;
      const placed =
        bound.side === 'buy'
          ? (() => {
              if (bound.type !== 'limit') {
                throw new TradeError(
                  'a buy OCO must be a limit order: its hold is sized at the stop-loss limit',
                  'trade.order_type_unsupported',
                );
              }
              return { ...bound, price: buyHoldPrice(tp, sl, stopLimitOf(bound.stopLoss)) };
            })()
          : bound;
      const host = this as unknown as { sql: Sql; requireMarket: (input: PlaceOrderInput) => Promise<{ id: string }> };
      const market = await host.requireMarket(placed);
      await rememberOcoIntent(
        host.sql,
        principal.userId,
        market.id,
        placed,
        tp,
        sl,
        bound.side === 'buy' ? stopLimitOf(bound.stopLoss) : null,
      );
      try {
        return await super.placeOrder(principal, placed);
      } catch (err) {
        await forgetOcoIntentWithoutOrder(host.sql, principal.userId, market.id, placed).catch(() => undefined);
        throw err;
      }
    }

    override toEngineRequest(...args: unknown[]): ReturnType<TradeService['toEngineRequest']> {
      const req = super.toEngineRequest(...(args as Parameters<TradeService['toEngineRequest']>));
      const extra = args[2] as PlaceWithOco | undefined;
      if (!extra || !wantsOco(extra)) return req;
      const takeProfit = triggerOf(extra.takeProfit);
      const stopLoss = triggerOf(extra.stopLoss);
      const stopLossLimit = extra.side === 'buy' ? stopLimitOf(extra.stopLoss) : null;
      return {
        ...req,
        oco: true,
        takeProfit: takeProfit == null ? null : formatAmount(takeProfit),
        stopLoss: stopLoss == null ? null : formatAmount(stopLoss),
        ...(stopLossLimit === null ? {} : { stopLossLimit: formatAmount(stopLossLimit) }),
      } as EngineSubmitRequest;
    }
  };
}
