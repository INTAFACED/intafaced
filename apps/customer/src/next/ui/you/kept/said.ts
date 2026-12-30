/** What a change to protected money is, in words, with whom and how much: what somebody confirms is what these say, for the account that stands beside it. */
import type { Account, Deed, ProtectedOrder, Someone } from '../../../plug/protected.ts';
import { many } from '../../columns/kit.tsx';

export const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;
export const same = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** An inherited one keeps the name of whoever left it. */
export const calledOf = (account: Pick<Account, 'name'>): string => account.name ?? 'Your account';
export const named = (one: Someone): string => one.name ?? short(one.address);
/** With the address, which is what counts. */
const whole = (one: Someone): string => (one.name ? `${one.name} ${short(one.address)}` : short(one.address));

export function deedWords(it: Deed): string {
  switch (it.what) {
    case 'pay':
      return `${many(it.amount, 18)} ${it.asset} go to ${named(it.to)}`;
    case 'limit':
      return `${many(it.aDay, 18)} ${it.asset} a day can leave`;
    case 'cap':
      return `${many(it.aDay, 18)} ${it.asset} a day can go to ${named(it.payee)}`;
    case 'guardians':
      return `Other friends: ${it.guardians.map(named).join(', ') || 'none'}`;
    case 'heir':
      return it.heir ? `${named(it.heir)} becomes your heir` : 'Nobody is your heir any more';
    case 'main key':
      return `The main key moves to ${short(it.to)}`;
    case 'leave':
      return `The whole account goes to ${short(it.to)}`;
    case 'unknown':
      return 'A change this app doesn’t know';
  }
}
const friendsWords = ({
  guardians,
  need,
  overrule,
}: Pick<ProtectedOrder & { do: 'guardians' }, 'guardians' | 'need' | 'overrule'>): string =>
  guardians.length
    ? `Your friends: ${guardians.map(whole).join(', ')}. ${need} bring you back${overrule ? `, ${overrule} overrule a stolen key` : ''}`
    : 'No friend can bring you back any more';
/** `account`: null for one that isn't there yet. `key`: the main key on this device. */
export function orderWords(it: ProtectedOrder, account: Account | null, key: string | null): string {
  switch (it.do) {
    case 'protect':
    case 'take':
      return [
        ...it.limits.map((one) => `${many(one.aDay, 18)} ${one.asset} a day can leave`),
        friendsWords(it),
        ...(it.heir ? [`${whole(it.heir)} is your heir`] : []),
      ].join('. ');
    case 'pay':
      return `${many(it.amount, 18)} ${it.asset} go to ${same(it.to, account?.everyday) ? `your everyday wallet ${short(it.to)}` : short(it.to)}`;
    case 'limit':
      return `${many(it.aDay, 18)} ${it.asset} a day can leave, ${many(it.perPayee, 18)} of it to one address`;
    case 'cap':
      return `${many(it.aDay, 18)} ${it.asset} a day can go to ${whole(it.payee)}`;
    case 'guardians':
      return friendsWords(it);
    case 'heir':
      return it.heir ? `${whole(it.heir)} becomes your heir` : 'Nobody is your heir any more';
    case 'everyday':
      return it.wallet ? `${short(it.wallet)} becomes your everyday wallet` : 'No wallet pays every day any more';
    case 'finish': {
      const one = account?.waiting.find(({ id }) => id === it.id);
      return one ? deedWords(one.deed) : 'What waited is done';
    }
    case 'stop':
      return 'Everything that waits is void';
    case 'alive':
      return 'You are there. Nobody inherits it now';
    case 'leave':
      return `The whole account goes to ${short(it.to)}`;
    case 'bring back':
      return key ? `It goes to your new main key ${short(key)}` : 'It goes to your new main key';
    case 'move key':
      return `The main key moves to ${short(it.to)}`;
    case 'accept':
      return 'This device holds its main key from now on';
    case 'inherit':
      return 'You ask for it as the heir';
  }
}
