import { formatUnits } from '../../protocol';

const DIGITS = /^(0|[1-9][0-9]*)$/;
const DECIMAL = /^([0-9]+)(?:\.([0-9]+))?$/;

function contractDecimals(amount: string, units: string): number | null {
  const parts = DECIMAL.exec(amount);
  if (!parts || !DIGITS.test(units)) return null;
  const whole = parts[1]!;
  const fraction = (parts[2] ?? '').replace(/0+$/, '');
  const target = BigInt(units);
  for (let decimals = fraction.length; decimals <= 18; decimals += 1) {
    if (BigInt(whole + fraction.padEnd(decimals, '0')) === target) return decimals;
  }
  return null;
}

export function contractFigure(units: string, order: { amount: string; contract: { units: string } | null }): string | null {
  if (!order.contract || !DIGITS.test(units)) return null;
  const decimals = contractDecimals(order.amount, order.contract.units);
  return decimals === null ? null : formatUnits(BigInt(units), decimals, decimals);
}
