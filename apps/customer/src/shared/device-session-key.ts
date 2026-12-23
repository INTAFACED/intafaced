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

function dropPrefixed(store: KeyStore): void {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const k = store.key(i);
    if (k?.startsWith(DEVICE_SESSION_KEY_PREFIX)) keys.push(k);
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
  for (const listener of onForget) listener();
}
