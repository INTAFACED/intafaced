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
const FREEZE_UNREAD = 'We couldn’t check whether your account is frozen, so nothing was sent. Try again in a moment.';
/** What our service says when it holds something back for a freeze. */
export const HELD_BACK: ReadonlySet<string> = new Set(['protocol.protected_account_frozen', 'protocol.protected_account_freeze_unread']);
/** What our service says about one that a stop took the place of. */
export const GAVE_WAY = 'protocol.protected_account_gave_way';
export const STILL_OUT = no(
  'protocol.protected_account_still_out',
  'You confirmed the same thing before, and it can still go through. So it isn’t sent a second time. Look here again in a minute. If it still hasn’t happened then, do something else with your main key first, and then this once more.',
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
  'We couldn’t check which wallet this is, so nothing was sent. Try again in a moment.',
);
const OWN: Readonly<Record<string, string>> = {
  ...Object.fromEntries([BROUGHT, NO_HEIR_YET, WHOSE_UNREAD].map((one) => [one.refused, one.words])),
  [GAVE_WAY]:
    'A stop has taken the place of this since, so it wasn’t sent again. If you still want it, do it once more when the stop is through.',
  [STILL_OUT.refused]: STILL_OUT.words,
  'protocol.protected_account_fee_too_low':
    'Something else is next in line and pays the network more, so this wasn’t taken yet. Press again: it goes with a higher fee.',
  'protocol.protected_account_frozen': FROZEN,
  'protocol.protected_account_freeze_unread': FREEZE_UNREAD,
  'protocol.protected_account_unavailable': 'The network can’t be read right now. Nothing was sent. Try again in a moment.',
  'protocol.protected_account_unknown': 'There is no protected account at this address.',
  'protocol.protected_accounts_full': 'You follow as many accounts as you can. Stop following one first.',
  'protocol.protected_account_not_in_it': 'This account names neither you nor a key of yours, so you aren’t warned about it.',
  'protocol.protected_account_not_a_guardian':
    'The wallet that is open here isn’t one this account names as a friend, or the request is over.',
  'protocol.protected_account_too_many':
    'That was a lot in one hour, so our service takes no more for a while. This wasn’t sent. Try again in an hour.',
  'protocol.protected_account_no_fill': 'Nobody gives dollars on this network. Send some to your wallet yourself.',
  'protocol.protected_account_not_your_wallet':
    'Only the wallet we made for you can be filled, and another one is open here. Open that one, or send dollars to this one yourself.',
  'protocol.protected_account_filled_today':
    'You had as many as there are for a day. Come back tomorrow, or send some back out of your account.',
  'protocol.protected_account_call_refused': 'The network didn’t take it. Nothing changed. Try it again.',
};
/** To whoever has an allowance: what its owner froze, or is at odds with somebody about, is the owner's alone. Their own freeze holds it back as well. */
const NOT_NOW = no(
  'protected.not_now',
  'Nothing leaves this account for you right now, so nothing was sent. If you froze your own account, open it again first. Otherwise ask whoever gave you the allowance.',
);
/** The same refusal, for whoever asked for it. */
export const toldTo = (order: Pick<ProtectedOrder, 'do'>, one: Refused): Refused =>
  order.do === 'draw' && HELD_BACK.has(one.refused) ? NOT_NOW : one;
export const refusalOf = (one: No): Refused =>
  no(one.code ?? `next.${one.reason}`, OWN[one.code ?? ''] ?? said(one.message, 'It didn’t go through. Try again in a moment.'));

const FIND: Readonly<Record<string, (name: string) => string>> = {
  nobody: (name) =>
    `Nobody here is called @${name}, or they can’t be found yet. In their account, under You, they switch on “Others can find me by it”.`,
  yourself: () => 'That is you. It has to be somebody else.',
  they_have_no_wallet: (name) => `@${name} has no wallet here yet. Ask them to open INTAFACED and make one, then add them.`,
  lookups_used_up: () => 'That was a lot of names. Try again in a minute.',
};
/** Why a name leads to no wallet. */
export const nobodyOf = (one: No, name: string): Refused =>
  no(
    one.code ?? `next.${one.reason}`,
    FIND[/^personal_pay\.(.+)$/.exec(one.code ?? '')?.[1] ?? '']?.(name) ??
      'Names can’t be looked up right now. Try again in a moment, or add them by the address of their wallet.',
  );

