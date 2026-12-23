/** Numbers and names inside sentences. */
import { abs, shortName, text, type Amount, type MarketId } from './sums';

export function round(a: Amount, places: number): Amount {
  const unit = 10n ** BigInt(18 - places);
  const half = unit / 2n;
  return a >= 0n ? ((a + half) / unit) * unit : -((-a + half) / unit) * unit;
}
const parts = (a: Amount, places: number): [whole: string, frac: string] => {
  const [whole = '0', frac = ''] = text(abs(round(a, places))).split('.');
  return [whole.replace(/\B(?=(\d{3})+(?!\d))/g, ','), frac];
};
/** "44,200", "0.25": no more digits than the number has, and at most `places`. */
export function num(a: Amount, places = 8): string {
  const [whole, frac] = parts(a, places);
  return `${a < 0n ? '−' : ''}${whole}${frac && `.${frac}`}`;
}
/** "214.30 USDC", always two places. */
export function money(a: Amount, name = 'USDC'): string {
  const [whole, frac] = parts(a, 2);
  return `${a < 0n ? '−' : ''}${whole}.${frac.padEnd(2, '0')} ${name}`;
}
/** "9.9%" out of 0.099 */
export const pct = (a: Amount, places = 1): string => `${num(round(a * 100n, places), places)}%`;
export const some = (k: number, one: string, more = `${one}s`): string => `${k} ${k === 1 ? one : more}`;
export const and = (x: readonly string[]): string => (x.length < 2 ? x.join('') : `${x.slice(0, -1).join(', ')} and ${x.at(-1)}`);

/** Coins that are bought outright have a number at the exchange, and that says nothing to anybody. */
const nameOf = (id: MarketId): string => (/^[@#]/.test(id) ? 'a coin' : shortName(id));
export function names(ids: readonly MarketId[]): string {
  const all = [...new Set(ids.map(nameOf))];
  return all.length > 4 ? `${all.slice(0, 3).join(', ')} and ${all.length - 3} more` : and(all);
}
/** "07:00", on the clock of this computer. */
export const clockOf = (at: number): string => {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
/** "8 h 2 min" */
export function long(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes} min`;
  return `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}
