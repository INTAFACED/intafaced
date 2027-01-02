/** How each bad day ends for somebody whose money is protected, worked out of what they chose. The numbers are the contract's own. */
import { round } from '../../../base/dec.ts';
import { long } from '../../../base/protected-said.ts';
import type { Dec } from '../../../plug.ts';
import type { Account, Offer, Request, Someone, WaitingDeed } from '../../../plug/protected.ts';
import type { MarkOf } from '../bits.tsx';

export { long };
export interface Choice {
  /** Dollars a day that the everyday wallet can pay out. Null: not said yet. */
  readonly dollarsADay: Dec | null;
  readonly friends: number;
  /** So many bring back somebody who lost their key. */
  readonly need: number;
  /** So many do it against whoever holds the key. Zero: nobody can. */
  readonly overrule: number;
  /** Whether a wallet pays every day. Absent: one will. */ readonly everyday?: boolean;
}
export interface End {
  readonly id: 'everyday' | 'lost' | 'taken' | 'fooled';
  readonly mark: MarkOf;
  readonly name: string;
  readonly who: string;
  /** Money can still leave, up to the limit of a day, until somebody acts. */
  readonly leaks: boolean;
  /** After so many seconds without anybody acting all of it can. Null: the limit holds for as long as it takes. */
  readonly all: number | null;
  /** Seconds in which nothing leaves and nothing changes, from the moment they act. Null: it doesn't end well. */
  readonly rests: number | null;
  readonly end: string;
}
export const DAY = 86_400;
/** The network's fee, for somebody to read: two digits that count, and never less than it can be. */
export const atMost = (fee: Dec): Dec => round(fee, (/^0\.(0*)/.exec(fee)?.[1]?.length ?? 0) + 2, 'ceil');
/** The same for what somebody has: never more than it is. */
export const atLeast = (has: Dec): Dec => round(has, (/^0\.(0*)/.exec(has)?.[1]?.length ?? 0) + 2, 'floor');
/** The limit of the coin that is a dollar, whatever was used of it today. Without one, what can still be taken. */
export const limitOf = (account: Account, { dollar }: Offer): Dec | null =>
  account.coins.find((one) => one.asset === dollar)?.aDay ?? account.canTake;
/** What we propose. With five, no two of them can do anything, and one can be away on the worst day. With three it takes all of them then. */
export const proposed = (friends: number): Pick<Choice, 'need' | 'overrule'> => ({
  need: friends > 4 ? 3 : 2,
  overrule: friends < 4 ? friends : friends - 1,
});

/** What the heir waits for. Something that pays by itself every month would keep them out for good, so the main key has to be used now and then. */
export const activeWords = (key: number): string =>
  `Withdrawals with your everyday wallet show that you are active for ${long(key)} after you last used your main key. Then only the main key does.`;

/** The fewest of whom three have to agree, so that two who turn bad together are never enough. */
export const GOOD = 5;
/** What this many friends do for somebody who lost their key, and for somebody whose key was stolen: two different numbers, and never said as one. */
export function friendsWords(friends: number): string {
  const { need, overrule } = proposed(friends),
    away = friends - overrule;
  return `Key lost: ${need} of ${friends} must sign. Key stolen: ${away ? `${overrule} of ${friends}, so ${away === 1 ? 'one' : away} can be unavailable` : `all ${friends}`}.`;
}
/** Said to whoever has three or four. It keeps nobody from going on. Empty where it takes more than two. */
export const twoAlone = (need: number, { recovery }: Offer['waits']): string =>
  need === 2
    ? `Any two of them can take over the account unless you stop them within ${long(recovery)}. With five friends, it takes three.`
    : '';

/** Friends who can agree to what waits. The heir gains by it, so that one never does, as a friend neither. */
export const canAgree = ({ guardians, heir }: Pick<Account, 'guardians' | 'heir'>): readonly Someone[] =>
  guardians.filter((one) => one.address.toLowerCase() !== heir?.who.address.toLowerCase());
