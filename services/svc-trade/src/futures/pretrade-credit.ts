import type { Principal } from '@intafaced/auth';
import {
  checkPreTradeCreditDimensions,
  markPreTradeCreditInstalled,
  readOwnerPreTradeCredit,
  type PreTradeCreditCheck,
} from './pretrade-limits.js';
import { TradeError, type TradeErrorCode } from '../spot/types.js';
import { TradeService, type PlaceOrderInput } from '../spot/trade-service.js';
import { FuturesError, PositionService, type OpenPositionInput } from './position-service.js';

export {
  MAX_LOSS_UNSET,
  MAX_ORDER_UNSET,
  MAX_POSITION_UNSET,
  checkPreTradeCreditDimensions,
  readOwnerPreTradeCredit,
  type PreTradeCreditCheck,
  type PreTradeCreditDimensions,
  type PreTradeCreditRefuseCode,
} from './pretrade-limits.js';

function refusePlace(check: Extract<PreTradeCreditCheck, { ok: false }>): never {
  throw new TradeError(check.reason, check.code as TradeErrorCode);
}

function refuseOpen(check: Extract<PreTradeCreditCheck, { ok: false }>): never {
  throw new FuturesError(check.reason, check.code, 400);
}

export function withPreTradeCreditPlace(Base: typeof TradeService): typeof TradeService {
  return class PreTradeCreditPlace extends Base {
    override async placeOrder(principal: Principal, input: PlaceOrderInput): ReturnType<TradeService['placeOrder']> {
      const tagged = input as PlaceOrderInput & { reduceOnly?: boolean; closePosition?: boolean };
      if (tagged.reduceOnly !== true && tagged.closePosition !== true) {
        const check = checkPreTradeCreditDimensions(readOwnerPreTradeCredit());
        if (!check.ok) refusePlace(check);
      }
      return super.placeOrder(principal, input);
    }
  };
}

export function withPreTradeCreditOpen(Base: typeof PositionService): typeof PositionService {
  return class PreTradeCreditOpen extends Base {
    override async open(input: OpenPositionInput, principal?: Principal): ReturnType<PositionService['open']> {
      const check = checkPreTradeCreditDimensions(readOwnerPreTradeCredit());
      if (!check.ok) refuseOpen(check);
      return super.open(input, principal);
    }
  };
}

export function installPreTradeCredit(): void {
  markPreTradeCreditInstalled();
}

installPreTradeCredit();
