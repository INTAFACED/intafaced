import { TRADE_INSTANT_NAMESPACE, tradeInstantValueSchema, type TradeInstantValue } from '@intafaced/contracts/trade-instant-preferences';
import { PREFERENCES_VALUE_INVALID } from './trade-views.js';

export { TRADE_INSTANT_NAMESPACE };
export type { TradeInstantValue };

export function parseTradeInstant(value: unknown): TradeInstantValue {
  const parsed = tradeInstantValueSchema.safeParse(value);
  if (!parsed.success) {
    const error = new Error(PREFERENCES_VALUE_INVALID);
    (error as Error & { code: string }).code = PREFERENCES_VALUE_INVALID;
    throw error;
  }
  return parsed.data;
}
