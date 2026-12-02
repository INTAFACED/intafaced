/**
 * Where a trading session's key is kept on this device (J-wallet-22 #8, slice D-venue-09;
 * features/protocol/embedded-wallet/trading-session.ts): this tab's memory, one entry per person, and nowhere else.
 * Never sessionStorage or localStorage: any script in the page can read those back as bytes, and the key signs trades as
 * the person. A reload or a closed tab loses it; the tab then joins the key from another of the person's tabs or
 * approves a new one.
 *
 * Signing out ends the session for this device: every such key is dropped from the tab at once (session-restore.ts
 * `signOut`), so nothing on the device can sign with it after the sign-out, whichever room was open. On the venue the
 * key ends at its expiry, at End trading session (the owner's `revoke_agent`), or when the next session's key replaces
 * it; the next sign-in always starts a new key.
 */
export const DEVICE_SESSION_KEY_PREFIX = 'intafaced.venue-session-key:';

/** The store a session key is kept in: this tab's memory by default; a test hands in its own. */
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

/** A session key found in this tab's sessionStorage is removed, never read. */
function dropStoredKeys(): void {
  try {
    if (typeof window !== 'undefined') dropPrefixed(window.sessionStorage);
  } catch {
    /* a tab that cannot read its storage holds nothing there */
  }
}

let box: KeyStore | null = null;

/** This tab's in-memory key store. */
export function tabKeyStore(): KeyStore {
  dropStoredKeys();
  box ??= memoryStore();
  return box;
}

/** Drop every trading-session key this tab holds. */
export function forgetDeviceSessionKeys(store: KeyStore | null = tabKeyStore()): void {
  if (store) dropPrefixed(store);
}
