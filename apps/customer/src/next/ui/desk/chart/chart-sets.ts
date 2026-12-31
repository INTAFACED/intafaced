/**
 * Indicators under a name, such as "breakout": what somebody put on one chart and wants on another. They are kept beside the desks and follow the person
 * (`live/setup`). A chart holds its own copy, so a set that is changed or removed changes no chart.
 */
import { isRecord } from '@intafaced/contracts/guards';
import { chartSettings } from '../parts/scan-charts';
import { nameOf as wordsOf, type Used } from './studies';

export const KEY = 'chart-sets';
export const NAME_LENGTH = 40;
/** As many as somebody can still tell apart. */
export const MOST = 50;
export interface ChartSet {
  id: string;
  name: string;
  studies: readonly Used[];
}
export const nameOf = (typed: string): string => typed.replace(/\s+/g, ' ').trim().slice(0, NAME_LENGTH);

/** What can be read of it. One with an indicator that this version doesn't know isn't shown as a smaller one, and stays where it is kept. */
export function setsOf(raw: unknown): readonly ChartSet[] {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).flatMap((one: unknown): ChartSet[] => {
    if (!isRecord(one) || typeof one['id'] !== 'string' || typeof one['name'] !== 'string' || seen.has(one['id'])) return [];
    const name = nameOf(one['name']),
      studies = chartSettings([{ studies: one['studies'] }])?.[0]?.studies;
    if (!name || !studies?.length || !Array.isArray(one['studies']) || studies.length !== one['studies'].length) return [];
    seen.add(one['id']);
    return [{ id: one['id'], name, studies }];
  });
}
const look = (all: readonly Used[]): string => JSON.stringify(all.map(({ id, p, ink, hidden }) => [id, p, ink ?? null, !!hidden]));
export const alike = (a: readonly Used[], b: readonly Used[]): boolean => look(a) === look(b);
/** "RSI 14 · EMA 20" */
export const words = (one: Pick<ChartSet, 'studies'>): string => one.studies.map(wordsOf).join(' · ');

let made = 0;
/** For one chart: each indicator is a new one there, so that a change to it stays on that chart. */
export const onto = (one: Pick<ChartSet, 'studies'>): Used[] =>
  one.studies.map((study) => ({ ...study, key: `${study.id}${Date.now().toString(36)}s${made++}` }));

export const called = (all: readonly ChartSet[], name: string): ChartSet | undefined =>
  all.find((one) => one.name.toLowerCase() === nameOf(name).toLowerCase());
/** The list as it is kept, with this chart's indicators under a name. One of that name takes the new ones. */
export function saved(raw: unknown, name: string, studies: readonly Used[]): readonly unknown[] {
  const all: readonly unknown[] = Array.isArray(raw) ? raw : [],
    was = called(setsOf(all), name),
    next: ChartSet = {
      id: was?.id ?? `set-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      name: nameOf(name),
      studies,
    };
  return was ? all.map((one) => (isRecord(one) && one['id'] === was.id ? next : one)) : [...all, next];
}
export const without = (raw: unknown, id: string): readonly unknown[] =>
  (Array.isArray(raw) ? raw : []).filter((one: unknown) => !(isRecord(one) && one['id'] === id));
