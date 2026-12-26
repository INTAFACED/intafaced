import { formatAmount, parseAmount } from '@intafaced/money-math';

export function nearestStep(value: string, step: string, how: 'down' | 'near'): string {
  const units = parseAmount(value.trim());
  const size = parseAmount(step.trim());
  if (size <= 0n) return value;
  const steps = how === 'down' ? units / size : (units + size / 2n) / size;
  return formatAmount((steps > 0n ? steps : 1n) * size);
}
