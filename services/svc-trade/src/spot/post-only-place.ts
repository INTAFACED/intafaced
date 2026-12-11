import type { Principal } from '@intafaced/auth';
import { TradeError } from './types.js';
import { TradeService, type PlaceOrderInput } from './trade-service.js';
import { carriedPlacementBody } from './placement-extras.js';

type PlaceWithPo = PlaceOrderInput & { postOnly?: boolean; price?: unknown };

function stashedFor(body: Readonly<Record<string, unknown>> | null): boolean {
  return body !== null && (body.postOnly === true || body.timeInForce === 'PO' || body.tif === 'PO');
}

export function bindPostOnly(input: PlaceOrderInput): PlaceWithPo {
  const extra = input as PlaceWithPo;
  if (extra.tif === 'PO' || extra.postOnly === true) {
    return { ...extra, tif: 'PO' };
  }
  if (!stashedFor(carriedPlacementBody(extra))) return extra;
  return { ...extra, tif: 'PO' };
}

export function withPostOnlyPlace(Base: typeof TradeService): typeof TradeService {
  return class PostOnlyPlace extends Base {
    override async placeOrder(principal: Principal, input: PlaceOrderInput): ReturnType<TradeService['placeOrder']> {
      const bound = bindPostOnly(input);
      if (bound.tif === 'PO' && (bound.type === 'market' || bound.price == null)) {
        throw new TradeError('post-only requires a limit price; trade does not invent one', 'trade.invalid_tif');
      }
      return super.placeOrder(principal, bound);
    }

    override toEngineRequest(...args: unknown[]): ReturnType<TradeService['toEngineRequest']> {
      const req = super.toEngineRequest(...(args as Parameters<TradeService['toEngineRequest']>));
      const input = args[2] as PlaceWithPo | undefined;
      if (req.tif === 'PO' || input?.tif === 'PO' || input?.postOnly === true) {
        return { ...req, tif: 'PO' };
      }
      return req;
    }
  };
}
