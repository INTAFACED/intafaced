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
    default:
      return assertNever(alert.state, 'AlertState');
  }
}

/** Combines an optional user note with the alert's non-watching state so neither hides the other. */
export function alertSubtext(alert: Pick<Alert, 'note' | 'state' | 'why'>): string | undefined {
  const note = alert.note?.trim() || '';
  const state = alertStateLabel(alert);
  if (note && state) return `${note} · ${state}`;
  return state || note || undefined;
}
