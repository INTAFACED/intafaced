import {
  SAFE_MONEY_NAMESPACE,
  safeMoneyPreferenceValueSchema,
  type SafeMoneyPreferenceValue,
} from '@intafaced/contracts/safe-money-preferences';
import { PREFERENCES_VALUE_INVALID } from './preference-codes.js';

export { SAFE_MONEY_NAMESPACE };
export type { SafeMoneyPreferenceValue };

export function parseSafeMoney(value: unknown): SafeMoneyPreferenceValue {
  const parsed = safeMoneyPreferenceValueSchema.safeParse(value);
  if (!parsed.success) {
    throw Object.assign(new Error(PREFERENCES_VALUE_INVALID), { code: PREFERENCES_VALUE_INVALID });
  }
  return parsed.data;
}
