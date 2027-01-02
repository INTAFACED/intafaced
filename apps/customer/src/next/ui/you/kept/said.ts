/** What a change to protected money is, in words, with whom and how much: what somebody confirms is what these say, for the account that stands beside it. */
import type { Account, Deed, ProtectedOrder, Someone } from '../../../plug/protected.ts';
import { many } from '../../columns/figure.ts';
import { endsClaim, NAMED_FOR_LATER } from '../../../base/protected-said.ts';
import { dateWords } from '../../columns/locale.ts';
import { long } from './ends.ts';

export const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;
/** The day on which an allowance ends: it lasts that day out. */
export const dayOf = (ms: number): string => dateWords(ms, { day: 'numeric', month: 'long', year: 'numeric' });
export const same = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** An inherited one keeps the name of whoever left it. */
export const calledOf = (account: Pick<Account, 'name'>): string => account.name ?? 'Your account';
export const named = (one: Someone): string => one.name ?? short(one.address);
/** With the address, which is what counts. */
const whole = (one: Someone): string => (one.name ? `${one.name} ${short(one.address)}` : short(one.address));
/** Whoever gets a right of their own stands there with all of their address, as whoever gets a withdrawal does. */
const inFull = (one: Someone): string => (one.name ? `${one.name} ${one.address}` : one.address);

export function deedWords(it: Deed): string {
  switch (it.what) {
    case 'pay':
      return `Withdrawal: ${many(it.amount, 18)} ${it.asset} to ${named(it.to)}`;
    case 'limit':
      return `Daily limit: ${many(it.aDay, 18)} ${it.asset}`;
    case 'cap':
      return `Daily limit to ${named(it.payee)}: ${many(it.aDay, 18)} ${it.asset}`;
    case 'guardians':
      return `New friends: ${it.guardians.map(named).join(', ') || 'none'}${it.overrule ? '' : ', and nobody can overrule a stolen key'}`;
    case 'heir':
      return it.heir ? `New heir: ${named(it.heir)}` : 'Heir: none';
    case 'main key':
      return `New main key: ${short(it.to)}`;
    case 'leave':
      return `The whole account goes to ${short(it.to)}`;
    case 'unknown':
      return 'Unknown change';
  }
}
const friendsWords = (
  { guardians, need, overrule }: Pick<ProtectedOrder & { do: 'guardians' }, 'guardians' | 'need' | 'overrule'>,
  say = whole,
): string =>
  guardians.length
    ? `Friends: ${guardians.map(say).join(', ')}. ${need} recover the account, ${overrule ? `${overrule} overrule a stolen key` : 'and nobody can overrule a stolen key'}`
    : 'No friends: nobody can recover the account';
