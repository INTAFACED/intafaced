import { useSyncExternalStore } from 'react';

export type Fetched<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'failed' };
type Raw = { status: 'loading' } | { status: 'ready'; json: unknown } | { status: 'failed' };

const LOADING: Raw = { status: 'loading' };
const got = new Map<string, Raw>();
const picked = new WeakMap<Raw, Fetched<unknown>>();
const listeners = new Set<() => void>();
const tell = () => {
  for (const l of listeners) l();
};

function load(url: string) {
  if (got.has(url)) return;
  got.set(url, LOADING);
  void fetch(url)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${r.status}`))))
    .then(
      (json: unknown) => got.set(url, { status: 'ready', json }),
      () => got.set(url, { status: 'failed' }),
    )
    .finally(tell);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function useFetched<T>(url: string | null, pick: (json: unknown) => T | undefined): Fetched<T> {
  const raw = useSyncExternalStore(subscribe, () => {
    if (!url) return LOADING;
    load(url);
    return got.get(url) ?? LOADING;
  });
  if (raw.status !== 'ready') return raw;
  let out = picked.get(raw) as Fetched<T> | undefined;
  if (!out) {
    const data = pick(raw.json);
    out = data === undefined ? { status: 'failed' } : { status: 'ready', data };
    picked.set(raw, out);
  }
  return out;
}
