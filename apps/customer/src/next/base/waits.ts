/** What somebody has to know before an order waits, in the same words on the desk, on Home and on the phone. */
import type { Preview } from '../plug.ts';
import { cmp } from './dec.ts';
import type { WaitLook } from '../plug/waits.ts';
import { clockTime, dayDate } from './shared.ts';

/** Of a stop entry, which needs neither us nor the app. */
export const HELD_THERE = 'The exchange holds the order, also with the app closed.';

/**
 * Our service follows the price, also while no page is open. But when it happens it asks, and until somebody answers nothing is sent: whoever
 * leaves with a rule instead of a stop has no protection, and has to read that here.
 */
export function whileAway({ until, ask, currentTerms }: Pick<WaitLook, 'until' | 'ask' | 'currentTerms'>): string {
  const next = ask?.when.is === 'watch' ? 'If already true, only the next occurrence counts. ' : '';
  const till = until === null ? '' : ` until ${dayDate(until)} ${clockTime(until)}`,
    watched = `${next}Monitoring continues${till}, even with the app closed.`,
    does = ask?.draft?.do;
  if (ask && !does) return `${watched} You’ll get an alert.`;
  const asks = `${watched} Orders require your confirmation.`;
  if (currentTerms !== undefined) {
    const now = currentTerms ? `Currently ${currentTerms.leverage}× ${currentTerms.marginMode}.` : 'Current leverage unavailable.';
    return `Ticket leverage applies at submission. ${now} ${asks}`;
  }
  return does === 'close' || does === 'close all' ? `${asks} A stop loss triggers automatically.` : asks;
}

/** Exit results on an add include the existing position. A partial stop covers only part of it. */
export function waitScope(v: Pick<Preview, 'effect' | 'stops'>, coin: string, exit: 'stop' | 'target'): string {
  if (v.effect !== 'adds') return '';
  if (exit === 'stop' && v.stops && cmp(v.stops.covers, v.stops.of) < 0) return `Covered ${coin} size`;
  return `Whole ${coin} position`;
}
