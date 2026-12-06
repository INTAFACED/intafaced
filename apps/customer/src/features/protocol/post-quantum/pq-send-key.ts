import { pqSendKey } from './post-quantum-api';

/**
 * The key of a send into the post-quantum account whose outcome the venue has not answered definitely. It is
 * kept on this device, not in the room, so a reload or a return to the room reuses it: the venue dedupes on the key, so
 * pressing again is the same send, never a second one. It is forgotten only once the venue answers definitely, or a
 * step proves nothing reached it.
 */
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const slot = (owner: string, account: string) => `pq-send-unknown:${owner.toLowerCase()}:${account.toLowerCase()}`;

/** The kept key for this wallet's sends into this account, or null; anything else stored there reads as none. */
export function keptPqSendKey(owner: string, account: string, storage: Store = localStorage): string | null {
  try {
    const kept = storage.getItem(slot(owner, account));
    return kept !== null && kept.startsWith(`pq-send:${owner.toLowerCase()}:`) ? kept : null;
  } catch {
    return null;
  }
}

/**
 * The key this send goes under: the kept one, else a new one, written down before anything is sent. Null when it
 * cannot be written: a send whose key cannot be kept must not be sent.
 */
export function holdPqSendKey(owner: string, account: string, now: number, storage: Store = localStorage): string | null {
  const key = keptPqSendKey(owner, account, storage) ?? pqSendKey(owner, now);
  try {
    storage.setItem(slot(owner, account), key);
  } catch {
    return null;
  }
  return keptPqSendKey(owner, account, storage) === key ? key : null;
}

/** Forget the kept key once its send is answered definitely, only if it is still that send's key. */
export function forgetPqSendKey(owner: string, account: string, key: string, storage: Store = localStorage): void {
  try {
    if (storage.getItem(slot(owner, account)) === key) storage.removeItem(slot(owner, account));
  } catch {
    // A key that cannot be removed stays: the next press reuses it, which is the safe side.
  }
}