export const KEY_WORDS: Readonly<Record<MainKeyFailure, Refused>> = {
  unsupported: no('next.no_main_key', 'This device can’t hold a main key. Use a newer phone or browser, and don’t settle for less here.'),
  'another passkey': no(
    'next.another_passkey',
    'That passkey isn’t a main key. If your device offers more than one, take the one called “INTAFACED main key”. If there is none, the main key isn’t on this device.',
  ),
  cancelled: no('next.main_key_cancelled', 'Your device didn’t confirm it. Nothing was sent.'),
  'not the same': no(
    'next.main_key_changed',
    'Your device gave another key than before. Nothing was sent, and nothing may be built on this one.',
  ),
};
export const BUSY = no(
  'next.busy',
  'Another tab or window is still at something with the same wallet or key. Finish it there or close it, then press again here. Nothing was sent.',
);
export const OTHER = no('next.other_account', 'Another account is open now. Nothing was sent.');
export const LATE = no('next.too_late', 'This stood open for too long. Review it again.');
export const UNREAD = no('next.unread', 'The network can’t be read right now. Nothing was sent. Try again in a moment.');
/** Said in place of all of it. Only a network that was asked and gave no answer is said to be the reason. */
export const SWITCHED_OFF =
  'Protected money isn’t switched on here yet. It moves money, so it has to pass our checks first, and there is no date for that. Until then no main key can be made here, and nothing of yours has changed. Once it is on, this page opens by itself.';
export const NO_ANSWER =
  'The network protected money lives on gives no answer right now, so nothing can begin here. Nothing of yours has changed. We ask again every few minutes, and this page opens by itself.';
export const OTHER_CONTRACT =
  'What stands on the network isn’t the contract this app knows, so it signs nothing there and no main key can be made here. That is for us to repair. Nothing was sent.';
/** Our own service didn't say whether there is any here. */
export const NOT_SAID =
  'Whether protected money is on here can’t be read right now. Nothing of yours has changed. We ask again by ourselves, so leave this page open or come back in a few minutes.';
export const whyShut = (places: readonly ProtectedAccountPlace[], open: (place: ProtectedAccountPlace) => boolean): string | null =>
  places.some(open) ? null : !places.length ? SWITCHED_OFF : places.some((one) => one.state === 'unread') ? NO_ANSWER : OTHER_CONTRACT;
export const NOT_HERE = no('next.not_here', 'The main key isn’t on this device. Open INTAFACED on the one that holds it.');
export const ONLY_SIGNS = no('protected.only_signs', CANT_SEND);
export const BEGINS_LATER = no('protected.not_yet', NOT_YET);
export const elsewhereOf = (network: string): Refused => no('protected.elsewhere', elsewhereWords(network));
export const NOT_KNOWN = no('protected.not_open', NOT_OPEN);
export const NOT_EVERYDAY = no(
  'protected.not_everyday_here',
  'The everyday wallet of this account pays this, and it isn’t the one that is open here. Open it first.',
);
/** Nothing was sent: whatever it would pay, the network turns down. */
export const EVERYDAY_OVER = no(
  'protected.everyday_over',
  'Your everyday wallet’s time here is over, so it withdraws nothing. Your main key gives it a new end, or requests this.',
);
export const NO_WALLET = no('next.no_wallet', 'Open your everyday wallet first: it signs.');
export const SENDING = no('next.still_sending', 'Something you confirmed is still on its way. Wait until it is through.');
/** Out of the everyday wallet. What is on its way there can also be something that has nothing to do with protected money. */
export const stillSends = (isOurs: boolean): Refused =>
  no(
    'next.still_sending',
    `Something from your everyday wallet is still on its way, and it may be this very one. Nothing more was sent. Look again in a minute. ${getsFree(isOurs)}`,
  );
