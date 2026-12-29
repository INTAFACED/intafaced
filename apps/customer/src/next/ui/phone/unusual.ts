/** What of the markets isn't like any other day, reckoned in one place: the page of Markets and the way around show the same lines in the same order. */
import { dayOf } from '../../base/day.ts';
import { isZero, toPixel } from '../../base/dec.ts';
import { short } from '../../base/format.ts';
import type { Dec, Quote } from '../../plug.ts';
import type { Asset, Board, Figures } from '../../plug/markets.ts';

/** How a line says that its day is not like any other. */
export const timesOf = (f: Figures | undefined): string => (f?.times ? `${Number(f.times).toFixed(1)}× a usual day` : '');
/** What went furthest against its own usual day first, among what is really traded. */
export const unusualFirst = (all: readonly Asset[], board: Board | null): Asset[] =>
  all
    .filter((a) => board?.rows[a.id]?.counts && Number(board.rows[a.id]!.times ?? 0) > 0)
    .sort((a, b) => Number(board!.rows[b.id]!.times) - Number(board!.rows[a.id]!.times));
/** So many moved at least twice as far as usual. */
export const oddOf = (board: Board | null): number =>
  Object.values(board?.rows ?? {}).filter((f) => f.counts && f.day !== null && Number(f.times ?? 0) >= 2).length;
/** How far it went today. */
export const dayMove = (quotes: Readonly<Record<string, Quote>> | null | undefined, a: Asset): Dec | null | undefined =>
  dayOf(quotes?.[a.main]).move;
/** The three that went furthest, up or down, among what is really traded. `went`: how far one did. */
export const furthest = (all: readonly Asset[], board: Board | null, went: (a: Asset, f: Figures) => Dec | null | undefined): string[] =>
  all
    .flatMap((a) => {
      const f = board?.rows[a.id],
        c = f && went(a, f);
      return f && toPixel(f.volume ?? '0') > 2e6 && c ? [[a.id, Math.abs(Number(c))] as const] : [];
    })
    .sort((x, y) => y[1] - x[1])
    .slice(0, 3)
    .map(([id]) => id);

/** A small phone has room for fewer letters. */
const ROOMY = innerWidth > 380 ? 7 : 5;
/**
 * Beside its short name stands what the list is ordered by, so nobody wonders why a line is where it is. `wide`: how many letters stand before
 * that. `longer`: it stands beside what the market did in a week or a month, so it says that it is about today.
 */
export const saysOf = (f: Figures | undefined, busy: boolean, wide: number, longer = false): string => {
  if (!f) return '';
  if (busy) return isZero(f.volume ?? '0') ? '' : `$${short(f.volume!)}${wide > ROOMY ? '' : ' traded'}`;
  if (longer && f.times) return `${Number(f.times).toFixed(1)}× ${wide > ROOMY ? 'today' : 'usual today'}`;
  return wide > ROOMY ? timesOf(f).replace(' a usual day', ' usual') : timesOf(f);
};
