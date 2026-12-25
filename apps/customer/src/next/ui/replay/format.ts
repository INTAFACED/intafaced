/**
 * Exact display formatting for ten-minute twin-future replay.
 * Every cent rounding uses exact 18-decimal bigint math from `base/dec.ts`.
 */
import { abs, cmp, round, toPixel } from '../../base/dec';
import type { Dec } from '../../plug';

/** Formats a decimal string with thousands separators and exact fixed decimals (no float rounding). */
export function fixedDec(value: Dec, decimals: number): string {
  const r = round(value, decimals, 'half-up');
  const negative = r.startsWith('-');
  const raw = negative ? r.slice(1) : r;
  const [whole = '0', frac = ''] = raw.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = decimals > 0 ? `${grouped}.${frac.padEnd(decimals, '0').slice(0, decimals)}` : grouped;
  return negative && body !== `0${decimals > 0 ? `.${'0'.repeat(decimals)}` : ''}` ? `−${body}` : body;
}

/** Exact dollar amount to the cent: "$4,297.50" or "−$452.50". */
export function usd(value: Dec): string {
  const s = fixedDec(value, 2);
  return s.startsWith('−') ? `−$${s.slice(1)}` : `$${s}`;
}

/** Exact signed dollar amount to the cent: "+$1,659.75", "−$42.10", "$0.00". */
export function signedUsd(value: Dec): string {
  const r = round(value, 2, 'half-up');
  const c = cmp(r, '0');
  if (c === 0) return '$0.00';
  const mag = fixedDec(abs(r), 2);
  return c > 0 ? `+$${mag}` : `−$${mag}`;
}

/** Formats a market price respecting its tick precision cleanly. */
export function px(value: Dec, tick?: Dec): string {
  const tickDec = tick ? (tick.split('.')[1]?.replace(/0+$/, '').length ?? 0) : null;
  const mag = Math.abs(toPixel(value));
  const fallback = mag >= 1000 ? 1 : mag >= 10 ? 2 : mag >= 1 ? 4 : 6;
  const decimals = tickDec !== null ? Math.min(tickDec, fallback) : fallback;
  return `$${fixedDec(value, decimals)}`;
}

/** Formats UTC HH:MM or HH:MM:SS for replay timestamps. */
export function utcClock(ms: number, withSeconds = false): string {
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  if (!withSeconds) return `${hh}:${mm}`;
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/** Tone class for signed dollar values without relying on colour alone. */
export function deltaTone(value: Dec): 'up' | 'down' | 'flat' {
  const r = round(value, 2, 'half-up');
  const c = cmp(r, '0');
  return c > 0 ? 'up' : c < 0 ? 'down' : 'flat';
}

export function coinOf(symbol: string): string {
  return symbol.replace(/-PERP$/, '');
}
