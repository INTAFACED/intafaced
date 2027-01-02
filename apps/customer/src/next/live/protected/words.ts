/** Why something with a protected account didn't happen, in words that say what is true and what to do. */
import type { ProtectedAccountCheck } from '@intafaced/contracts/protocol-protected-account-use-procedures';
import type { ProtectedAccountPlace } from '@intafaced/contracts/protocol-protected-account-procedures';
import type { MainKeyFailure } from '../../../features/protocol/protected-account/main-key';
import type { ApiResult } from '../../../shared/api';
import { clockTime, dayDate } from '../../../shared/time';
import {
  BROUGHT_LATER,
  CANT_SEND,
  elsewhereWords,
  FROZEN_HOLDS,
  FROZEN_WORKS,
  HEIR_LATER,
  long,
  NOT_OPEN,
  NOT_YET,
  restsWords,
} from '../../base/protected-said';
import type { Refused } from '../../plug';
import type { Account, ProtectedOrder } from '../../plug/protected';
import { getsFree, said } from '../orders/words';

type No = Extract<ApiResult<unknown>, { ok: false }>;
export const no = (refused: string, words: string): Refused => ({ refused, words });

/** Nothing that was refused for this goes by itself later: they do it again themselves, once they opened everything. */
const FROZEN = `${FROZEN_HOLDS} Nothing was sent. ${FROZEN_WORKS}`;
const FREEZE_UNREAD = 'We couldn’t check whether your account is frozen. Nothing was sent. Try again in a moment.';
/** For everybody alike, so whoever takes an allowance may read it too: it says nothing about its owner. */
const STOPPED = 'Payments are paused for everybody right now. Nothing was sent. You can still send it to your own wallet.';
const STOPPED_FOR_ALL = 'Payments are paused for everybody right now. Nothing was sent.';
/** What our service says when it holds something back for a freeze. */
export const HELD_BACK: ReadonlySet<string> = new Set(['protocol.protected_account_frozen', 'protocol.protected_account_freeze_unread']);
/** What our service says about one that a stop took the place of. */
export const GAVE_WAY = 'protocol.protected_account_gave_way';
export const STILL_OUT = no(
  'protocol.protected_account_still_out',
  'You already confirmed this, and it can still go through. It wasn’t sent again. Check back in a minute. If it still hasn’t gone through, do something else with your main key first, then repeat this.',
);
export const STILL_OUT_OF_WALLET = no(
  STILL_OUT.refused,
  STILL_OUT.words.replace('do something else with your main key', 'send something else from your everyday wallet'),
);
/** What our service says too when it hands nothing in for a wallet that can't be the everyday one, or the owner, yet. */
export const BROUGHT = no('protocol.protected_account_brought_wallet', BROUGHT_LATER);
export const NO_HEIR_YET = no('protocol.protected_account_heir_later', HEIR_LATER);
export const WHOSE_UNREAD = no(
  'protocol.protected_account_wallet_unread',
  'We couldn’t check which wallet this is. Nothing was sent. Try again in a moment.',
);
const OWN: Readonly<Record<string, string>> = {
  ...Object.fromEntries([BROUGHT, NO_HEIR_YET, WHOSE_UNREAD].map((one) => [one.refused, one.words])),
  [GAVE_WAY]: 'A stop replaced this, so it wasn’t sent again. To still do it, repeat it once the stop is confirmed.',
  [STILL_OUT.refused]: STILL_OUT.words,
  'protocol.protected_account_fee_too_low':
    'Another transaction is ahead with a higher network fee, so this wasn’t accepted yet. Press again to send it with a higher fee.',
  'protocol.protected_account_frozen': FROZEN,
  'protocol.protected_account_freeze_unread': FREEZE_UNREAD,
  'protocol.protected_account_stopped': STOPPED_FOR_ALL,
  'protocol.protected_account_unavailable': 'The network can’t be read right now. Nothing was sent. Try again in a moment.',
  'protocol.protected_account_unknown': 'There is no protected account at this address.',
  'protocol.protected_accounts_full': 'You follow the maximum number of accounts. Unfollow one first.',
  'protocol.protected_account_not_in_it': 'This account doesn’t name you or any of your keys, so you get no warnings about it.',
  'protocol.protected_account_not_a_guardian': 'The wallet open here isn’t one of this account’s friends, or the request has ended.',
  'protocol.protected_account_too_many': 'Hourly limit reached. Nothing was sent. Try again in an hour.',
  'protocol.protected_account_no_fill': 'Free dollars aren’t available on this network. Send some to your wallet yourself.',
  'protocol.protected_account_not_your_wallet':
    'Only your INTAFACED wallet can be topped up here, and another wallet is open. Open your INTAFACED wallet, or send dollars to this one yourself.',
  'protocol.protected_account_filled_today': 'Daily limit reached. Try again tomorrow, or withdraw some from your account.',
  'protocol.protected_account_call_refused': 'Rejected by the network. Nothing changed. Try again.',
};
/** To whoever has an allowance: what its owner froze, or is at odds with somebody about, is the owner's alone. Their own freeze holds it back as well. */
const NOT_NOW = no(
  'protected.not_now',
  'Nothing leaves this account for you right now, so nothing was sent. If you froze your own account, open it again first. Otherwise ask whoever gave you the allowance.',
);
/** To a friend who agrees: the same, and it is their friend's account that it is about. */
const NOT_AGREED_NOW = no(
  'protected.not_now',
  'Nobody can agree to anything for this account right now, so nothing was sent. If you froze your own account, open it again first. Otherwise ask your friend.',
);
/** The same refusal, for whoever asked for it. */
export const toldTo = (order: Pick<ProtectedOrder, 'do'>, one: Refused): Refused =>
  !HELD_BACK.has(one.refused) ? one : order.do === 'draw' ? NOT_NOW : order.do === 'agree' ? NOT_AGREED_NOW : one;
