/** What the contract would refuse, said before anybody signs, in words about the person's own order. */
import { isAddress } from '../../../features/protocol/wallet/address';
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
  if (/^0x0{40}$/.test(address)) return no('protected.address', 'This address belongs to nobody.');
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
      return no('protected.own_guardian', 'One of these is a wallet or a key of this account itself. A friend has to be somebody else.');
  }
  if (new Set(all.map((one) => low(one.address))).size !== all.length) return no('protected.twice', 'The same address stands here twice.');
  if (all.length < 3)
    return no('protected.few_guardians', 'It takes three friends or more. With four, one can be away even when your key is stolen.');
  if (all.length > MOST_GUARDIANS) return no('protected.many_guardians', 'Ten friends are the most.');
  if (need < 2 || need >= all.length)
    return no('protected.need', 'Two or more of them have to be needed, and never all: one alone can neither take it nor block it.');
  if (overrule !== 0 && (overrule <= need || overrule > all.length || need + overrule <= all.length))
    return no(
      'protected.overrule',
      `To overrule your main key it takes more friends than to claim the account, and so many that the others can’t claim it first: with ${need} of ${all.length} for a claim, ${Math.max(need + 1, all.length - need + 1)} or more.`,
    );
  return null;
}
function heirWrong(heir: Someone | null, silence: number, not: readonly (string | null)[], least: number): Refused | null {
  if (!heir) return null;
  const read = readAddress(heir.address);
  if ('refused' in read) return read;
  if (not.some((x) => same(x, heir.address))) return no('protected.own_heir', 'Your heir has to be somebody else than you.');
  return silence < least ? no('protected.silence', 'This silence is too short. A holiday isn’t a farewell.') : null;
}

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
    if (order.limits.length === 0) return no('protected.no_limit', 'Say first how much a day may leave.');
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
          'This wallet or key belongs to the account itself. An allowance is for somebody else, or for an app.',
        );
      const others = (account.allowances ?? []).filter((one) => !same(one.who.address, order.who.address));
      if (others.length >= MOST_ALLOWANCES) return no('protected.many_allowances', 'Twenty allowances are the most. End one first.');
      if (order.only.length > MOST_ALLOWANCES) return no('protected.many_payees', 'Twenty addresses are the most.');
      if (order.until <= account.now || order.until > account.now + LONGEST_MS)
        return no('protected.allowance_end', 'An allowance ends within a year. Choose an earlier day.');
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
