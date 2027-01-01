/**
 * Whether the money goes to the seller. Our own server says which address that is, so this asks three others: the link, in which the seller's app wrote
 * their address behind the #, where no server sees it; the seller's wallet, which signed address, amount and title; and, for larger sums, the seller.
 */
import { offerData, type Page } from '@intafaced/get-paid-contract';
import { cmp } from '../base/dec';

/** From here on the buyer compares it with the seller. */
const LARGE = '1000';
export const asksSix = ({ amount, kind, sends }: Pick<Page, 'amount' | 'kind' | 'sends'>): boolean =>
  sends === 'buyer' && kind !== 'member' && cmp(amount, LARGE) > 0;
export const lastSix = (wallet: string): string => wallet.slice(-6).toUpperCase();
export const isTheirs = (wallet: string, typed: string): boolean => typed.trim().toUpperCase() === lastSix(wallet);

/** The address that the seller's app wrote into the link. Undefined: none. Null: something that isn't one. */
export function linkSays(hash: string): string | null | undefined {
  const [, to] = /^#to=(.*)$/.exec(hash) ?? [];
  return to === undefined ? undefined : /^0x[0-9a-fA-F]{40}$/.test(to) ? to.toLowerCase() : null;
}
/**
 * What a link said that was scanned in this app, or opened here and then paid with an account, until its payment is reviewed. Only the code goes on from
 * there, so this tab keeps it, also over a sign-in. A browser that keeps nothing knows it as long as the page is open.
 */
const scanned = new Map<string, string>();
const KEPT = 'if.getpaid.to.';
export function rememberLink(code: string, hash: string): void {
  if (hash === '') scanned.delete(code);
  else scanned.set(code, hash);
  try {
    if (hash === '') sessionStorage.removeItem(KEPT + code);
    else sessionStorage.setItem(KEPT + code, hash);
  } catch {
    /* only this page has it */
  }
}
export function scannedWith(code: string): string {
  const here = scanned.get(code);
  if (here !== undefined) return here;
  try {
    return sessionStorage.getItem(KEPT + code) ?? '';
  } catch {
    return '';
  }
}
/** The link that a seller gives out. The address behind the # is the wallet that is open in their app, never what our server says. */
export const linkWith = (wallet: string): string => `#to=${wallet.toLowerCase()}`;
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
