/** What the contract would refuse, said before anybody signs, in words about the person's own order. */
import { isAddress } from '../../../features/protocol/wallet/address';
import { cmp, isDec } from '../../base/dec';
import { limited } from '../../base/protected-said';
import type { Refused } from '../../plug';
import type { Account, ProtectedOrder, Someone } from '../../plug/protected';
import { low, same } from './view';
import { no } from './words';

const FORM = /^0x[0-9a-fA-F]{40}$/;
const MOST_GUARDIANS = 10;
/** As the contract has it. */
const MOST_ALLOWANCES = 20;
const LONGEST_MS = 366 * 86_400_000;
/** An address in both cases carries a check of its own, and one that fails it was typed wrong. */
export function readAddress(text: string): { readonly address: string } | Refused {
  const address = text.trim();
  if (address === '') return no('protected.address', 'Paste an address first.');
  if (!FORM.test(address)) return no('protected.address', 'This isn’t an address. It begins with 0x and has 40 more characters.');
  if (!isAddress(address)) return no('protected.address', 'There is a typing mistake in this address. Copy it again.');
  if (/^0x0{40}$/.test(address)) return no('protected.address', 'This is the zero address. Nobody can use it.');
  return { address };
}
export interface Hands {
  readonly key: string | null;
  readonly wallet: string | null;
  /** Seconds: the shortest silence the network allows. */
  readonly silence: number;
}

interface Friends {
  readonly guardians: readonly Someone[];
  readonly need: number;
  readonly overrule: number;
}
function guardiansWrong({ guardians: all, need, overrule }: Friends, not: readonly (string | null)[]): Refused | null {
  if (all.length === 0) return null;
  for (const one of all) {
    const read = readAddress(one.address);
    if ('refused' in read) return read;
    if (not.some((x) => same(x, one.address)))
      return no('protected.own_guardian', 'One of these is a wallet or key of this account. A friend must be someone else.');
  }
  if (new Set(all.map((one) => low(one.address))).size !== all.length) return no('protected.twice', 'The same address is listed twice.');
  if (all.length < 3)
    return no('protected.few_guardians', 'Name at least three friends. With four, one can be unavailable even if your key is stolen.');
  if (all.length > MOST_GUARDIANS) return no('protected.many_guardians', '10 friends maximum.');
  if (need < 2 || need >= all.length)
    return no(
      'protected.need',
      'Require at least two friends, but not all of them. One friend alone must not be able to take the account or block its recovery.',
    );
  if (overrule !== 0 && (overrule <= need || overrule > all.length || need + overrule <= all.length))
    return no(
      'protected.overrule',
      `Overruling your main key must take more friends than claiming the account, and enough that the others can’t claim it first. With ${need} of ${all.length} for a claim: at least ${Math.max(need + 1, all.length - need + 1)}.`,
    );
  return null;
}
function heirWrong(heir: Someone | null, silence: number, not: readonly (string | null)[], least: number): Refused | null {
  if (!heir) return null;
  const read = readAddress(heir.address);
  if ('refused' in read) return read;
  if (not.some((x) => same(x, heir.address))) return no('protected.own_heir', 'Your heir must be someone else.');
  return silence < least
    ? no('protected.silence', 'This period of inactivity is too short. A holiday must not start an inheritance.')
    : null;
}

const ONE_LIMIT = no('protected.one_limit', 'Only one coin can have a daily limit. Set the other one to 0 first.');

export function problemOf(order: ProtectedOrder, account: Account | null, { key, wallet, silence }: Hands): Refused | null {
  if (order.do === 'protect' || order.do === 'take') {
    // An heir takes it with the wallet that is open here, and that one owns it from then on.
    const inherits = order.do === 'take' && order.as === 'heir',
      owner = inherits ? wallet : key,
      // Whoever takes an account can name that wallet later, once it can send.
      day = order.everyday === null && order.do === 'take' ? null : readAddress(order.everyday ?? '');
    if (day && 'refused' in day) return day;
    if (order.everyday !== null && same(order.everyday, owner))
      return no('protected.same_key', 'The everyday wallet and the main key can’t be the same.');
    if (order.limits.length === 0) return no('protected.no_limit', 'Set a daily limit first.');
    if (order.limits.length > 1) return ONE_LIMIT;
    const own = [order.everyday, owner];
    return guardiansWrong(order, own) ?? heirWrong(order.heir, order.silence, own, silence);
  }
  if (!account) return null;
  const own = [account.address, account.everyday, key, account.key === 'wallet' ? wallet : null];
  switch (order.do) {
    case 'pay':
    case 'move key':
    case 'leave': {
      const to = readAddress(order.to);
      if ('refused' in to) return to;
      return same(order.to, account.address) ? no('protected.to_itself', 'This is the protected account itself.') : null;
    }
    case 'limit': {
      // What is no amount is refused as that, where the coin's digits are known.
      if (!isDec(order.aDay) || !isDec(order.perPayee)) return null;
      const now = account.coins.find((one) => one.asset === order.asset),
        raises = cmp(order.aDay, now?.aDay ?? '0') > 0 || cmp(order.perPayee, now?.perPayee ?? '0') > 0;
      return raises && limited(account).some((asset) => asset !== order.asset) ? ONE_LIMIT : null;
    }
    case 'cap': {
      const to = readAddress(order.payee.address);
      return 'refused' in to ? to : null;
    }
    case 'end allowance':
      return same(order.who.address, account.everyday)
        ? no('protected.everyday_ends', 'This is the everyday wallet. Switch it off there.')
        : null;
    case 'allow': {
      for (const one of [order.who, ...order.only]) {
        const read = readAddress(one.address);
        if ('refused' in read) return read;
      }
      if (own.some((x) => same(x, order.who.address)) || same(order.who.address, account.owner))
        return no(
          'protected.own_allowance',
          'This wallet or key belongs to the account itself. An allowance is for someone else or an app.',
        );
      const others = (account.allowances ?? []).filter((one) => !same(one.who.address, order.who.address));
      if (others.length >= MOST_ALLOWANCES) return no('protected.many_allowances', '20 allowances maximum. End one first.');
      if (order.only.length > MOST_ALLOWANCES) return no('protected.many_payees', '20 addresses maximum.');
      if (order.until <= account.now || order.until > account.now + LONGEST_MS)
        return no('protected.allowance_end', 'An allowance lasts one year at most. Choose an earlier date.');
      return null;
    }
    case 'guardians':
      return guardiansWrong(order, own);
    case 'heir':
      return heirWrong(order.heir, order.silence, own, silence);
    case 'everyday': {
      if (order.wallet === null) return null;
      const to = readAddress(order.wallet);
      if ('refused' in to) return to;
      const not = [
        account.address,
        key,
        account.key === 'wallet' ? wallet : null,
        account.heir?.who.address ?? null,
        ...account.guardians.map((one) => one.address),
      ];
      return not.some((x) => same(x, order.wallet))
        ? no('protected.not_everyday', 'A key, a friend or the heir of this account can’t be its everyday wallet.')
        : null;
    }
    default:
      return null;
  }
}
