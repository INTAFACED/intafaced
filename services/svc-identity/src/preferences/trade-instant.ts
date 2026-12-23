import {
  PERP_ONE_CLICK_NAMESPACE,
  TRADE_INSTANT_NAMESPACE,
  perpOneClickValueSchema,
  tradeInstantValueSchema,
  type PerpOneClickValue,
  type TradeInstantValue,
} from '@intafaced/contracts/trade-instant-preferences';
import { PREFERENCES_VALUE_INVALID } from './trade-views.js';

export { PERP_ONE_CLICK_NAMESPACE, TRADE_INSTANT_NAMESPACE };
export type { PerpOneClickValue, TradeInstantValue };

function agreed<T>(parsed: { success: true; data: T } | { success: false }): T {
  if (!parsed.success) throw Object.assign(new Error(PREFERENCES_VALUE_INVALID), { code: PREFERENCES_VALUE_INVALID });
  return parsed.data;
}

export const parseTradeInstant = (value: unknown): TradeInstantValue => agreed(tradeInstantValueSchema.safeParse(value));
export const parsePerpOneClick = (value: unknown): PerpOneClickValue => agreed(perpOneClickValueSchema.safeParse(value));
