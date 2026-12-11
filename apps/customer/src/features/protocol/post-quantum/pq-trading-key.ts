import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { z } from 'zod';
import { DEVICE_SESSION_KEY_PREFIX, tabKeyStore, type KeyStore } from '../../../shared/device-session-key';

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

export function freshTradingKey(): { address: string; privateKey: `0x${string}` } {
  const privateKey = generatePrivateKey();
  return { address: privateKeyToAccount(privateKey).address.toLowerCase(), privateKey };
}

export function keepTrip(trip: PqTrip, store: Storage | null = session()): void {
  try {
    store?.setItem(TRIP_KEY, JSON.stringify(trip));
  } catch {
  }
}

export function readTrip(store: Storage | null = session()): PqTrip | null {
  try {
    const raw = store?.getItem(TRIP_KEY) ?? null;
    const parsed = raw ? tripSchema.safeParse(JSON.parse(raw)) : null;
    return parsed?.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function dropTrip(store: Storage | null = session()): void {
  try {
    store?.removeItem(TRIP_KEY);
  } catch {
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

export const pqOrderKey = (userId: string, key: Pick<PqLiveKey, 'address' | 'nextTicket'>) =>
  `order:${userId}:pq:${key.address}:${key.nextTicket}`;
