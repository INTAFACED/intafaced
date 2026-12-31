/** What somebody has to know before an order waits, in the same words on the desk, on Home and on the phone. */
import type { WaitLook } from '../plug/waits.ts';
import { clockTime, dayDate } from './shared.ts';

/**
 * Our service follows the price, also while no page is open. But when it happens it asks, and until somebody answers nothing is sent: whoever
 * leaves with a rule instead of a stop has no protection, and has to read that here.
 */
export function whileAway({ until, ask, currentTerms }: Pick<WaitLook, 'until' | 'ask' | 'currentTerms'>): string {
  const next = ask?.when.is === 'watch' ? 'If it is so already, it waits for the next time. ' : '';
  const till = until === null ? '' : ` until ${dayDate(until)} ${clockTime(until)}`,
    watched = `${next}We watch${till}, also while this page is closed.`,
    does = ask?.draft?.do;
  if (ask && !does) return `${watched} Then we tell you.`;
  const asks = `${watched} Then we ask you: nothing is sent without your yes.`;
  if (currentTerms !== undefined) {
    const now = currentTerms ? `Currently ${currentTerms.leverage}× ${currentTerms.marginMode}.` : 'Current leverage unavailable.';
    return `The order uses the leverage on your ticket when sent. ${now} ${asks}`;
  }
  return does === 'close' || does === 'close all' ? `${asks} A stop needs none.` : asks;
}
