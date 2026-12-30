/**
 * The secret of a payment link. It is a key made in this browser: its address goes to our service, the key itself only into the link, behind the `#`,
 * which no request ever carries. It leaves the address at once, so that nothing that is made from the address holds it, such as the way back after a sign-in.
 */
import type { Link } from '@intafaced/personal-pay-contract';
import type { Store } from '../store';

const MARK = '#pay=',
  KEPT = 'if.pay.link',
  SHAPE = /^([A-Za-z0-9_-]{16,40})\.(0x[0-9a-f]{64})$/;
export interface CameLink {
  readonly code: string;
  readonly secret: `0x${string}`;
}
export const readLink = (text: string | null): CameLink | null => {
  const m = text === null ? null : SHAPE.exec(text);
  return m ? { code: m[1]!, secret: m[2] as `0x${string}` } : null;
};
export const linkUrl = (origin: string, code: string, secret: string): string => `${origin}/money${MARK}${code}.${secret}`;

const listeners = new Set<() => void>();
let shown: CameLink | null = null;
function keep(next: CameLink | null): void {
  shown = next;
  try {
    if (next === null) sessionStorage.removeItem(KEPT);
    else sessionStorage.setItem(KEPT, `${next.code}.${next.secret}`);
  } catch {
    // A browser that keeps nothing still shows the link in this page.
  }
  for (const tell of listeners) tell();
}
function catchIt(): boolean {
  if (!location.hash.startsWith(MARK)) return false;
  const text = location.hash.slice(MARK.length);
  history.replaceState(history.state, '', location.pathname + location.search);
  keep(readLink(text));
  return true;
}
/** Runs before the first screen is drawn. */
export function watchPayLinks(): void {
  window.addEventListener('hashchange', catchIt);
  if (catchIt()) return;
  try {
    shown = readLink(sessionStorage.getItem(KEPT));
  } catch {
    shown = null;
  }
}
export const cameLink: Store<CameLink | null> = {
  read: () => shown,
  watch(tell) {
    listeners.add(tell);
    return () => void listeners.delete(tell);
  },
};
export const forgetLink = (): void => keep(null);

/** A new secret, and the address that says who may collect. */
export async function makeSecret(): Promise<{ secret: `0x${string}`; address: string }> {
  const { generatePrivateKey, privateKeyToAddress } = await import('viem/accounts');
  const secret = generatePrivateKey();
  return { secret, address: privateKeyToAddress(secret) };
}
export async function addressOfSecret(secret: `0x${string}`): Promise<string> {
  return (await import('viem/accounts')).privateKeyToAddress(secret);
}
type Claim = NonNullable<{ claim: import('@intafaced/personal-pay-contract').ToSign['typedData'] | null }['claim']>;
/** Signs with the link's own key that the money goes to whoever is signed in. */
export async function signClaim(secret: `0x${string}`, claim: Claim): Promise<string> {
  const { privateKeyToAccount } = await import('viem/accounts');
  const { domain, types, primaryType, message } = claim;
  return privateKeyToAccount(secret).signTypedData({
    domain: { ...domain, verifyingContract: domain.verifyingContract as `0x${string}` },
    types,
    primaryType,
    message,
  });
}
export type Secrets = Readonly<Record<string, `0x${string}`>>;
export const urlOf = (secrets: Secrets, link: Pick<Link, 'id' | 'code'>): string | null =>
  secrets[link.id] ? linkUrl(location.origin, link.code, secrets[link.id]!) : null;
