/** How each bad day ends for somebody whose money is protected, worked out of what they chose. The numbers are the contract's own. */
import { round } from '../../../base/dec.ts';
import { long } from '../../../base/protected-said.ts';
import type { Dec } from '../../../plug.ts';
import type { Account, Offer, Request } from '../../../plug/protected.ts';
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
/** The fewest friends that can be more than whoever has the key, so that the others are too few to come first. */
export const leastOver = (friends: number, need: number): number => Math.max(need + 1, friends - need + 1);
/** What we propose: one friend can be away or on the wrong side. With three it takes all of them. */
export const proposed = (friends: number): Pick<Choice, 'need' | 'overrule'> => ({
  need: friends > 4 ? 3 : 2,
  overrule: friends < 4 ? friends : friends - 1,
});

/** The fewest with whom somebody can be away on the worst day: with three, a thief who holds the key stops two of them, so it takes all. */
export const GOOD = 4;
/** What this many friends do for somebody who lost their key, and for somebody whose key was stolen: two different numbers, and never said as one. */
export function friendsWords(friends: number): string {
  const { need, overrule } = proposed(friends),
    away = friends - overrule;
  return `Key lost: ${need} of ${friends} bring you back. Key stolen: it takes ${away ? `${overrule} of ${friends}, so ${away === 1 ? 'one' : away} can be away` : `all ${friends}`}.`;
}
/** Said to whoever has three. It keeps nobody from going on. */
export const ONE_MORE = 'With a fourth, one of them can be away when your key is stolen.';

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
      who: friends ? `${need} of your ${friends} friends sign` : 'Nobody can bring you back',
      leaks: false,
      all: null,
      rests: friends ? waits.recovery : null,
      end: friends ? long(waits.recovery) : 'stays lost',
    },
    {
      id: 'taken',
      mark: 'alarm',
      name: 'Your main key is stolen',
      who: overrule
        ? `${overrule === friends ? `All ${friends}` : `${overrule} of your ${friends}`} friends sign within ${long(waits.slow)}`
        : 'Nobody can stop them',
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
            name: 'Your friends are fooled',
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