export const refusalOf = (one: No): Refused =>
  no(one.code ?? `next.${one.reason}`, OWN[one.code ?? ''] ?? said(one.message, 'It didn’t go through. Try again in a moment.'));

const FIND: Readonly<Record<string, (name: string) => string>> = {
  nobody: (name) => `No one found as @${name}. They may have to turn on “Others can find me by it” in their account, under You.`,
  yourself: () => 'That’s you. Choose someone else.',
  they_have_no_wallet: (name) => `@${name} has no wallet here yet. Ask them to open INTAFACED and make one, then add them.`,
  lookups_used_up: () => 'Too many searches. Try again in a minute.',
};
/** Why a name leads to no wallet. */
export const nobodyOf = (one: No, name: string): Refused =>
  no(
    one.code ?? `next.${one.reason}`,
    FIND[/^personal_pay\.(.+)$/.exec(one.code ?? '')?.[1] ?? '']?.(name) ??
      'Names can’t be looked up right now. Try again in a moment, or add their wallet address.',
  );

export const KEY_WORDS: Readonly<Record<MainKeyFailure, Refused>> = {
  unsupported: no('next.no_main_key', 'This device can’t hold a main key. Use a newer phone or browser.'),
  'another passkey': no(
    'next.another_passkey',
    'That passkey isn’t a main key. Choose the one called “INTAFACED main key”. If it isn’t listed, the main key isn’t on this device.',
  ),
  cancelled: no('next.main_key_cancelled', 'Your device didn’t confirm it. Nothing was sent.'),
  'not the same': no('next.main_key_changed', 'Your device returned a different key than before. Nothing was sent. Don’t use this key.'),
};
export const BUSY = no(
  'next.busy',
  'Another tab or window is using the same wallet or key. Finish there or close it, then press again. Nothing was sent.',
);
export const OTHER = no('next.other_account', 'Another account is open now. Nothing was sent.');
export const LATE = no('next.too_late', 'This review expired. Review it again.');
export const UNREAD = no('next.unread', 'The network can’t be read right now. Nothing was sent. Try again in a moment.');
/** Said in place of all of it. Only a network that was asked and gave no answer is said to be the reason. */
export const SWITCHED_OFF =
  'Protected money isn’t available yet. It has to pass our security checks first, and no date is set. Nothing of yours has changed. This page opens by itself once it is on.';
export const NO_ANSWER =
  'The network for protected money isn’t responding. Nothing of yours has changed. We check again every few minutes, and this page opens by itself.';
export const OTHER_CONTRACT =
  'The contract on the network isn’t the one this app knows, so the app signs nothing. We have to fix this. Nothing was sent.';
/** Our own service didn't say whether there is any here. */
export const NOT_SAID =
  'We can’t read whether protected money is available. Nothing of yours has changed. We check again automatically. Keep this page open or come back in a few minutes.';
