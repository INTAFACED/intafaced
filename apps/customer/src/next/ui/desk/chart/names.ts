/** What a chart can be set to, by name, and what changed between two settings, for the line Undo says and the desk's own list of steps. */
import type { Used } from '@intafaced/conditions/study-kinds';
import type { ChartChoice } from './Chart.tsx';
import type { Kind } from './scale.ts';
import type { Style } from './stage.ts';
import type { Interval } from './steps.ts';
import { nameOf as known } from './studies.ts';
import { kindOf, toolOf, type Drawings } from './drawings.ts';
import { FIRST } from './first.ts';

export const STYLES: readonly [Style, string, string][] = [
  ['candles', 'Candles', 'M6 3v4m0 8v6M3 7h6v8H3zM17 3v8m0 7v3m-3-10h6v7h-6z'],
  ['hollow', 'Hollow candles', 'M6 3v4m0 8v6M3 7h6v8H3zM17 5v14M14 8h6v8h-6z'],
  ['bars', 'Bars', 'M7 4v16M3 8h4M7 16h4M17 3v15M13 13h4M17 6h4'],
  ['line', 'Line', 'M2 18l7-9 4 4 9-9'],
  ['area', 'Area', 'M2 14l7-7 4 4 9-7v16H2z'],
  ['heikin', 'Heikin-Ashi', 'M5 6v12M2 9h6v6H2zM12 4v13M9 7h6v7H9zM19 2v12M16 5h6v6h-6z'],
];
export const SCALES: readonly [Kind, string][] = [
  ['linear', 'Linear'],
  ['log', 'Logarithmic'],
  ['percent', 'Percent'],
];
export const PROFILES = { screen: 'Visible range', days: 'Daily', sessions: 'Asia, London, New York' } as const;
export const label = (iv: Interval): string => (/[dw]$/.test(iv) ? iv.toUpperCase() : iv);

/** A chart that never had one hasn't loaded their names. */
const nameOf = (u: Used): string => known(u) || u.id.toUpperCase();
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b),
  named = (all: readonly (readonly [string, string, ...unknown[]])[], id: string): string => all.find(([x]) => x === id)?.[1] ?? id,
  base = (market: string): string => market.split(':').pop()!.split('-')[0]!;
function many(all: readonly string[], what: string, does: string): string[] {
  return all.length > 2 ? [`${all.length} ${what} ${does}`] : all.map((one) => `${one} ${does}`);
}
/** Only the numbers or the colour of what stood there already. */
export function tuned(before: unknown, after: unknown): boolean {
  const bare = (x: unknown): object => {
    const all = { ...FIRST, ...(x as Partial<ChartChoice> | undefined) };
    return { ...all, studies: all.studies.map((u) => [u.key, u.id, u.hidden]) };
  };
  return same(bare(before), bare(after));
}
/** "MACD removed", "15m → 1h". Empty: nothing of it changed. */
export function changed(before: unknown, after: unknown): string {
  const a = { ...FIRST, ...(before as Partial<ChartChoice> | undefined) },
    b = { ...FIRST, ...(after as Partial<ChartChoice> | undefined) },
    lacks = (all: readonly Used[], u: Used): boolean => !all.some((x) => x.key === u.key),
    kept = b.studies.flatMap((u) => {
      const was = a.studies.find((x) => x.key === u.key);
      return was && !same(was, u) ? [[was, u] as const] : [];
    });
  const says = [
    ...(a.step === b.step ? [] : [`${label(a.step)} → ${label(b.step)}`]),
    ...many(b.studies.filter((u) => lacks(a.studies, u)).map(nameOf), 'indicators', 'added'),
    ...many(a.studies.filter((u) => lacks(b.studies, u)).map(nameOf), 'indicators', 'removed'),
    ...many(
      kept.map(([was, u]) => (nameOf(was) === nameOf(u) ? nameOf(u) : `${nameOf(was)} → ${nameOf(u)}`)),
      'indicators',
      'changed',
    ),
    ...many(b.vs.filter((m) => !a.vs.includes(m)).map(base), 'comparisons', 'added'),
    ...many(a.vs.filter((m) => !b.vs.includes(m)).map(base), 'comparisons', 'removed'),
    ...(a.style === b.style ? [] : [named(STYLES, b.style)]),
    ...(a.scale === b.scale ? [] : [`${named(SCALES, b.scale)} scale`]),
    ...(a.profile === b.profile ? [] : [b.profile ? `Volume profile · ${PROFILES[b.profile]}` : 'Volume profile removed']),
  ];
  if (!says.length && !same(a.studies, b.studies)) says.push('Indicators in another order');
  return says.join(', ');
}
/** "Trend line removed", "3 drawings back". */
export function drawn(before: Drawings, after: Drawings, way: 'back' | 'ahead'): string {
  const name = (d: Drawings[number]): string => d.words || (toolOf(kindOf(d))?.name ?? 'Drawing'),
    came = after.filter((d) => !before.some((x) => x.id === d.id)),
    gone = before.filter((d) => !after.some((x) => x.id === d.id)),
    other = after.filter((d) => {
      const was = before.find((x) => x.id === d.id);
      return was && !same(was, d);
    });
  return [
    ...many(came.map(name), 'drawings', 'back'),
    ...many(gone.map(name), 'drawings', 'removed'),
    ...many(other.map(name), 'drawings', way === 'back' ? 'as before' : 'changed again'),
  ].join(', ');
}
