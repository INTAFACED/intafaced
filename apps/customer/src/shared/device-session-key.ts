export const DEVICE_SESSION_KEY_PREFIX = 'intafaced.venue-session-key:';

export type KeyStore = Pick<globalThis.Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

function memoryStore(): KeyStore {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

const KEPT_PREFIX = 'intafaced.kept-trading-key:';

function keptStore(): KeyStore | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** A key this browser keeps between visits. Only the beta's server says that it may (`keptInBrowser`), and null takes it away. */
export function keepOnDevice(userId: string, kept: string | null): void {
  try {
    if (kept === null) keptStore()?.removeItem(`${KEPT_PREFIX}${userId}`);
    else keptStore()?.setItem(`${KEPT_PREFIX}${userId}`, kept);
  } catch {}
}

export function keptOnDevice(userId: string): string | null {
  try {
    return keptStore()?.getItem(`${KEPT_PREFIX}${userId}`) ?? null;
  } catch {
    return null;
  }
}

function dropPrefixed(store: KeyStore, prefix = DEVICE_SESSION_KEY_PREFIX): void {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const k = store.key(i);
    if (k?.startsWith(prefix)) keys.push(k);
  }
  for (const k of keys) store.removeItem(k);
}

function dropStoredKeys(): void {
  try {
    if (typeof window !== 'undefined') dropPrefixed(window.sessionStorage);
  } catch {}
}

let box: KeyStore | null = null;
const onForget = new Set<() => void>();

export function onForgetDeviceSessionKeys(listener: () => void): () => void {
  onForget.add(listener);
  return () => onForget.delete(listener);
}

export function tabKeyStore(): KeyStore {
  dropStoredKeys();
  box ??= memoryStore();
  return box;
}

export function forgetDeviceSessionKeys(store: KeyStore | null = tabKeyStore()): void {
  if (store) dropPrefixed(store);
  try {
    const kept = keptStore();
    if (kept) dropPrefixed(kept, KEPT_PREFIX);
  } catch {}
  for (const listener of onForget) listener();
}