export const whyShut = (places: readonly ProtectedAccountPlace[], open: (place: ProtectedAccountPlace) => boolean): string | null =>
  places.some(open) ? null : !places.length ? SWITCHED_OFF : places.some((one) => one.state === 'unread') ? NO_ANSWER : OTHER_CONTRACT;
export const NOT_HERE = no('next.not_here', 'The main key isn’t on this device. Open INTAFACED on the one that holds it.');
export const ONLY_SIGNS = no('protected.only_signs', CANT_SEND);
export const BEGINS_LATER = no('protected.not_yet', NOT_YET);
export const elsewhereOf = (network: string): Refused => no('protected.elsewhere', elsewhereWords(network));
export const NOT_KNOWN = no('protected.not_open', NOT_OPEN);
export const NOT_EVERYDAY = no(
  'protected.not_everyday_here',
  'This account’s everyday wallet pays for this, and a different wallet is open. Open the everyday wallet first.',
);
/** Nothing was sent: whatever it would pay, the network turns down. */
export const EVERYDAY_OVER = no(
  'protected.everyday_over',
  'Your everyday wallet’s time here is over, so it withdraws nothing. Your main key gives it a new end, or requests this.',
);
export const NO_WALLET = no('next.no_wallet', 'Open your everyday wallet first. It has to sign.');
export const SENDING = no('next.still_sending', 'A confirmed transaction is still pending. Wait until it goes through.');
/** Out of the everyday wallet. What is on its way there can also be something that has nothing to do with protected money. */
export const stillSends = (isOurs: boolean): Refused =>
  no(
    'next.still_sending',
    `A transaction from your everyday wallet is still pending, possibly this one. Nothing more was sent. Check again in a minute. ${getsFree(isOurs)}`,
  );
/** Of a wallet that they brought: something else has the number of an earlier request, and nobody could say yet that it can't come any more. */
export const NOT_FOUND_OUT = no(
  'protected.not_found_out',
  'We couldn’t find out whether an earlier request from this wallet went through, so nothing more was sent. Your wallet’s activity shows what became of it. Here you can go on as soon as we can tell.',
);
export const CLAIMED = no(
  'protected.claimed',
  'Someone else’s claim on this account is active. Only more of your friends can overrule it. Continue under “Somebody else has my main key”.',
);
export const NO_FRIEND = no('protected.no_friend', 'The wallet open here isn’t one of this account’s friends. Nothing was sent.');
export const HEIR_AGREES_NOT = no('protected.heir_agrees_not', 'You are also the heir, so another friend has to agree. Nothing was sent.');
export const NO_ALLOWANCE = no(
  'protected.no_allowance',
  'The wallet that is open here has no allowance from this account any more. Nothing was sent.',
);
/** What came of something that went in, where that isn't simply done. The random stories judge by these very words what has to be in the chain then. */
export const WENT_IN = {
  already: 'This already went through.',
  asked: 'Requested. It takes effect after the waiting period, once you confirm it.',
  anew: 'The earlier request was no longer pending, so a new one was made. It takes effect after the waiting period, once you confirm it.',
  unseen: 'It went through, but the result can’t be read right now. Check back in a moment.',
} as const;
/** For a friend whose page is older than the account. */
export const ASKED_ANEW = no(
  'protected.asked_anew',
  'The account changed since this page loaded. Nothing was signed. Read it again before you sign.',
);
/** The account names it, and our service has only their word that it is theirs. */
export const NOT_SHOWN = no(
  'protected.not_shown',
  'We can’t warn you yet, because this wallet isn’t confirmed as yours. Open it here, try again and sign when asked. The signature only proves that the wallet is yours.',
);
export const DEARER = no('protected.dearer', 'The network fee went up. Nothing was sent. Review it again to see the new fee.');
export const UNLIKE = no(
  'protected.unlike',
  'The pending request doesn’t match this page, or the app doesn’t recognise it. Nothing was signed. If you didn’t request it, stop it.',
);
export const OTHER_NAME = no(
  'protected.other_name',
  'The search returned someone else. Nobody was added. Try again, or add their wallet address.',
);
export const MOVED_ON = no(
  'next.moved_on',
  'Something else was sent from here since then. Check what happened first, then repeat this if you still want it.',
);
/** Time in the person's own words and zone. */
const when = (seconds: number): string => `${dayDate(seconds * 1000)}, ${clockTime(seconds * 1000)}`;
/** `account`: as it was read last. A claim that is newer than that is only known to be there. */
export const resting = (account: Pick<Account, 'now' | 'next' | 'restsUntil'> | null): Refused => {
  const words = account && restsWords(account, (ms) => when(ms / 1000));
  return no(
    'protected.disputed',
    words === null
      ? 'Friends just claimed this account. Nothing can be withdrawn or changed for now. Check again in a moment.'
      : `No changes until the claim on this account is settled. ${words}`,
  );
};
/** `needed`: null where only the network's answer is known. */
export const overruled = (needed: number | null): Refused =>
  no(
    'protected.overruled',
    `Enough friends signed this that your main key alone can’t stop it. ${needed === null ? 'Ask the others' : needed === 1 ? 'Ask one of them' : `Ask ${needed} of them`} to sign for your key. Then you can stop it.`,
  );
