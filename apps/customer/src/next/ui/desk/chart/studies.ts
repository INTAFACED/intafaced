/** What a chart needs of its studies before it can work one out. Who set up none never loads their arithmetic (`own-studies.ts`). */
import { money, short } from '../../../base/format.ts';
import type { Study, Used } from '@intafaced/conditions/study-kinds';
import type { Running } from '@intafaced/conditions/running';
import type { drawLane, drawTraces, spanOf } from './study-draw.ts';

export * from '@intafaced/conditions/study-kinds';
export { type Own, ownId, ownOf } from '@intafaced/conditions/own-id';

export interface Reads {
  studyOf(id: string): (Study & { readonly needs?: number }) | undefined;
  nameOf(u: Used): string;
  /** Works them out for one chart, whose newest candle alone moves. */
  running(): Running;
  readonly draw: { readonly traces: typeof drawTraces; readonly lane: typeof drawLane; readonly span: typeof spanOf };
}
let all: Reads | null = null;
const heard = new Set<() => void>();
/** Whether the studies can be worked out already. What does it comes with the first chart that has one. */
export const studyReads = {
  here: (): boolean => all !== null,
  watch(f: () => void): () => void {
    heard.add(f);
    return () => void heard.delete(f);
  },
  by(reads: Reads): void {
    all = reads;
    for (const f of heard) f();
  },
};
/** Only for what draws a chart, which waits until they are here. Whoever keeps, checks or names studies takes these from `own-studies.ts`. */
export const studyOf: Reads['studyOf'] = (id) => all?.studyOf(id);
export const nameOf: Reads['nameOf'] = (u) => all?.nameOf(u) ?? '';
/** What works them out on one chart. Null: nothing can be yet. */
export const runs = (): Running | null => all?.running() ?? null;
/** Draws one. Null: nothing can be worked out yet either. */
export const drawStudy = (): Reads['draw'] | null => all?.draw ?? null;

/** Three or four figures that count. */
export function loosely(v: number): string {
  if (!Number.isFinite(v)) return '–';
  const size = Math.abs(v),
    places = size >= 1000 ? 0 : size >= 100 ? 1 : size >= 1 ? 2 : size ? Math.min(8, 2 - Math.floor(Math.log10(size))) : 0;
  return money(v.toFixed(Math.max(places, 1)), { places });
}
/** What a line below the chart is worth, in words. Nobody knows of a written one whether it is a share or a volume, so there its size decides. */
export const figure = (s: Pick<Study, 'big'> & { readonly needs?: number }, v: number): string =>
  Number.isFinite(v) && (s.big || (s.needs !== undefined && Math.abs(v) >= 100_000)) ? short(Math.round(v).toFixed(0)) : loosely(v);
