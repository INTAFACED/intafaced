import { displayLocale, formatMoneyToParts } from '@intafaced/i18n';
import { toScaled } from '../components/amount-input-logic.js';

/**
 * Amounts as the app shows them: decimal strings in, text out, never a float (AGENTS.md floor 2). Comparisons go
 * through the kit's scaled bigints (components/amount-input-logic.ts), formatting through @intafaced/i18n.
 */

const DECIMAL = /^\d+(?:\.\d+)?$/;

/** A decimal string as a scaled bigint at `decimals` places; extra places are refused, not rounded. */
export function scaled(amount: string, decimals: number): bigint {
  if (!DECIMAL.test(amount)) throw new TypeError(`not a decimal amount: ${amount}`);
  if ((amount.split('.')[1] ?? '').length > decimals) throw new RangeError(`${amount} has more than ${decimals} decimal places`);
  return toScaled(amount, decimals);
}

/** '12480.5' at 2 places becomes { whole: '12,480', cents: '.50' } in the display locale; at 0 places, cents is ''. */
export function grouped(amount: string, decimals: number): { whole: string; cents: string } {
  const parts = formatMoneyToParts(amount, 'USDC', displayLocale(), {
    display: 'none',
    minFractionDigits: decimals,
    maxFractionDigits: decimals,
  });
  const join = (types: readonly string[]) =>
    parts
      .filter((p) => types.includes(p.type))
      .map((p) => p.value)
      .join('');
  return { whole: join(['minusSign', 'integer', 'group']), cents: join(['decimal', 'fraction']) };
}

/** The whole amount as text: '12,480.52'. */
export function amountText(amount: string, decimals: number): string {
  const { whole, cents } = grouped(amount, decimals);
  return whole + cents;
}

export type PadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'back';

/** One keypad press on the typed amount: digits append, '.' once, 'back' removes one; never more than `decimals` places. */
export function typeKey(typed: string, key: PadKey, decimals: number): string {
  if (key === 'back') return typed.length > 1 ? typed.slice(0, -1) : '0';
  if (key === '.') return decimals === 0 || typed.includes('.') ? typed : `${typed}.`;
  const part = typed.split('.')[1];
  if (part !== undefined && part.length >= decimals) return typed;
  return typed === '0' ? key : typed + key;
}
