/**
 * Whether the money goes to the seller. Our own server says which address that is, so this asks three others: the link, in which the seller's app wrote
 * their address behind the #, where no server sees it; the seller's wallet, which signed address, amount and title; and, for larger sums, the seller.
 */
import { offerData, TEST_NETWORKS, type Page } from '@intafaced/get-paid-contract';
import { cmp } from '../base/dec';

export { rememberLink, scannedWith } from './came-with.ts';

/** From here on the buyer compares it with the seller. */
export const LARGE = '1000';
type Sum = Pick<Page, 'amount' | 'kind' | 'sends'>;
const byThem = ({ kind, sends }: Pick<Sum, 'kind' | 'sends'>): boolean => sends === 'buyer' && kind !== 'member';
export const isLarge = (of: Sum): boolean => byThem(of) && cmp(of.amount, LARGE) > 0;
/**
 * Whether the buyer compares it with the seller. Also for a small sum when the link names no address: then only our own server says whom it pays, and a
 * signature that it hands out proves no more than that.
 */
export const asksSix = (of: Sum, hash: string): boolean => isLarge(of) || (byThem(of) && linkSays(hash) === undefined);
export const lastSix = (wallet: string): string => wallet.slice(-6).toUpperCase();
export const isTheirs = (wallet: string, typed: string): boolean => typed.trim().toUpperCase() === lastSix(wallet);

/** The address that the seller's app wrote into the link. Undefined: none. Null: something that isn't one. */
export function linkSays(hash: string): string | null | undefined {
  const [, to] = /^#to=(.*)$/.exec(hash) ?? [];
  return to === undefined ? undefined : /^0x[0-9a-fA-F]{40}$/.test(to) ? to.toLowerCase() : null;
}
/** The link that a seller gives out. The address behind the # is the wallet that is open in their app, never what our server says. */
export const linkWith = (wallet: string): string => `#to=${wallet.toLowerCase()}`;
/**
 * With real money a link that has lost the seller's address is no link. Then only our own server says whom it pays, a signature that it hands out proves no
 * more than that, and somebody who has the server can make an address that ends in the same six characters.
 */
export const hasLost = ({ network }: Pick<Page, 'network'>, hash: string): boolean =>
  !(network.chainId in TEST_NETWORKS) && linkSays(hash) === undefined;
export async function isSwapped(page: Page, hash: string): Promise<boolean> {
  const said = linkSays(hash),
    wallet = page.leader.wallet.toLowerCase();
  if (said !== undefined && said !== wallet) return true;
  return page.signed != null && !(await hasSigned(page, page.signed));
}
async function hasSigned({ leader, code, title, amount, network }: Page, signature: string): Promise<boolean> {
  const { verifyTypedData } = await import('viem'),
    { domain, types, primaryType, message } = offerData({ wallet: leader.wallet, code, title, amount, network }),
    { EIP712Domain: _, ...own } = types;
  return verifyTypedData({
    address: leader.wallet as `0x${string}`,
    domain: { ...domain, verifyingContract: domain.verifyingContract as `0x${string}` },
    types: own,
    primaryType,
    message,
    signature: signature as `0x${string}`,
  }).catch(() => false);
}