/** What waits, as the order that asked for it: whoever finishes it confirms the same words, with every number that is signed. */
function askedAs(it: Exclude<Deed, { what: 'unknown' }>, account: string): ProtectedOrder {
  switch (it.what) {
    case 'pay':
      return { do: 'pay', account, asset: it.asset, amount: it.amount, to: it.to.address };
    case 'main key':
      return { do: 'move key', account, to: it.to };
    case 'leave':
      return { do: 'leave', account, to: it.to };
    case 'limit':
      return { ...it, do: 'limit', account };
    case 'cap':
      return { ...it, do: 'cap', account };
    case 'guardians':
      return { ...it, do: 'guardians', account };
    case 'heir':
      return { ...it, do: 'heir', account };
  }
}
/** What a friend is asked to agree to, with every number and all of an address. Somebody else than the owner reads it, so nothing here is "yours". */
export function askedWords(it: Deed): string {
  switch (it.what) {
    case 'pay':
      return `Withdraw ${many(it.amount, 18)} ${it.asset} to ${inFull(it.to)}`;
    case 'limit':
      return `Daily limit: ${many(it.aDay, 18)} ${it.asset}. To one address: ${many(it.perPayee, 18)} ${it.asset}`;
    case 'cap':
      return `Daily limit to ${inFull(it.payee)}: ${many(it.aDay, 18)} ${it.asset}`;
    case 'guardians':
      return friendsWords(it, inFull);
    case 'heir':
      return it.heir ? `New heir: ${inFull(it.heir)}` : 'Heir: none';
    case 'main key':
      return `New main key: ${it.to}`;
    case 'leave':
      return `The whole account goes to ${it.to}`;
    case 'unknown':
      return 'Unknown change';
  }
}
/** `account`: null for one that isn't there yet. `key`: the main key on this device. `noHeirs`: whoever is named can't ask for it yet. */
export function orderWords(it: ProtectedOrder, account: Account | null, key: string | null, noHeirs = false): string {
  switch (it.do) {
    case 'protect':
    case 'take':
      return [
        ...it.limits.map((one) => `Daily limit: ${many(one.aDay, 18)} ${one.asset}`),
        friendsWords(it),
        ...(it.do === 'take' ? [it.everyday === null ? 'No everyday wallet' : `${short(it.everyday)} is your everyday wallet again`] : []),
        ...(it.heir ? [`Heir: ${whole(it.heir)}`, ...(noHeirs ? [NAMED_FOR_LATER] : [])] : []),
      ].join('. ');
    case 'pay':
      return `Withdraw ${many(it.amount, 18)} ${it.asset} to ${same(it.to, account?.everyday) ? `your everyday wallet ${short(it.to)}` : it.to}`;
    case 'limit':
      return `Daily limit: ${many(it.aDay, 18)} ${it.asset}. To one address: ${many(it.perPayee, 18)} ${it.asset}`;
    case 'cap':
      return `Daily limit to ${whole(it.payee)}: ${many(it.aDay, 18)} ${it.asset}`;
    case 'guardians':
      return friendsWords(it);
    case 'heir':
      return it.heir
        ? noHeirs
          ? `Heir: ${whole(it.heir)}, once your main key and everyday wallet haven’t been used for ${long(it.silence)}. ${NAMED_FOR_LATER}`
          : `Heir: ${whole(it.heir)}. They can claim the account once your main key and everyday wallet haven’t been used for ${long(it.silence)}`
        : 'Heir: none';
    case 'everyday':
      return it.wallet
        ? `Everyday wallet: ${short(it.wallet)}${it.ends ? `, for ${it.ends.asset} alone, until ${dayOf(it.ends.until)}` : ''}`
        : 'Everyday wallet: none';
    case 'allow':
      return `${inFull(it.who)} can withdraw up to ${many(it.aDay, 18)} ${it.asset} a day without asking you, ${many(it.total, 18)} ${it.asset} in total, until ${dayOf(it.until)}. ${it.only.length ? `Only to ${it.only.map(inFull).join(', ')}` : 'To any address'}`;
    case 'end allowance':
      return `End the allowance of ${whole(it.who)}`;
    case 'draw':
      return `Withdraw ${many(it.amount, 18)} ${it.asset} to ${it.to}`;
    case 'finish': {
      const one = account?.waiting.find(({ id }) => id === it.id);
      if (!one) return 'The request is no longer pending';
      return one.deed.what === 'unknown' ? deedWords(one.deed) : orderWords(askedAs(one.deed, it.account), account, key, noHeirs);
    }
    case 'agree':
      return 'Agree to this request';
    case 'stop':
      return 'Cancel all pending requests';
    case 'stop all':
      return [
        'End the everyday wallet, all allowances and all pending requests. Then only your main key can withdraw',
        ...(account && endsClaim(account) ? ['This also ends your friends’ claim'] : []),
      ].join('. ');
    case 'alive':
      return account && !account.heir?.opens ? 'Show that you are active' : 'End the heir’s claim. You are still active';
    case 'leave':
      return `The whole account goes to ${short(it.to)}`;
    case 'bring back':
      return key ? `Move the account to your new main key ${short(key)}` : 'Move the account to your new main key';
    case 'move key':
      return `New main key: ${short(it.to)}`;
    case 'accept':
      return 'The main key on this device takes over the account';
    case 'inherit':
      return 'Claim the account as the heir';
  }
}
