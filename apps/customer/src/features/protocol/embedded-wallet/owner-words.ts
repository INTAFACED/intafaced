/** What the wallet that opens with a passkey says when it can't go on, for whoever shows it. It says that nothing was sent only where that is certain. */
import { CONFIRM_IN_BROWSER } from '../../../shared/passkeys-here';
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
  `Your wallet can confirm nothing more this month. ${startsAgain(now)} Permissions you set still expire on their end date, and your main key still stops protected money.`;
export const shareUsedWords = (now = Date.now()): string =>
  `Your wallet has confirmed all it can this month. ${startsAgain(now)} Cancelling an order and revoking a permission still work.`;

export function waitsWords(waits: WaitsFor | undefined, now = Date.now()): string {
  if (!waits) return 'An earlier transaction from your wallet is still pending. Nothing more was sent. Try again in a minute.';
  const which = `Your transaction to ${waits.to.slice(0, 6)}…${waits.to.slice(-4)} from ${clockTime(waits.since)}`;
  if (waits.instead)
    return `${which} is still pending. Nothing more was sent. Press again to replace it with this one: only one of the two can go through.`;
  if (now >= waits.until) return `${which} is still pending. Nothing more was sent. Try again now.`;
  return `${which} is pending. Nothing more is sent until it confirms, or until ${clockTime(waits.until)}.`;
}

/** What a person has to know of one that nobody can tell the end of yet. It sends nobody to pay again. */
export const lookWords = (address: string): string =>
  `We don’t know yet whether it went through: another transaction from your wallet uses its number. Check ${address} in a block explorer before you send it again.`;
export const lostWords = ({ waits, look }: Pick<Failed, 'waits' | 'look'>, now = Date.now()): string | null =>
  waits ? waitsWords(waits, now) : look ? lookWords(look) : null;

/** The same thing waits under another number. Whatever else goes out next fills the gap before it, and then it moves or can be sent again. */
export const twiceWords = (waits: WaitsFor | undefined): string =>
  waits
    ? `You sent exactly this at ${clockTime(waits.since)}, and it can still go through. Nothing more was sent, or it would go out twice. If it stays pending, send something else from this wallet first, then check here again.`
    : // Our service said so, which knows of more than this page sees: another device, or one that it has just put in again.
      'You already sent exactly this. It is pending or just went through, so nothing more was sent. Check whether it arrived. To send the same again, press again in five minutes.';
const FROZEN = 'Your account is frozen. Nothing can be sent from your wallet.';
const FREEZE_UNREAD = 'We couldn’t check whether your account is frozen, so nothing was sent. Try again in a moment.';
const CHANGED = 'Something changed since you pressed. Nothing was sent. Press again.';
const STOPPED = 'Payments are paused for everybody right now. Nothing was sent.';
const OFF = 'You stopped payments from your wallet. Nothing was sent. “What can leave” turns them on again.';
const OVER_DAY = 'Above your daily limit. Nothing was sent. “What can leave” shows what is left of it.';
/** As the browser names it, by `createWalletPasskey`. */
const OTHER_PASSKEY = 'That passkey doesn’t open your wallet. If your device offers more than one, take the one called “wallet”.';
const LIMIT_UNREAD = 'We couldn’t check your daily limit, so nothing was sent. Try again in a moment.';

/** Where the wallet is asked like any other in the browser. */
const TO_WHO_ASKED: Readonly<Record<ClientFailure, (failed: Failed) => string>> = {
  passkey: () => 'The passkey check did not pass. Nothing was signed or sent.',
  refused: () => 'The wallet provider refused the passkey check. Nothing was signed or sent.',
  other_passkey: () => `${OTHER_PASSKEY} Nothing was signed or sent.`,
  passkey_here: () => 'That device opens this wallet already. Nothing was signed or sent.',
  unsupported: ({ nothingSent }) => `This wallet cannot sign or send here yet.${nothingSent ? ' Nothing was signed or sent.' : ''}`,
  no_passkeys: () => CONFIRM_IN_BROWSER,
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
  fee_rose: () => 'The network fee just went up. Nothing was sent. Try again.',
  chain: () => 'The chain refused this transaction before it was sent. Nothing was sent.',
  real_network: ({ nothingSent }) => `This wallet sends on practice networks only for now.${nothingSent ? ' Nothing was sent.' : ''}`,
  fee: () => 'The wallet has too little ETH there for the network fee. Nothing was sent.',
  not_as_shown: () => 'What came back signed was not what was asked for, so we did not hand it on.',
  spent: () => `${spentWords()} Nothing was signed or sent.`,
  share_used: () => `${shareUsedWords()} Nothing was signed or sent.`,
  busy: () => 'The wallet provider has reached its signing limit. Nothing was signed or sent.',
};
export const providerWords = (failed: Failed): string => TO_WHO_ASKED[failed.failure](failed);

/** What a person who pays reads, when nothing of it left. */
const WHO_PAYS: Readonly<Record<ClientFailure, (waits?: WaitsFor) => string>> = {
  down: () => 'Wallet provider not responding. Nothing was sent. Try again.',
  passkey: () =>
    'Your passkey didn’t confirm it. Nothing was sent. If it isn’t on this device, press again and point the phone that has it at the code your browser shows.',
  refused: () => 'Your wallet didn’t send it. Nothing was sent.',
  other_passkey: () => `${OTHER_PASSKEY} Nothing was sent.`,
  passkey_here: () => 'That device opens this wallet already. Nothing was sent.',
  busy: () => 'Too many requests to your wallet right now. Nothing was sent. Try again in a minute.',
  unsupported: () => 'Your wallet can’t send this. Nothing was sent.',
  no_passkeys: () => CONFIRM_IN_BROWSER,
  spent: () => `${spentWords()} Nothing was sent.`,
  share_used: () => `${shareUsedWords()} Nothing was sent.`,
  chain: () => 'Rejected by the network. Nothing was sent.',
  in_doubt: (waits) => waitsWords(waits),
  replaced: () => 'Another transaction from your wallet replaced this one, so it never went through. Do it again if you still want it.',
  twice: twiceWords,
  frozen: () => FROZEN,
  freeze_unread: () => FREEZE_UNREAD,
  changed: () => CHANGED,
  stopped: () => STOPPED,
  off: () => OFF,
  over_day: () => OVER_DAY,
  limit_unread: () => LIMIT_UNREAD,
  sign_in_again: () => 'Sign in again first. Nothing was sent.',
  fee_rose: () => 'The network fee just went up. Nothing was sent. Press again.',
  real_network: () => 'This wallet sends test money only for now. Nothing was sent.',
  fee: () => 'Your wallet has too little ETH there for the network fee. Nothing was sent. Add some, then press again.',
  not_as_shown: () => 'The signed transaction doesn’t match what you confirmed. Nothing was sent.',
};
export const payWords = (failure: ClientFailure, waits?: WaitsFor): string => WHO_PAYS[failure](waits);
