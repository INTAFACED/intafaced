import type { Principal } from '@intafaced/auth';
import { TradeError } from './types.js';
import { TradeService, type PlaceOrderInput } from './trade-service.js';
import { carriedPlacementBody } from './placement-extras.js';

type PlaceWithAon = PlaceOrderInput & {
  aon?: boolean | null;
  iceberg?: boolean;
  displayQty?: unknown;
};

function wantsAon(rec: Record<string, unknown>): boolean {
  return rec.aon !== undefined;
}

function wantsIceberg(rec: { readonly iceberg?: boolean; readonly displayQty?: unknown }): boolean {
  return rec.iceberg === true || rec.displayQty !== undefined;
}

function readAon(order: { readonly aon?: boolean | null }): boolean {
  return order.aon === true;
}

function aonIcebergRefuse(aon: boolean, iceberg: boolean): TradeError | null {
  if (!aon || !iceberg) return null;
  return new TradeError('all-or-none cannot hide a stub behind a display; trade does not invent a fill', 'trade.aon_iceberg');
}

function stashedFor(body: Readonly<Record<string, unknown>> | null): { aon: boolean | null } | null {
  if (!body || !wantsAon(body)) return null;
  return { aon: body.aon === true ? true : body.aon == null ? null : Boolean(body.aon) };
}

export function bindAon(input: PlaceOrderInput): PlaceWithAon {
  const extra = input as PlaceWithAon;
  if (wantsAon(extra as unknown as Record<string, unknown>)) {
    return { ...extra, aon: extra.aon ?? null };
  }
  const hit = stashedFor(carriedPlacementBody(extra));
  if (!hit) return extra;
  return { ...extra, aon: hit.aon };
}

export function withAonPlace(Base: typeof TradeService): typeof TradeService {
  return class AonPlace extends Base {
    override async placeOrder(principal: Principal, input: PlaceOrderInput): ReturnType<TradeService['placeOrder']> {
      const bound = bindAon(input);
      if (readAon(bound)) {
        const refuse = aonIcebergRefuse(true, wantsIceberg(bound));
        if (refuse) throw refuse;
      }
      return super.placeOrder(principal, bound);
    }

    override toEngineRequest(...args: unknown[]): ReturnType<TradeService['toEngineRequest']> {
      const req = super.toEngineRequest(...(args as Parameters<TradeService['toEngineRequest']>));
      const input = args[2] as PlaceWithAon | undefined;
      if (input && readAon(input)) {
        return { ...req, aon: true };
      }
      return req;
    }
  };
}
