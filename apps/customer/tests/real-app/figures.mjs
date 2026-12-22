import { fromUnits, toUnits } from './stack.mjs';

// How a walk compares a figure somebody reads on a screen with the exact one from the exchange, our services or the ledger.

/**
 * The one figure in a text a person sees: "60,010.50 USDC", "−$12.30", "10x". `value` is null when the text holds no figure
 * ("not known", "none"). Two figures in one text, or one cut to "60K", can't be compared, so they are refused.
 */
export function figureOf(text) {
  const said = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const numbers = said.replace(/(\d)[,  '’](?=\d{3}(?!\d))/g, '$1').match(/[-−–]?\s?[$€]?\s?\d+(?:\.\d+)?(?:\s?[KMB]\b)?/g) ?? [];
  if (numbers.length > 1) throw new Error(`"${said}" holds ${numbers.length} figures: mark each one by itself`);
  if (numbers.length === 0) return { text: said, value: null, digits: 0 };
  if (/[KMB]$/.test(numbers[0])) throw new Error(`"${said}" is cut short: this place needs the figure itself`);
  const value = numbers[0].replace(/[−–]/, '-').replace(/[\s$€]/g, '');
  return { text: said, value, digits: value.split('.')[1]?.length ?? 0 };
}

/** Several shown figures as one, for a front that shows a sum in its parts. One unknown part makes the sum unknown. */
export function sumOf(figures) {
  const text = figures.map((f) => f.text).join(' + ');
  if (figures.some((f) => f.value === null)) return { text, value: null, digits: 0 };
  const value = fromUnits(figures.reduce((sum, f) => sum + toUnits(f.value), 0n));
  return { text, value, digits: Math.max(...figures.map((f) => f.digits)) };
}

const decimalsOf = (exact) => (exact.split('.')[1] ?? '').replace(/0+$/, '').length;

/**
 * Why a shown figure isn't `exact`, or null when it is. It may be rounded either way at its last digit, never beyond, and it
 * shows at least `atLeast` decimals unless the exact figure has fewer. `atLeast: 'all'` allows no rounding.
 */
export function differs(figure, exact, atLeast = 2) {
  if (figure.value === null) return `the screen says "${figure.text}" where the figure is ${exact}`;
  const off = toUnits(figure.value) - toUnits(exact);
  const gap = off < 0n ? -off : off;
  const need = atLeast === 'all' ? decimalsOf(exact) : Math.min(atLeast, decimalsOf(exact));
  if (figure.digits < need) return `the screen shows ${figure.value} with ${figure.digits} decimals, and ${exact} needs ${need}`;
  const allowed = atLeast === 'all' ? 0n : 10n ** BigInt(18 - figure.digits) - 1n;
  return gap > allowed ? `the screen shows ${figure.value}, and it is ${exact}` : null;
}
