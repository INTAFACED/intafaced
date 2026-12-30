/**
 * The secret of a payment link. It is a key made in this browser: its address goes to our service, the key itself only into the link, behind the `#`,
 * which no request ever carries. It leaves the address at once, so that nothing that is made from the address holds it, such as the way back after a sign-in.
 */
import type { Link } from '@intafaced/personal-pay-contract';
import type { Store } from '../store';

const MARK = '#pay=',
  TURN = 'if.pay.turn',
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

/** Who is signed in. Null: nobody is. Undefined: nobody has said yet. */
export type Whose = Store<string | null | undefined>;
/** `by`: who had it open while signed in. From then on it is theirs, and it leaves this browser with them. */
interface Held extends CameLink {
  readonly by: string | null;
  /** Which turn at this browser it was opened in, see `turnOf`. Null: nobody has said yet who is signed in. */
  readonly turn: number | null;
  /** It was shown and nothing is left to do with it: it stays for this page, and the next one doesn't open it again. */
  readonly shown?: true;
}
const listeners = new Set<() => void>(),
  tellAll = (): void => listeners.forEach((tell) => tell());
let held: Held | null = null,
  whose: Whose = { read: () => undefined, watch: () => () => undefined };
function keep(next: Held | null): void {
  held = next;
  try {
    if (next === null || next.shown) sessionStorage.removeItem(KEPT);
    else sessionStorage.setItem(KEPT, `${next.code}.${next.secret} ${next.by ?? '-'} ${next.turn ?? '-'}`);
  } catch {
    // A browser that keeps nothing still shows the link in this page.
  }
}
function wasKept(): Held | null {
  try {
    const [link = null, by = '-', turn = '-'] = sessionStorage.getItem(KEPT)?.split(' ') ?? [],
      one = readLink(link);
    return one && { ...one, by: by === '-' ? null : by, turn: turn === '-' ? null : Number(turn) };
  } catch {
    return null;
  }
}
/**
 * What this part of the app keeps for whoever pays: the keys of their links, which can collect that money, and what they confirmed and nobody has
 * answered yet, with its signatures and its note. It is there for a reload, and it goes with a sign-out. When they come back the service says what became
 * of it. What it hasn't got is shown as made elsewhere, so nothing is paid a second time without being asked about; `pay-made` has to go as well for that.
 * The same holds for what was ordered from their own wallet: the service has the order or nobody does, and only their signature made it one.
 */
const PRIVATE = /^intafaced\.next\.(.+)\.(?:pay-(?:links|waits|made)|from-wallet-goings)$/;
/** Everybody's but that of `who`. */
function sweep(who: string | null): void {
  try {
    for (const key of Object.keys(localStorage)) {
      const whose = PRIVATE.exec(key)?.[1];
      if (whose !== undefined && whose !== who) localStorage.removeItem(key);
    }
  } catch {
    // Nothing is kept here at all.
  }
}
/**
 * How often somebody else, or nobody, has been at this browser. All its tabs count together: one that lay open signed out doesn't hear who came and
 * went in another one, and its link would be offered to the next person.
 */
function turnOf(who: string | null): number {
  try {
    const [n = '0', was = '-'] = localStorage.getItem(TURN)?.split(' ') ?? [],
      now = Number(n) || 0;
    if (was === (who ?? '-')) return now;
    localStorage.setItem(TURN, `${now + 1} ${who ?? '-'}`);
    return now + 1;
  } catch {
    // Nothing is kept here, so no other tab has it either.
    return 0;
  }
}
function settle(): void {
  const who = whose.read();
  if (who === undefined) return;
  sweep(who);
  const turn = turnOf(who);
  if (!held) return;
  if (held.by !== null) return held.by === who ? undefined : keep(null);
  const since = turn - (held.turn ?? turn);
  // It is for the first one to come after it was opened. Somebody who came and went in between may have had it open.
  if (since > (who === null ? 0 : 1)) keep(null);
  else if (who !== null || held.turn === null) keep({ ...held, by: who, turn });
}
/** Takes a link out of the address, before anything is made from the address: the way back after a sign-in would carry it to a server. */
export function catchPayLink(): boolean {
  if (!location.hash.startsWith(MARK)) return false;
  const link = readLink(location.hash.slice(MARK.length));
  history.replaceState(history.state, '', location.pathname + location.search);
  keep(link && { ...link, by: null, turn: null });
  return true;
}
/** Runs before the first screen is drawn. Whoever holds a link may collect it, so one that is opened signed out waits for whoever signs in. */
export function watchPayLinks(who: Whose): () => void {
  const look = (): void => {
      settle();
      tellAll();
    },
    came = (): void => {
      if (catchPayLink()) look();
    };
  whose = who;
  if (!catchPayLink()) held = wasKept() ?? held;
  settle();
  window.addEventListener('hashchange', came);
  const off = who.watch(look);
  return () => {
    window.removeEventListener('hashchange', came);
    off();
  };
}
export const cameLink: Store<CameLink | null> = {
  // Asked before `settle` has heard of a change, it already is nobody else's.
  read: () => (held && (held.by === null || held.by === whose.read()) ? held : null),
  watch(tell) {
    listeners.add(tell);
    return () => void listeners.delete(tell);
  },
};
export const forgetLink = (): void => {
  keep(null);
  tellAll();
};

export const letLinkGo = (): void => {
  if (held && !held.shown) keep({ ...held, shown: true });
};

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
