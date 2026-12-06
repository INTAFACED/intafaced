import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { z } from 'zod';
import { DEVICE_SESSION_KEY_PREFIX, tabKeyStore, type KeyStore } from '../../../shared/device-session-key';

/**
 * The post-quantum account's trading key on this device (J-wallet-27 #4): made here, its address approved by the account
 * after one of the person's passkeys signs on the separate signing page, and then it signs the account's orders and
 * cancels with no prompt. The venue refuses it every withdrawal and transfer.
 *
 * Once approved it lives in this tab's memory beside the trading session's key (shared/device-session-key.ts), so a
 * sign-out drops it at once and a reload loses it. Approval leaves the tab for the signing page and comes back to a new
 * page, so for that round trip alone the new key waits in this tab's sessionStorage (`TRIP_KEY`), with the visit it
 * belongs to; it is taken out once the page that comes back has used it, whatever the answer. A key that waited there and was never approved
 * signs nothing anywhere: the venue knows only approved keys.
 */
const TRIP_KEY = 'intafaced.pq-trading-trip';
const liveKeyName = (userId: string) => `${DEVICE_SESSION_KEY_PREFIX}pq:${userId}`;

const hex = z.string().regex(/^0x[0-9a-f]+$/);
const tripSchema = z.object({
  visit: z.string().regex(/^[0-9a-f]{32}$/),
  userId: z.string(),
  account: z.string(),
  address: z.string().regex(/^0x[0-9a-f]{40}$/),
  privateKey: hex,
  name: z.string(),
  deadline: z.string(),
  /** The key this tab traded with before, if any: shown as replaced once the venue lists the new one. */
  previous: z.string().nullable(),
});
export type PqTrip = z.infer<typeof tripSchema>;

const liveSchema = z.object({
  account: z.string(),
  address: z.string().regex(/^0x[0-9a-f]{40}$/),
  privateKey: hex,
  name: z.string(),
  nextTicket: z.number().int().positive(),
  previous: z.string().nullable(),
});
export type PqLiveKey = z.infer<typeof liveSchema>;

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
const session = (): Storage | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

/** A fresh trading key: its private half stays in this tab. */
export function freshTradingKey(): { address: string; privateKey: `0x${string}` } {
  const privateKey = generatePrivateKey();
  return { address: privateKeyToAccount(privateKey).address.toLowerCase(), privateKey };
}

export function keepTrip(trip: PqTrip, store: Storage | null = session()): void {
  try {
    store?.setItem(TRIP_KEY, JSON.stringify(trip));
  } catch {
    /* a tab that cannot keep it starts trading again after the signing page */
  }
}

/** The round trip's key, if this tab has one waiting. */
export function readTrip(store: Storage | null = session()): PqTrip | null {
  try {
    const raw = store?.getItem(TRIP_KEY) ?? null;
    const parsed = raw ? tripSchema.safeParse(JSON.parse(raw)) : null;
    return parsed?.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Takes the round trip's key out of storage, once the page that came back has used it (or found it is not for it). */
export function dropTrip(store: Storage | null = session()): void {
  try {
    store?.removeItem(TRIP_KEY);
  } catch {
    /* nothing kept */
  }
}

export function liveTradingKey(userId: string, account: string, store: KeyStore = tabKeyStore()): PqLiveKey | null {
  try {
    const raw = store.getItem(liveKeyName(userId));
    const parsed = raw ? liveSchema.safeParse(JSON.parse(raw)) : null;
    return parsed?.success && parsed.data.account === account.toLowerCase() ? parsed.data : null;
  } catch {
    return null;
  }
}

export function keepLiveKey(userId: string, key: PqLiveKey, store: KeyStore = tabKeyStore()): PqLiveKey {
  store.setItem(liveKeyName(userId), JSON.stringify(key));
  return key;
}

/** One order's business key: the person, the account's trading key and the key's own count, never a random id. */
export const pqOrderKey = (userId: string, key: Pick<PqLiveKey, 'address' | 'nextTicket'>) =>
  `order:${userId}:pq:${key.address}:${key.nextTicket}`;
