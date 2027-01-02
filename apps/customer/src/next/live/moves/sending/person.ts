/**
 * Sending to somebody: whose address it is, what the person has to look at before it leaves, and which coin in the wallet it is. What
 * went to a wrong address never comes back, so whatever nobody could check here is said and has to be agreed to by name.
 */
import { isAddress, keccak256Text } from '../../../../features/protocol/wallet/address';
import { dec, ZERO, type Scaled } from '../../../../data/decimal';
import { transferCalldata } from '../../../../features/protocol/plain';
import { lastFour, readDestination } from '../../../../features/protocol/wallet/transfer';
import type { Dec } from '../../../plug';
import type { MoneyDraft, MoneyGiven, Must } from '../../../plug/money';
import type { Refusal } from '../../orders/words';

export type ToSomebody = Extract<MoneyDraft, { do: 'send' }>;

/** "0x12ab…ef01". */
export const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

/** What Spending knows a move by, and People pay a payment that it hands in. It is made of the review that was confirmed, so the same review can only ever be the same move. */
export function moveIdOf(owner: string, id: string): string {
  const hex = keccak256Text(`spending-out:${owner.toLowerCase()}:${id}`);
  return [hex.slice(0, 8), hex.slice(8, 12), `4${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join('-');
}

const NOBODY = /^0x0{40}$/;
/** What our service says of such an address too, `services/svc-personal-pay/src/payments.ts`. */
const NO_WALLET_THERE = 'This isn’t the address of a wallet. Nothing was sent.';
/** Whether nobody has a key for an address: one of our own contracts, or a coin's. */
export type Nobodys = (address: string) => boolean;
/** Whom it goes to, or why that is nobody it can go to. `nobodys` left out: that list isn’t here yet, and what it knows is refused later. */
export function readTo(
  text: string,
  owner: string | null,
  nobodys?: Nobodys | null,
): { readonly address: string } | { readonly words: string } {
  const to = readDestination(text);
  if (to.kind === 'empty') return { words: 'Paste the recipient’s address.' };
  if (to.kind === 'name') return { words: 'Names can’t be looked up here. Paste the address.' };
  if (to.kind === 'invalid') return { words: 'Not a valid address.' };
  // an address in both cases carries a check of its own
  if (!isAddress(to.address)) return { words: 'This address has a typo. Copy it again.' };
  const address = to.address.toLowerCase();
  if (NOBODY.test(address)) return { words: 'Nobody owns this address. Anything sent there is lost.' };
  if (address === owner?.toLowerCase()) return { words: 'This is your own wallet.' };
  return nobodys?.(address) ? { words: NO_WALLET_THERE } : { address };
}

export interface About {
  readonly address: string;
  readonly coin: string;
  readonly network: string | null;
  /** Whether a contract stands there. Null: nobody here could say. */
  readonly contract: boolean | null;
  readonly known: Known;
}
/** Everybody this person sent money to. Not `whole`: a list couldn't be read or doesn't exist, so somebody can be missing. */
export interface Known {
  readonly to: readonly string[];
  readonly whole: boolean;
}
const ends = (address: string) => address.slice(2, 6) + address.slice(-4);

/** What has to be looked at in the review. The send is refused without each of them. */
export function mustOf({ address, coin, network, contract, known }: About): Must[] {
  const before = known.to.includes(address);
  // that it is new asks for nothing of its own: whoever types the end of the address has looked at it, and a tick beside it would prove less
  const first = known.whole
    ? 'New address. Type its last four characters.'
    : 'We couldn’t check whether you have sent to this address before. Check every character, then type the last four.';
  const must: Must[] = [{ must: 'last four', words: before ? 'Type the last four characters of the address.' : first }];
  const say = (id: string, words: string) => must.push({ must: 'accept', id, words });
  const alike = before ? undefined : known.to.find((one) => ends(one) === ends(address));
  if (alike) say('alike', `This is not ${short(alike)}, which you sent to before. It only looks similar. Check every character.`);
  const lost = `If it can’t take ${coin}${network ? ` on ${network}` : ''}, the money is lost.`;
  if (contract === true) say('contract', `This address is a contract. ${lost}`);
  if (contract === null) say('contract', `We couldn’t check whether this address is a contract. ${lost}`);
  return must;
}
export const AGAIN = 'again';
/** The first thing that wasn't done. Null: all of it was. */
export function undone(must: readonly Must[], given: MoneyGiven, address: string | null): Refusal | null {
  for (const one of must) {
    if (one.must === 'last four') {
      if (address === null || given.lastFour?.trim().toLowerCase() !== lastFour(address))
        return { refused: 'next.last_four', words: 'Those aren’t the last four characters of the address. Nothing was sent.' };
    } else if (!given.accept?.includes(one.id))
      return one.id === AGAIN
        ? { refused: 'next.again', words: 'You sent the same a moment ago. Confirm that you want to send it again. Nothing was sent.' }
        : { refused: 'next.not_agreed', words: `${one.words} Confirm this first. Nothing was sent.` };
  }
  return null;
}

/** One coin in the person's wallet, on one network. Its contract says which it is; null: the network's own coin. */
export interface Purse {
  readonly coin: string;
  readonly chainId: number;
  readonly network: string;
  readonly token: string | null;
  readonly decimals: number;
  /** Null: it couldn't be read. */
  readonly has: Scaled | null;
}
export const ownCoin = (purses: readonly Purse[], chainId: number): Purse | null =>
  purses.find((one) => one.chainId === chainId && one.token === null) ?? null;

/**
 * The network a coin leaves on: the first that has enough of it, else the first that has any. The exchange's network stands first. `network`: whoever is
 * paid takes it on that one only, so no other is ever taken instead.
 */
export function purseFor(purses: readonly Purse[], coin: string, amount: Dec | 'all', network?: string): Purse | null {
  const holds = purses.filter(
    (one) => one.coin === coin && one.has !== null && one.has > ZERO && (network === undefined || one.network === network),
  );
  const asked = amount === 'all' ? null : dec(amount);
  return (asked === null ? undefined : holds.find((one) => one.has! >= asked)) ?? holds[0] ?? null;
}

/** What the wallet is asked to send: a coin by its contract, the network's own coin by its value. */
export function callOf(
  { token, address }: { readonly token: string | null; readonly address: string },
  units: bigint,
): { to: string; data: string; value: string } {
  return token === null
    ? { to: address, data: '0x', value: `0x${units.toString(16)}` }
    : { to: token, data: transferCalldata(address, units), value: '0x0' };
}
