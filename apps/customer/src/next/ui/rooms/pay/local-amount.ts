/** An amount as somebody at a till types it. */
import { isZero } from '../../../base/dec.ts';

/**
 * "6.40", "6,40", "1,234.50", and in Brazil "1.234,50". Null: it isn't an amount with at most two decimals, or it could be two: "6.405" in Singapore is
 * nobody's six thousand.
 */
export function localAmount(typed: string, currency: string): string | null {
  const text = typed.replace(/\s/g, ''),
    // What stands between thousands there, and what before the decimals.
    [thousands, point] = currency === 'BRL' ? ['.', ','] : [',', '.'],
    parts = text.split(thousands),
    isGrouped = parts.length > 1 && /^\d{1,3}$/.test(parts[0]!) && parts.slice(1).every((one) => /^\d{3}(?:\D\d+)?$/.test(one)),
    plain = isGrouped ? parts.join('').replace(point, '.') : text.replace(',', '.');
  return /^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(plain) && !isZero(plain) ? plain : null;
}
