/** The chart's studies. Their arithmetic is the one the alerts use too, so that an alert and the chart say the same number for a candle. */
import { money, short } from '../../../base/format.ts';
import { nameOf as ourName, studyOf as ours, type Study, type Used } from '@intafaced/conditions/studies';

export * from '@intafaced/conditions/studies';
export { type Own, ownId, ownOf } from '@intafaced/conditions/own-id';

type Read = (id: string) => (Study & { readonly needs?: number }) | undefined;
let own: Read | null = null;
const heard = new Set<() => void>();
/** Whether a line somebody wrote can be read already. What reads one comes with the first chart that has one (`own-studies.ts`). */
export const ownReads = {
  here: (): boolean => own !== null,
  watch(f: () => void): () => void {
    heard.add(f);
    return () => void heard.delete(f);
  },
  by(read: Read): void {
    own = read;
    for (const f of heard) f();
  },
};
/**
 * One of ours, or a line somebody wrote (`own-lines.feature.ts`). Only the charts know those: an alert and a scan ask the services, which don't. Whoever
 * keeps, checks or names studies takes this from `own-studies.ts`, where a written one is always known.
 */
export const studyOf: Read = (id) => ours(id) ?? own?.(id);
export const nameOf = (u: Used): string => own?.(u.id)?.name ?? ourName(u);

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
