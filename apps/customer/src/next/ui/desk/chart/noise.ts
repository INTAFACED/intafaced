/** How far a market normally goes, counted from its own finished candles and from nothing else. */
import type { Candle, Step, Time } from '../../../plug.ts';
import { closes } from './steps.ts';

export type Within = '4h' | '1d' | '1w';
export const WITHIN: Record<Within, { step: Step; last: number; unit: string; open: string }> = {
  '4h': { step: '4h', last: 180, unit: '4-hour candle', open: '4-hour open' },
  '1d': { step: '1d', last: 90, unit: 'day', open: 'daily open' },
  '1w': { step: '1w', last: 52, unit: 'week', open: 'weekly open' },
};
const finished = (list: readonly Candle[], within: Within, now: Time): readonly Candle[] =>
  list.filter((c) => c.o > 0 && closes(c.t, within) <= now).slice(-WITHIN[within].last);

/** On how many of the last days it went at least `share` below (or above) where the day began. */
export function reached(
  list: readonly Candle[],
  within: Within,
  way: 'down' | 'up',
  share: number,
  now: Time,
): { hits: number; of: number } {
  const all = finished(list, within, now);
  return { hits: all.filter((c) => (way === 'down' ? 1 - c.l / c.o : c.h / c.o - 1) >= share).length, of: all.length };
}
/** The band that half of those days stayed in, on each side, as a share. Null with fewer than twenty to count. */
export function normal(list: readonly Candle[], within: Within, now: Time): { up: number; down: number } | null {
  const all = finished(list, within, now);
  if (all.length < 20) return null;
  const middle = (x: number[]) => {
    x.sort((a, b) => a - b);
    const k = (x.length - 1) / 2;
    return ((x[Math.floor(k)] as number) + (x[Math.ceil(k)] as number)) / 2;
  };
  return { up: middle(all.map((c) => c.h / c.o - 1)), down: middle(all.map((c) => 1 - c.l / c.o)) };
}
/** "BTC fell this far from the daily open on 41 of the last 90 days". `far`: how far that is, where nothing beside these words shows it. */
export function noiseWords(name: string, within: Within, way: 'down' | 'up', n: { hits: number; of: number }, far = 'this far'): string {
  const w = WITHIN[within],
    moved = way === 'down' ? 'fell' : 'rose',
    action = `${moved} ${far} from the ${w.open}`;
  if (n.of === 1) return `${name} ${n.hits ? action : `never ${action}`} in the last ${w.unit}`;
  if (!n.hits) return `${name} never ${action} in the last ${n.of} ${w.unit}s`;
  return `${name} ${action} ${within === '1d' ? 'on' : 'in'} ${n.hits} of the last ${n.of} ${w.unit}s`;
}
