import { numberFormatter } from '@intafaced/i18n/display';
const UNITS = [
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
  ['second', 1],
] as const;

export function timeLeft(seconds: number, locale: string): string {
  const s = Math.max(1, Math.ceil(seconds));
  let i = UNITS.findIndex(([, n]) => s >= n);
  if (i > 0 && Math.ceil(s / UNITS[i]![1]) * UNITS[i]![1] >= UNITS[i - 1]![1]) i -= 1;
  const [unit, size] = UNITS[i]!;
  return numberFormatter({ style: 'unit', unit, unitDisplay: 'long' }, locale).format(Math.ceil(s / size));
}
