/** Plain-language label for every `AlertState` so non-watching alerts are never collapsed to `'rang'`. */
import type { Alert } from '../plug/markets.ts';
import { assertNever } from './exhaustive.ts';

export function alertStateLabel(alert: Pick<Alert, 'state' | 'why'>): string {
  switch (alert.state) {
    case 'watching':
      return '';
    case 'blind':
      return alert.why?.trim() || 'can’t watch now';
    case 'rang':
      return 'rang';
    case 'paused':
      return 'paused';
    case 'stopped':
      return 'stopped';
    case 'ended':
      return 'ended';
    case 'saving':
      return 'being saved';
    case 'leaving':
      return 'being taken away';
    case 'unsure':
      return alert.why?.trim() || 'not known whether it was saved';
    default:
      return assertNever(alert.state, 'AlertState');
  }
}

/**
 * A condition as what has to happen: "RSI 14 goes below 30". It rings on the way there, never because it is so already, and "below 30" alone reads as if it
 * did. `next` says that too, where an alert is being set.
 */
export function goesSays({ says, watch: { what, way } }: NonNullable<Alert['on']>, next = false): string {
  // What somebody called their formula may hold any word, also this one.
  const called = what.is === 'own' ? (what.name?.length ?? 0) : 0,
    rest = says.slice(called),
    soon = next ? ' next' : '';
  return (
    says.slice(0, called) +
    (what.is === 'own' && rest.endsWith(' is true')
      ? rest.replace(/ is true$/, `${soon} comes true`)
      : rest.replace(` ${way} `, `${soon} ${way === 'through' ? 'crosses' : `goes ${way}`} `))
  );
}
/** What it waits for, at the beginning of a line: "Price goes above your line". A formula stays as its writer wrote it. */
export const followsName = (on: NonNullable<Alert['on']>): string => {
  const says = goesSays(on);
  return on.watch.what.is === 'own' ? says : says.charAt(0).toUpperCase() + says.slice(1);
};

/** Asked for, and not answered yet: it has its place, and never looks like one that watches. */
export const isOpen = ({ state }: Pick<Alert, 'state'>): boolean => state === 'saving' || state === 'leaving' || state === 'unsure';
/** Has a price that counts: it watches there, or that was asked for. */
export const hasPlace = (alert: Pick<Alert, 'state'>): boolean => alert.state === 'watching' || isOpen(alert);

/** The same in a word or two, for a line on a chart. */
export const alertStateShort = (alert: Pick<Alert, 'state' | 'why'>): string =>
  alert.state === 'unsure' ? 'not sure if saved' : alertStateLabel(alert);

/** Combines an optional user note with the alert's non-watching state so neither hides the other. */
export function alertSubtext(alert: Pick<Alert, 'note' | 'state' | 'why'>): string | undefined {
  const note = alert.note?.trim() || '';
  const state = alertStateLabel(alert);
  if (note && state) return `${note} · ${state}`;
  return state || note || undefined;
}

/** What rang, in the words every screen says it in. `at`: its price, as that screen writes one. */
export const rangSays = ({ on, way, note }: Pick<Alert, 'on' | 'way' | 'note'>, name: string, at: string): string =>
  `Alert · ${name} ${on ? on.says : `${way === 'down' ? 'fell' : 'rose'} to ${at}`}${note ? ` · ${note}` : ''}`;
/** One ring of one alert: one that rings again has a new name each time. */
export const ringOf = (a: Pick<Alert, 'id' | 'again' | 'rang'>): string => a.id + (a.again ? `@${a.rang?.at}` : '');
/** Gives what began to ring since it was asked last, each ring once. What rang before `since` is on the list already. */
export function newRings(since = Infinity): (list: readonly Alert[]) => readonly Alert[] {
  let rung: ReadonlySet<string> | null = null;
  return (list) => {
    const before = rung,
      now = list.filter((a) => a.state === 'rang' || (a.again && a.rang));
    // One that was set again can ring again, so it is remembered only while it stands there as rung.
    rung = new Set([...[...(before ?? [])].filter((one) => one.includes('@')), ...now.map(ringOf)]);
    return now.filter((a) => (before ? !before.has(ringOf(a)) : (a.rang?.at ?? 0) >= since));
  };
}
