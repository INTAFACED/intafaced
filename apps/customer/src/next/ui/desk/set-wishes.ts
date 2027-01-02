/** "Save indicators as breakout", "put breakout on the chart": indicators under a name, on any chart (`chart/chart-sets.ts`). */
import type { Place } from '../../base/command';
import { called, isOn, MOST, nameOf, ownIn, pressed, saved, setsOf, words } from './chart/chart-sets';
import { place, type Wishes } from './wishes';

const KEEP =
    /^save (?:my |the |this |these |all )*(?:indicators?|studies|chart template|template|indicator set|set)(?: (?:template|set|setup|on (?:this|the) chart))?(?: (?:as|called|named) (?:a set )?(.+))?$/,
  PUT =
    /^(?:(?:put|add|apply|load|use|show|open)(?: (?:my|the))? )?(.+?)(?: (?:set|template|indicators))?(?: (?:on|to) (?:this |the |my )?chart)?$/;

export function setWish(w: Wishes, text: string): Place | null {
  const keep = KEEP.exec(text),
    all = setsOf(w.sets.read()),
    kept = keep ? null : called(all, PUT.exec(text)?.[1] ?? '');
  if (!keep && !kept) return null;
  const at = w.chart(),
    none = at ? undefined : 'No chart stands on this desk.';
  if (kept)
    return place(
      'wish-set',
      ownIn(kept) ? `Add ${kept.name}` : `Put “${kept.name}” on the chart`,
      [ownIn(kept)?.text ?? words(kept), at?.name].filter(Boolean).join(' · '),
      () => {
        const now = w.chart();
        w.done();
        if (now) w.store.set1(now.id, { chosen: { ...now.set, studies: pressed(kept, now.set.studies) } }, kept.name);
      },
      none ?? (ownIn(kept) && isOn(kept, at!.set.studies) ? `${kept.name} is already on this chart.` : undefined),
    );
  const name = nameOf(keep?.[1] ?? ''),
    was = called(all, name);
  /** Why it can't be saved now. */
  const stops =
    none ??
    (!at?.set.studies.length
      ? 'No indicator stands on this chart.'
      : !name
        ? 'Give it a name: save indicators as breakout'
        : !was && all.length >= MOST
          ? `You have ${MOST} sets. Remove one first.`
          : undefined);
  return place(
    'wish-save-set',
    name ? `${was ? 'Replace' : 'Save'} the set “${name}”` : 'Save these indicators as a set',
    at ? `${words(at.set) || 'For any chart'} · ${at.name}` : '',
    () => {
      const now = w.chart();
      w.done();
      if (now?.set.studies.length) w.sets.keep(saved(w.sets.read(), name, now.set.studies));
    },
    stops,
  );
}
