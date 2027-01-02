/**
 * The calls of a page that needs no account. Each purchase here has a key that this browser makes for it: the service keeps only its hash, and
 * it goes in a header, never in an address.
 */
import * as get from '@intafaced/get-paid-contract';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import type { z } from 'zod';

const CHAT = 'if.getpaid.chat',
  BOUGHT = 'if.getpaid.bought',
  MADE = 'if.getpaid.wallet',
  ADDRESSES = 'if.getpaid.addresses';
export const mark = (bytes = 32): string =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
/** A browser that keeps nothing still pays: then it is known as long as this page is open. */
const memory = new Map<string, string>();
export function keep(name: string, value: string): void {
  memory.set(name, value);
  try {
    localStorage.setItem(name, value);
  } catch {
    /* only this page has it */
  }
}
export function kept(name: string): string | null {
  try {
    return localStorage.getItem(name) ?? memory.get(name) ?? null;
  } catch {
    return memory.get(name) ?? null;
  }
}
/** Who this browser is in the practice chat. It opens no purchase: each of those has a key of its own. */
export function chatAccount(): string {
  const known = kept(CHAT);
  if (known !== null && get.buyerKeySchema.safeParse(known).success) return known;
  const made = mark();
  keep(CHAT, made);
  return made;
}
/** How the service names this browser where a wallet signs for it (`browserOf` in svc-get-paid). */
export async function browserOf(key: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`get-paid:buyer:${key}`));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}
/** One purchase, with the key that opens it. */
export interface Own {
  readonly id: string;
  readonly key: string;
  /** On its way to being the key instead. Until the service has said so, either of the two may be the one. */
  readonly next?: string | undefined;
  /** Its owner has the private link, or didn't want it. They are asked once. */
  readonly kept?: boolean | undefined;
  /** What their wallet signed for it here. What that wallet then sends has to carry this very one. */
  readonly signature?: string | undefined;
}
const ownOf = ({ id, key, next, kept: has, signature }: Partial<Record<keyof Own, unknown>>): Own | null => {
  const [one, opens, then] = [get.idSchema.safeParse(id), get.buyerKeySchema.safeParse(key), get.buyerKeySchema.safeParse(next)];
  return one.success && opens.success
    ? {
        id: one.data,
        key: opens.data,
        ...(then.success ? { next: then.data } : {}),
        ...(has === true ? { kept: true } : {}),
        ...(typeof signature === 'string' ? { signature } : {}),
      }
    : null;
};
/** What this browser bought by this link, or was given the private link of. */
export function boughtHere(code: string): Own | null {
  try {
    const all = JSON.parse(kept(BOUGHT) ?? '{}') as Record<string, Partial<Own> | undefined>;
    return ownOf(all[code] ?? {});
  } catch {
    return null;
  }
}
/**
 * The key of an address that a page made for one purchase. `here`: this browser made it. One that came along by a link opens what is left there, and is
 * never shown as a place to send money to: whoever made that link could take it out again.
 */
export interface AddressKey {
  readonly code: string;
  readonly key: `0x${string}`;
  readonly here: boolean;
}
const isKey = (key: unknown): key is `0x${string}` => typeof key === 'string' && /^0x[0-9a-f]{64}$/.test(key);
export function addressKeys(code: string): readonly AddressKey[] {
  try {
    const all: unknown = JSON.parse(kept(ADDRESSES) ?? '[]');
    return (Array.isArray(all) ? all : []).filter((a: Partial<AddressKey>): a is AddressKey => a.code === code && isKey(a.key));
  } catch {
    return [];
  }
}
/** Never in place of another one: there may be money at each. */
export function keepAddress(one: AddressKey): void {
  if (addressKeys(one.code).some(({ key }) => key === one.key)) return;
  let all: unknown = null;
  try {
    all = JSON.parse(kept(ADDRESSES) ?? '[]');
  } catch {
    /* it begins anew */
  }
  keep(ADDRESSES, JSON.stringify([...(Array.isArray(all) ? all : []), one]));
}
/**
 * The page with the key in it, for the buyer's other devices. What stands behind the # never leaves a browser. `address`: the key of the address it was
 * paid from, so that what is left there isn't lost with this browser.
 */
