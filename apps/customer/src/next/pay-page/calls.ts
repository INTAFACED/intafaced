/**
 * The calls of a page that needs no account. Whoever buys here is known by a key that this browser makes: the service keeps only its hash, and it goes in a
 * header, never in an address.
 */
import * as get from '@intafaced/get-paid-contract';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import type { z } from 'zod';

const KEY = 'if.getpaid.key',
  BOUGHT = 'if.getpaid.bought',
  MADE = 'if.getpaid.wallet';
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
export function browserKey(): string {
  const known = kept(KEY);
  if (known !== null && get.buyerKeySchema.safeParse(known).success) return known;
  const made = mark();
  keep(KEY, made);
  return made;
}
/** What this browser bought by which link, the newest last. */
export function boughtHere(code: string): string | null {
  try {
    const all: unknown = JSON.parse(kept(BOUGHT) ?? '{}');
    const id: unknown = typeof all === 'object' && all !== null ? Reflect.get(all, code) : null;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}
export function rememberBought(code: string, id: string | null): void {
  let all: Record<string, unknown> = {};
  try {
    all = { ...(JSON.parse(kept(BOUGHT) ?? '{}') as object) };
  } catch {
    /* it begins anew */
  }
  if (id === null) delete all[code];
  else all[code] = id;
  keep(BOUGHT, JSON.stringify(all));
}
export const madeKey = { read: () => kept(MADE), keep: (key: string) => keep(MADE, key) };

export type Answer<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: string; readonly words: string; readonly lost: boolean };
const LOST = 'We couldn’t reach INTAFACED. Try again in a moment.';

/** `lost`: nobody knows whether it was done. The same call again finds out, because every one of them can be made twice. */
export async function ask<T>(
  record: ProcedureRecord & { readonly output: z.ZodType<T> },
  { params = {}, body, open = false }: { params?: Record<string, string>; body?: unknown; open?: boolean } = {},
): Promise<Answer<T>> {
  const path = 'path' in record ? record.path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name] ?? '')) : '',
    method = 'method' in record ? record.method : 'POST';
  try {
    const answer = await fetch(`/api/get-paid${path}`, {
      method,
      credentials: 'same-origin',
      signal: AbortSignal.timeout(30_000),
      headers: {
        ...(open ? {} : { [get.BUYER_KEY_HEADER]: browserKey() }),
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const json: unknown = await answer.json();
    if (answer.ok) return { ok: true, value: record.output.parse(json) };
    const said = saidIn(json);
    return { ok: false, code: said.code, words: said.words ?? LOST, lost: answer.status >= 500 && said.words === null };
  } catch {
    return { ok: false, code: 'next.lost', words: LOST, lost: true };
  }
}
function saidIn(json: unknown): { code: string; words: string | null } {
  const of = (at: unknown, name: string): unknown => (typeof at === 'object' && at !== null ? Reflect.get(at, name) : undefined);
  const [code, words] = [of(json, 'code') ?? of(of(json, 'error'), 'code'), of(of(json, 'error'), 'message') ?? of(json, 'message')];
  return { code: typeof code === 'string' ? code : 'next.lost', words: typeof words === 'string' ? words : null };
}
