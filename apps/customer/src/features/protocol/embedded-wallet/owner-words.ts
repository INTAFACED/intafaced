/** What the wallet that opens with a passkey says when it can't go on, for whoever shows it. It says that nothing was sent only where that is certain. */
import { clockTime, dayDate } from '../../../shared/time';
import type { Failed } from './embedded-provider';
import type { ClientFailure, WaitsFor } from './provider-client';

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

/** Where the wallet is asked like any other in the browser. */
const TO_WHO_ASKED: Readonly<Record<ClientFailure, (failed: Failed) => string>> = {
  passkey: () => 'The passkey check did not pass. Nothing was signed or sent.',
  refused: () => 'The wallet provider refused the passkey check. Nothing was signed or sent.',
  unsupported: ({ nothingSent }) => `This wallet cannot sign or send here yet.${nothingSent ? ' Nothing was signed or sent.' : ''}`,
  down: ({ nothingSent, waits }) =>
    waits
      ? waitsWords(waits)
      : nothingSent
        ? 'The wallet provider is not answering. Nothing was sent.'
        : 'The wallet provider stopped answering after the passkey: whether it signed or sent is not known.',
  in_doubt: ({ waits }) => waitsWords(waits),
  replaced: ({ neverComes }) =>
    neverComes
      ? 'Another transaction of this wallet went in instead of this one, which can’t go in any more. Do it again if you still want it.'
      : 'Another transaction of this wallet went in instead of this one, which was never sent. Do it again.',
  fee_rose: () => 'The network’s fee went up in that moment. Nothing was sent. Try again.',
  chain: () => 'The chain refused this transaction before it was sent. Nothing was sent.',
  real_network: ({ nothingSent }) => `This wallet sends on practice networks only for now.${nothingSent ? ' Nothing was sent.' : ''}`,
  fee: () => 'The wallet has too little ETH there for the network’s fee. Nothing was sent.',
  not_as_shown: () => 'What came back signed was not what was asked for, so we did not hand it on.',
  spent: () => `${spentWords()} Nothing was signed or sent.`,
  share_used: () => `${shareUsedWords()} Nothing was signed or sent.`,
  busy: () => 'The wallet provider has reached its signing limit. Nothing was signed or sent.',
};
export const providerWords = (failed: Failed): string => TO_WHO_ASKED[failed.failure](failed);