export const privateLink = (code: string, { id, key }: Own, address?: string): string =>
  `${location.origin}/pay/${code}#mine=${id}.${key}${address === undefined ? '' : `.${address.slice(2)}`}`;
/** Opened by such a link: it is kept here, and taken out of the address at once, so that nobody copies it from there without knowing. */
export function takePrivate(code: string): void {
  const [, id, key, address] = /^#mine=([^.]+)\.([^.]+)(?:\.([0-9a-f]{64}))?$/.exec(location.hash) ?? [];
  if (id === undefined) return;
  history.replaceState(null, '', location.pathname + location.search);
  // Whoever comes by it has it already.
  const own = ownOf({ id, key, kept: true });
  if (own !== null) rememberBought(code, own);
  if (own !== null && address !== undefined) keepAddress({ code, key: `0x${address}`, here: false });
}
export function rememberBought(code: string, own: Own | null): void {
  let all: Record<string, unknown> = {};
  try {
    all = { ...(JSON.parse(kept(BOUGHT) ?? '{}') as object) };
  } catch {
    /* it begins anew */
  }
  if (own === null) delete all[code];
  else all[code] = own;
  keep(BOUGHT, JSON.stringify(all));
}
/**
 * When their wallet said that it has sent this payment. Until the network shows it nobody is asked to send it again: the second one would move nothing, and
 * cost them the fee.
 */
const SENT = 'if.getpaid.sent',
  SEEN_BY_MS = 60_000;
export const rememberSent = (payment: string): void => keep(SENT, `${payment} ${Date.now()}`);
export function isOut(payment: string): boolean {
  const [id, at] = (kept(SENT) ?? '').split(' ');
  return id === payment && Date.now() - Number(at) < SEEN_BY_MS;
}
export const madeKey = { read: () => kept(MADE), keep: (key: string) => keep(MADE, key) };

export type Answer<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: string; readonly words: string; readonly lost: boolean };
const LOST = 'We couldn’t reach INTAFACED. Try again in a moment.';

/**
 * `lost`: nobody knows whether it was done. The same call again finds out, because every one of them can be made twice. Something on the way that got no
 * answer has words for it too, so only a no of the service itself, or one that says it wasn't sent, is a no.
 */
export async function ask<T>(
  record: ProcedureRecord & { readonly output: z.ZodType<T> },
  { params = {}, body, key }: { params?: Record<string, string>; body?: unknown; key?: string } = {},
): Promise<Answer<T>> {
  const path = 'path' in record ? record.path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name] ?? '')) : '',
    method = 'method' in record ? record.method : 'POST';
  try {
    const answer = await fetch(`/api/get-paid${path}`, {
      method,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(30_000),
      headers: {
        ...(key === undefined ? {} : { [get.BUYER_KEY_HEADER]: key }),
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const json: unknown = await answer.json();
    if (answer.ok) return { ok: true, value: record.output.parse(json) };
    const said = saidIn(json);
    const lost = answer.status >= 500 && !said.unsent && !said.code.startsWith('get_paid.');
    return { ok: false, code: said.code, words: lost ? LOST : (said.words ?? LOST), lost };
  } catch {
    return { ok: false, code: 'next.lost', words: LOST, lost: true };
  }
}
function saidIn(json: unknown): { code: string; words: string | null; unsent: boolean } {
  const of = (at: unknown, name: string): unknown => (typeof at === 'object' && at !== null ? Reflect.get(at, name) : undefined);
  const [code, words] = [of(json, 'code') ?? of(of(json, 'error'), 'code'), of(of(json, 'error'), 'message') ?? of(json, 'message')];
  return {
    code: typeof code === 'string' ? code : 'next.lost',
    words: typeof words === 'string' ? words : null,
    unsent: of(json, 'sent') === false,
  };
}
