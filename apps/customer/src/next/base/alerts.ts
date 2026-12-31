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

/** What it waits for, at the beginning of a line: "Price above your line". */
export const followsName = ({ says }: NonNullable<Alert['on']>): string => says.charAt(0).toUpperCase() + says.slice(1);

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
