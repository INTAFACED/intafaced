/** How this room writes figures. What it adds up itself is only drawn. */
import { dayDate, dayHeading } from '../../../shared/time';
import { CENT } from '../../base/cents.ts';
import { noStopStatus } from '../../base/stop-words.ts';
import type { Missing } from '../../night/answer';
import { HOUR, ONE, abs, parse, type Amount, type Dec, type Time } from '../../night/sums';
import { clockOf, num, pct } from '../../night/words';

const HUNDRED = parse('100');
/** Always so many places: a figure that moves keeps its width. */
function fixed(a: Amount, places: number): string {
  const [whole = '', part = ''] = num(a, places).split('.');
  return places === 0 ? whole : `${whole}.${part.padEnd(places, '0')}`;
}

/** "$392,527", "$8.25", and with `plus` "+$5,791". Cents below a hundred and when echoing the cost in the answer. */
export function cash(x: Dec, plus = false, precision?: 'cents'): string {
  const a = parse(x);
  const size = abs(a);

  const sign = a < 0n ? '−' : plus && a > 0n ? '+' : '';
  if (a !== 0n && size < CENT) return `${sign}<$0.01`;
  return `${sign}$${fixed(size, precision === 'cents' || (a !== 0n && size < HUNDRED) ? 2 : 0)}`;
}
/** "+1.23%" */
export function change(x: Dec | null): string {
  if (x === null) return '—';
  const a = parse(x);
  return `${a > 0n ? '+' : ''}${fixed(a * 100n, 2)}%`;
}
/** How far away: "9.9%", "1,107%". */
export function way(x: Dec | null): string {
  if (x === null) return '—';
  const a = parse(x);
  return pct(a, a < ONE ? 1 : 0);
}
/** Seven significant figures keep small prices legible. Never round a whole digit away. */
export function price(x: Dec | null): string {
  if (x === null) return '—';
  const amount = parse(x);
  const digits = String(abs(amount)).length - String(ONE).length + 1;
  return num(amount, Math.min(18, Math.max(0, 7 - digits)));
}
export const quantity = (x: Dec): string => num(parse(x), 18);
export type Tone = 'up' | 'dn' | 'q';
export const tone = (x: Dec | null): Tone => (x === null || parse(x) === 0n ? 'q' : x.startsWith('-') ? 'dn' : 'up');
export const minus = (x: Dec): Dec => (x.startsWith('-') ? x.slice(1) : x === '0' ? x : `-${x}`);

export const hh = clockOf;
/** "13 Nov", also in January. */
export const dayOf = (at: Time): string => dayDate(at, undefined, at);
export const longDayOf = (at: Time): string => dayHeading(at, undefined, at);
/** "03:00–04:00" */
export function hourOf(at: Time): string {
  const from = at - (at % HOUR);
  return `${hh(from)}–${hh(from + HOUR)}`;
}
const STOP: Partial<Record<Missing, string>> = {
  'late stop': 'Too late',
  'limit stop': 'Limit only',
  'unsure stop': 'Uncertain',
  'small stop': 'Partial',
};
export const stopWord = (what: Missing, side?: 'long' | 'short'): string =>
  what === 'no stop' ? noStopStatus(side) : (STOP[what] ?? 'Check');
/** "0x1158…1aa5" */
export const mask = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;