export const CLAIMED = no(
  'protected.claimed',
  'Somebody else’s claim stands on this account, and only more of your friends can overrule it. Go on under “Somebody else has my main key”.',
);
export const NO_ALLOWANCE = no(
  'protected.no_allowance',
  'The wallet that is open here has no allowance from this account any more. Nothing was sent.',
);
/** For a friend whose page is older than the account. */
export const ASKED_ANEW = no(
  'protected.asked_anew',
  'The account has changed since this page was read, so your word would have been for something else. Nothing was signed. Read it once more.',
);
/** The account names it, and our service has only their word that it is theirs. */
export const NOT_SHOWN = no(
  'protected.not_shown',
  'Our service doesn’t know this wallet as yours yet, so it can’t warn you. Open it here, try again and sign when it asks. That signature says only whose it is.',
);
export const DEARER = no(
  'protected.dearer',
  'The network takes more now than this page said, so nothing was sent. Review it again: it shows what it takes now.',
);
export const UNLIKE = no(
  'protected.unlike',
  'What waits here isn’t what this page says it is, or this app doesn’t know it. Nothing was signed. If you didn’t ask for it, stop it.',
);
export const OTHER_NAME = no(
  'protected.other_name',
  'The search came back with somebody else than you typed. Nobody was added. Try again, or add them by the address of their wallet.',
);
export const MOVED_ON = no(
  'next.moved_on',
  'Something went out from here since then. Look at what happened first, then do it again if you still want it.',
);
/** Time in the person's own words and zone. */
const when = (seconds: number): string => `${dayDate(seconds * 1000)}, ${clockTime(seconds * 1000)}`;
/** `account`: as it was read last. A claim that is newer than that is only known to be there. */
export const resting = (account: Pick<Account, 'now' | 'next' | 'restsUntil'> | null): Refused => {
  const words = account && restsWords(account, (ms) => when(ms / 1000));
  return no(
    'protected.disputed',
    words === null
      ? 'Friends have just claimed this account, so nothing leaves it and nothing is changed. Look at it again in a moment.'
      : `Until it is clear whose account it is, nothing is changed. ${words}`,
  );
};
/** `needed`: null where only the network's answer is known. */
export const overruled = (needed: number | null): Refused =>
  no(
    'protected.overruled',
    `So many of your friends say this together that the main key alone can’t stop it. ${needed === null ? 'Ask the others' : needed === 1 ? 'Ask one of them' : `Ask ${needed} of them`} to stand with your key. Then you can.`,
  );
/** What a choice of guardians can do for the person and against them. It has to be true for every number of them. */
export function meaning(
  { guardians, need, overrule }: { readonly guardians: readonly unknown[]; readonly need: number; readonly overrule: number },
  slow: number,
): string {
  const all = guardians.length,
    stand = all - overrule + 1;
  if (all === 0) return 'Nobody can bring you back. If you lose your main key it stays lost, and whoever steals it can take everything.';
  const apart = 'Two of your friends mustn’t be one person, and none of them you.';
  if (overrule === 0)
    return `Your friends help only when your main key is lost: ${need} of ${all} bring you back. If somebody steals it, they can take everything. If somebody copies it, neither of you gets the money out. ${apart}`;
  const [who, same_] =
    overrule === all ? [`all ${all} of your friends`, 'Together they'] : [`${overrule} of your ${all} friends`, `The same ${overrule}`];
  const help = stand === 1 ? 'one of your friends' : `${stand} of your friends`;
  return `If you lose your main key, ${need} of your ${all} friends bring you back. If somebody steals it, ${who} together do, and that key can’t stop them. They have ${long(slow)} for it: after that everything can be gone. ${same_} could also take your account. If they were fooled, you and ${help} stop it. ${apart}`;
}

export function whyNot(
  order: ProtectedOrder,
  now: Exclude<ProtectedAccountCheck, { is: 'good' }>,
  left: (units: string) => string,
  account: Account | null,
): Refused {
  if (now.why === 'too soon') return no('protected.too_soon', `Too early. It can be done from ${when(now.from)} on.`);
  if (now.why === 'disputed') return order.do === 'stop' ? overruled(null) : order.do === 'draw' ? NOT_NOW : resting(account);
  if (now.why === 'over limit')
    return no('protected.over_limit', `More than today’s limit. ${left(now.left)} can still go to this address.`);
  if (now.why === 'not yours')
    return no(
      'protected.not_yours',
      order.do === 'draw'
        ? NO_ALLOWANCE.words
        : order.do === 'pay'
          ? 'The wallet that is open here isn’t the everyday wallet of this account any more.'
          : 'This key has no say over the account any more.',
    );
  if (now.why === 'frozen') return toldTo(order, no('protocol.protected_account_frozen', FROZEN));
  if (now.why === 'still out') return STILL_OUT;
  if (now.why === 'brought wallet') return BROUGHT;
  if (now.why === 'heir') return NO_HEIR_YET;
  if (now.why === 'wallet unread') return WHOSE_UNREAD;
  if (now.why === 'freeze unread') return toldTo(order, no('protocol.protected_account_freeze_unread', FREEZE_UNREAD));
  if (now.why === 'not paid') return no('protected.not_paid', 'There isn’t that much in the account, or the coin refused to go there.');
  return no('protected.not_allowed', 'The account doesn’t allow this now. Nothing was sent.');
}
