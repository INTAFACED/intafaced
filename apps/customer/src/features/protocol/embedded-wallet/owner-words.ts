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

/** What a person has to know of one that nobody can tell the end of yet. It sends nobody to pay again. */
export const lookWords = (address: string): string =>
  `We don’t know yet whether it went through: something else of your wallet has its number. Before you do it again, look at ${address} in a block explorer.`;
export const lostWords = ({ waits, look }: Pick<Failed, 'waits' | 'look'>, now = Date.now()): string | null =>
  waits ? waitsWords(waits, now) : look ? lookWords(look) : null;

/** The same thing waits under another number. Whatever else goes out next fills the gap before it, and then it moves or can be sent again. */
export const twiceWords = (waits: WaitsFor | undefined): string =>
  waits
    ? `You sent exactly this at ${clockTime(waits.since)}, and it can still go through. Nothing more was sent, or it would go out twice. If it doesn’t move, send something else from this wallet first, and then look here again.`
    : // Our service said so, which knows of more than this page sees: another device, or one that it has just put in again.
      'You sent exactly this before. It is on its way or has just gone through, so nothing more was sent. Look whether it arrived. To send the same once more, press again in five minutes.';
const FROZEN = 'Your account is frozen. Nothing leaves your wallet.';
const FREEZE_UNREAD = 'We couldn’t check whether your account is frozen, so nothing left your wallet. Try again in a moment.';
const CHANGED = 'Something changed since you pressed, so nothing left your wallet. Press again.';
const STOPPED = 'Payments are paused for everybody right now. Nothing was sent.';
const OFF = 'You stopped payments from your wallet, so nothing left it. “What can leave” turns them on again.';
const OVER_DAY = 'That is more than your limit for a day lets go now. Nothing left. “What can leave” shows how much still can.';
/** As the browser names it, by `createWalletPasskey`. */
const OTHER_PASSKEY = 'That passkey doesn’t open your wallet. If your device offers more than one, take the one called “wallet”.';
const LIMIT_UNREAD = 'We couldn’t check your limit for a day, so nothing left your wallet. Try again in a moment.';

/** Where the wallet is asked like any other in the browser. */
const TO_WHO_ASKED: Readonly<Record<ClientFailure, (failed: Failed) => string>> = {
  passkey: () => 'The passkey check did not pass. Nothing was signed or sent.',
  refused: () => 'The wallet provider refused the passkey check. Nothing was signed or sent.',
  other_passkey: () => `${OTHER_PASSKEY} Nothing was signed or sent.`,
  passkey_here: () => 'That device opens this wallet already. Nothing was signed or sent.',
  unsupported: ({ nothingSent }) => `This wallet cannot sign or send here yet.${nothingSent ? ' Nothing was signed or sent.' : ''}`,
  down: ({ nothingSent, ...lost }) =>
    lostWords(lost) ??
    (nothingSent
      ? 'The wallet provider is not answering. Nothing was sent.'
      : 'The wallet provider stopped answering after the passkey: whether it signed or sent is not known.'),
  in_doubt: ({ waits }) => waitsWords(waits),
  replaced: ({ neverComes }) =>
    neverComes
      ? 'Another transaction of this wallet went in instead of this one, which can’t go in any more. Do it again if you still want it.'
      : 'Another transaction of this wallet went in instead of this one, which was never sent. Do it again.',
  twice: ({ waits }) => twiceWords(waits),
  frozen: () => FROZEN,
  freeze_unread: () => FREEZE_UNREAD,
  changed: () => CHANGED,
  stopped: () => STOPPED,
  off: () => 'You stopped payments from your wallet. Nothing left it.',
  over_day: () => 'That is more than your limit for a day lets go now. Nothing left your wallet.',
  limit_unread: () => LIMIT_UNREAD,
  sign_in_again: () => 'This needs a fresh sign-in. Nothing was signed or sent.',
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

/** What a person who pays reads, when nothing of it left. */
const WHO_PAYS: Readonly<Record<ClientFailure, (waits?: WaitsFor) => string>> = {
  down: () => 'The service that keeps your wallet didn’t answer. Nothing left. Try again.',
  passkey: () =>
    'Your passkey didn’t confirm it. Nothing left. If it isn’t on this device, press again and point the phone that has it at the code your browser shows.',
  refused: () => 'Your wallet didn’t send it. Nothing left.',
  other_passkey: () => `${OTHER_PASSKEY} Nothing left.`,
  passkey_here: () => 'That device opens this wallet already. Nothing left.',
  busy: () => 'Your wallet is asked too often right now. Nothing left. Try again in a minute.',
  unsupported: () => 'Your wallet can’t send this. Nothing left.',
  spent: () => `${spentWords()} Nothing left.`,
  share_used: () => `${shareUsedWords()} Nothing left.`,
  chain: () => 'The network turned it down before it was sent. Nothing left.',
  in_doubt: (waits) => waitsWords(waits),
  replaced: () =>
    'Another transaction of your wallet went in instead of this one. Nothing of this one left. Do it again if you still want it.',
  twice: twiceWords,
  frozen: () => FROZEN,
  freeze_unread: () => FREEZE_UNREAD,
  changed: () => CHANGED,
  stopped: () => STOPPED,
  off: () => OFF,
  over_day: () => OVER_DAY,
  limit_unread: () => LIMIT_UNREAD,
  sign_in_again: () => 'Sign in again first. Nothing left your wallet.',
  fee_rose: () => 'The network’s fee went up in that moment. Nothing left. Press again.',
  real_network: () => 'This wallet sends test money only for now. Nothing left.',
  fee: () => 'Your wallet has too little ETH there for the network’s fee. Nothing left. Add some, then press again.',
  not_as_shown: () => 'What came back signed wasn’t what you confirmed, so we didn’t hand it on. Nothing left.',
};
export const payWords = (failure: ClientFailure, waits?: WaitsFor): string => WHO_PAYS[failure](waits);
