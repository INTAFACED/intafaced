/** What the wallet that opens with a passkey says when it can't go on, for whoever shows it. It says that nothing was sent only where that is certain. */
import { clockTime, dayDate } from '../../../shared/time';
import type { WaitsFor } from './provider-client';

/** The month of the count begins at the same moment for everybody, and is named as the day it is here. */
const startsAgain = (now: number): string => {
  const at = new Date(now);
  return `It starts again on ${dayDate(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1), undefined, now)}.`;
};
/** What still holds when a wallet can confirm nothing more. It promises only what is true without a signature. */
export const spentWords = (now = Date.now()): string =>
  `Your wallet can confirm nothing more this month. ${startsAgain(now)} What you set still ends by itself on its end date, and your main key still stops protected money.`;
export const shareUsedWords = (now = Date.now()): string =>
  `Your wallet has confirmed all it can this month. ${startsAgain(now)} Stopping an order and taking a permission away still work.`;

export function waitsWords(waits: WaitsFor | undefined, now = Date.now()): string {
  if (!waits) return 'An earlier transaction of your wallet is still on its way. Nothing more was sent. Try again in a minute.';
  const which = `Your transaction to ${waits.to.slice(0, 6)}…${waits.to.slice(-4)} from ${clockTime(waits.since)}`;
  if (waits.instead)
    return `${which} still isn’t through. Nothing more was sent. Press again to send this one instead of it: only one of the two can go in.`;
  if (now >= waits.until) return `${which} still isn’t through. Nothing more was sent. Try again now.`;
  return `${which} isn’t through yet. Nothing more is sent until it is, or until ${clockTime(waits.until)}.`;
}
