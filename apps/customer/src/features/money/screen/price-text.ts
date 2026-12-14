import { dec, fmtAmount, fmtUsd, SCALE } from './deps';

const SMALLEST_USD = SCALE / 10_000n;

export function fmtCoinPrice(value: string): string {
  const parsed = dec(value);
  if (parsed !== null && parsed > 0n && parsed < SMALLEST_USD) return `$${fmtAmount(value, { places: 18 })}`;
  return fmtUsd(value);
}

export function marketName(symbol: string): string {
  return symbol.replace(/-(?=[^-]*$)/, '/');
}