/** What a choice of guardians can do for the person and against them. It has to be true for every number of them. */
export function meaning(
  { guardians, need, overrule }: { readonly guardians: readonly unknown[]; readonly need: number; readonly overrule: number },
  { slow, agreed }: { readonly slow: number; readonly agreed?: number },
): string {
  const all = guardians.length,
    stand = all - overrule + 1;
  if (all === 0) return 'No recovery. If you lose your main key, the account is lost. If it is stolen, the thief can take everything.';
  const apart = 'Each friend must be a different person, and not you.';
  if (overrule === 0)
    return `Main key lost: ${need} of ${all} friends recover the account. Main key stolen: the thief can take everything. Main key copied: neither of you can withdraw. ${apart}`;
  const [who, same_] =
    overrule === all ? [`all ${all} friends`, 'Together they'] : [`${overrule} of ${all} friends`, `The same ${overrule}`];
  const help = stand === 1 ? 'one of your friends' : `${stand} of your friends`;
  return `Main key lost: ${need} of ${all} friends recover the account. Main key stolen: ${who} recover it, and that key can’t stop them. They have ${long(slow)}${agreed === undefined ? '' : `, or ${long(agreed)} if one of them agrees to what the thief requests`}. After that, everything can be gone. ${same_} could also take your account. If they were tricked, you and ${help} can stop it. ${apart}`;
}

export function whyNot(
  order: ProtectedOrder,
  now: Exclude<ProtectedAccountCheck, { is: 'good' }>,
  left: (units: string) => string,
  account: Account | null,
): Refused {
  if (now.why === 'too soon') return no('protected.too_soon', `Too early. Available from ${when(now.from)}.`);
  if (now.why === 'disputed') return order.do === 'stop' ? overruled(null) : order.do === 'draw' ? NOT_NOW : resting(account);
  if (now.why === 'over limit') return no('protected.over_limit', `Over today’s limit. ${left(now.left)} can still go to this address.`);
  if (now.why === 'not yours')
    return no(
      'protected.not_yours',
      order.do === 'agree'
        ? NO_FRIEND.words
        : order.do === 'draw'
          ? NO_ALLOWANCE.words
          : order.do === 'pay'
            ? 'The wallet open here is no longer this account’s everyday wallet.'
            : 'This key no longer controls the account.',
    );
  if (now.why === 'frozen') return toldTo(order, no('protocol.protected_account_frozen', FROZEN));
  if (now.why === 'stopped') return no('protocol.protected_account_stopped', order.do === 'draw' ? STOPPED_FOR_ALL : STOPPED);
  if (now.why === 'still out') return STILL_OUT;
  if (now.why === 'brought wallet') return BROUGHT;
  if (now.why === 'heir') return NO_HEIR_YET;
  if (now.why === 'wallet unread') return WHOSE_UNREAD;
  if (now.why === 'freeze unread') return toldTo(order, no('protocol.protected_account_freeze_unread', FREEZE_UNREAD));
  if (now.why === 'not paid') return no('protected.not_paid', 'The account holds less than that, or the coin rejected the destination.');
  if (order.do === 'agree') return no('protected.not_allowed', 'This request was stopped, done or already agreed to. Nothing was sent.');
  return no('protected.not_allowed', 'The account doesn’t allow this now. Nothing was sent.');
}