/** From when it could be done if a friend agreed now. Null: nobody makes it sooner, or one of them did. */
export function soonest(account: Account, one: WaitingDeed, { agreed }: Offer['waits']): number | null {
  if (agreed === undefined || one.since === undefined || one.agreed || account.restsUntil !== null || !canAgree(account).length)
    return null;
  const from = Math.max(one.since + agreed * 1000, account.now);
  return from < one.from ? from : null;
}
/** Beside everything that waits the long time. Empty where nobody makes it shorter. */
export const soonerWords = (account: Account, { agreed }: Offer['waits']): string =>
  agreed === undefined
    ? ''
    : canAgree(account).length
      ? `If one of your friends agrees, it takes ${long(agreed)}.`
      : 'With friends on this account, one of them could make it shorter.';

export function endsOf({ friends, need, overrule, everyday = true }: Choice, waits: Offer['waits']): readonly End[] {
  const stand = friends - overrule + 1;
  return [
    ...(everyday
      ? [
          {
            id: 'everyday' as const,
            mark: 'wallet' as const,
            name: 'Your everyday wallet is stolen',
            who: 'You switch it off with your main key',
            leaks: true,
            all: null,
            rests: 0,
            end: 'at once',
          },
        ]
      : []),
    {
      id: 'lost',
      mark: 'key',
      name: 'You lose your main key',
      who: friends ? `${need} of your ${friends} friends sign` : 'Nobody can recover it',
      leaks: false,
      all: null,
      rests: friends ? waits.recovery : null,
      end: friends ? long(waits.recovery) : 'lost for good',
    },
    {
      id: 'taken',
      mark: 'alarm',
      name: 'Your main key is stolen',
      who: overrule
        ? `${overrule === friends ? `All ${friends}` : `${overrule} of your ${friends}`} friends sign within ${long(waits.slow)}${waits.agreed === undefined ? '' : ', and none agrees to what the thief requests'}`
        : 'Nobody can stop the thief',
      leaks: true,
      all: waits.slow,
      rests: overrule ? waits.overrule : null,
      end: overrule ? long(waits.overrule) : 'theirs',
    },
    ...(overrule
      ? [
          {
            id: 'fooled' as const,
            mark: 'person' as const,
            name: 'Your friends are deceived',
            who: `You and ${stand === 1 ? 'one' : stand} of them stop it`,
            leaks: false,
            all: null,
            rests: waits.appeal,
            end: long(waits.appeal),
          },
        ]
      : []),
  ];
}

const link = (what: string, of = ''): string =>
  `${location.origin}/uc/account?${new URLSearchParams({ kept: what, ...(of ? { of } : {}) }).toString()}`;
/** What a phone opens after its camera saw the code. It holds what they chose, and nothing that has to stay with them. */
export const linkOf = (what: 'protect', of: Choice): string => link(what, `${of.dollarsADay}-${of.friends}`);
/** On a bad day the new phone may not know which account it is, so the link says it. */
export const linkBad = (what: 'key lost' | 'key taken', account = ''): string => link(what, account);
/** For the friends and the heir, once it is set up: they see that it is the right wallet, and keep the address for the person's bad day. */
export const linkHelp = (account: string): string => link('helped', account);
/** What the old phone opens: the main key that the new one has just made. */
export const linkHandOver = (key: string): string => link('hand over', key);
export const addressIn = (id: string | undefined): string | null => (/^0x[0-9a-fA-F]{40}$/.test(id ?? '') ? id! : null);
/** What they chose on the Mac, for the phone. Anything else than what we offer is what we propose. */
export function choiceOf(id: string | undefined, first: Choice, daily: readonly Dec[], many: readonly number[]): Choice {
  const [dollarsADay = '', friends = ''] = (id ?? '').split('-'),
    n = Number(friends);
  return daily.includes(dollarsADay) && many.includes(n) ? { dollarsADay, friends: n, ...proposed(n) } : first;
}
/** The same for a friend: whose account, which key, and until when. All of it is in what they sign, so a link that somebody changed is refused. */
export const linkTo = (it: Request): string =>
  link('help friend', [it.chainId, it.account, it.newKey, it.overrules ? 1 : 0, it.until].join('-'));
export function requestOf(id: string | undefined): Request | null {
  const hit = /^(\d{1,12})-(0x[0-9a-fA-F]{40})-(0x[0-9a-fA-F]{40})-([01])-(\d{1,12})$/.exec(id ?? '');
  return hit ? { chainId: Number(hit[1]), account: hit[2]!, newKey: hit[3]!, overrules: hit[4] === '1', until: Number(hit[5]) } : null;
}
