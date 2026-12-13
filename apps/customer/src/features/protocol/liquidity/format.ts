import { formatUnits } from 'viem';

export function amountText(raw: string | bigint, decimals: number, places = 6): string {
  const negative = BigInt(raw) < 0n;
  const whole = formatUnits(negative ? -BigInt(raw) : BigInt(raw), decimals);
  const [int, frac = ''] = whole.split('.');
  const cut = frac.slice(0, places).replace(/0+$/, '');
  return `${negative ? '-' : ''}${int}${cut ? `.${cut}` : ''}`;
}

export function bpsPercent(bps: number): string {
  const sign = bps < 0 ? '-' : '';
  const n = Math.abs(bps);
  return `${sign}${Math.trunc(n / 100)}.${String(n % 100).padStart(2, '0')}`;
}

export function percentToBps(text: string): number | null {
  const m = /^(\d{1,5})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

export function toUnits(text: string, decimals: number): bigint | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!m || (m[2] ?? '').length > decimals) return null;
  const units = BigInt(m[1]!) * 10n ** BigInt(decimals) + BigInt((m[2] ?? '').padEnd(decimals, '0') || '0');
  return units > 0n ? units : null;
}

export function priceText(amount0: bigint, decimals0: number, amount1: bigint, decimals1: number, places = 6): string {
  if (amount0 === 0n) return '0';
  const scaled = (amount1 * 10n ** BigInt(decimals0) * 10n ** BigInt(places)) / (amount0 * 10n ** BigInt(decimals1));
  return amountText(scaled, places, places);
}
