import { DEVICE_SESSION_KEY_PREFIX, keepOnDevice, keptOnDevice, tabKeyStore } from '../../../shared/device-session-key';
import { heldSchema, keptSchema, keyAskSchema, lanesGivenSchema } from './held-key';

interface PendingOrder {
  readonly key: string;
  readonly intent: Record<string, unknown>;
}

export interface HeldKey {
  readonly address: string;
  readonly privateKey: `0x${string}`;
  readonly nextTicket: number;
  readonly pendingOrder: PendingOrder | null;
  readonly lane?: string;
  readonly session?: string;
}

export type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
export const storeKey = (userId: string) => `${DEVICE_SESSION_KEY_PREFIX}${userId}`;
export function storage(): Storage | null {
  return tabKeyStore();
}

export function heldKey(userId: string, store: Storage | null = storage()): HeldKey | null {
  try {
    const raw = store?.getItem(storeKey(userId));
    if (!raw && store === storage()) return fromLastVisit(userId, store);
    const parsed = raw ? heldSchema.safeParse(JSON.parse(raw)) : null;
    return parsed?.success ? { ...parsed.data, privateKey: parsed.data.privateKey as `0x${string}` } : null;
  } catch {
    return null;
  }
}

/**
 * Each page that takes the kept key up counts its orders in a lane no other page has. Two windows that open together would
 * otherwise give two orders the same key, and the second would be answered with the first one's outcome.
 */
const ownLane = () => String(crypto.getRandomValues(new Uint8Array(6)).reduce((n, byte) => n * 256 + byte, 0) + 1);

function fromLastVisit(userId: string, store: Storage | null): HeldKey | null {
  const raw = keptOnDevice(userId);
  const kept = raw ? keptSchema.safeParse(JSON.parse(raw)) : null;
  if (!kept?.success) return null;
  const privateKey = kept.data.privateKey as `0x${string}`;
  return keepKey(userId, { ...kept.data, privateKey, nextTicket: 1, pendingOrder: null, lane: ownLane() }, store);
}

let mayKeep = false;
/** What the server's last answer about the trading session says (`keptInBrowser`): true on the beta, and nowhere else. */
export function letBrowserKeep(may: boolean): void {
  mayKeep = may;
}

/** Keeps the key for the next visit: never its orders, which belong to this page. */
export function keepForNextVisit(userId: string, key: HeldKey | null): void {
  keepOnDevice(
    userId,
    mayKeep && key?.session ? JSON.stringify({ address: key.address, privateKey: key.privateKey, session: key.session }) : null,
  );
}

export function keepKey(userId: string, key: HeldKey, store: Storage | null = storage()): HeldKey {
  try {
    store?.setItem(storeKey(userId), JSON.stringify(key));
  } catch {}
  return key;
}

export type KeyChannel = {
  postMessage: (message: unknown) => void;
  close: () => void;
  onmessage: ((event: { data: unknown }) => void) | null;
};
const SESSION_KEY_CHANNEL = 'intafaced.venue-session-key';
export function browserChannel(): KeyChannel | null {
  try {
    if (typeof BroadcastChannel === 'undefined') return null;
    const channel = new BroadcastChannel(SESSION_KEY_CHANNEL);
    let heard: KeyChannel['onmessage'] = null;
    return {
      postMessage: (message) => channel.postMessage(message),
      close: () => channel.close(),
      get onmessage() {
        return heard;
      },
      set onmessage(handler) {
        heard = handler;
        channel.onmessage = handler ? (event) => handler({ data: event.data }) : null;
      },
    };
  } catch {
    return null;
  }
}
export type ChannelDeps = { open?: () => KeyChannel | null; store?: Storage | null };
const lanesKey = (userId: string) => `${storeKey(userId)}:lanes`;

function nextLane(userId: string, held: HeldKey, store: Storage | null): string {
  let given = 0;
  try {
    const raw = store?.getItem(lanesKey(userId));
    const parsed = raw ? lanesGivenSchema.safeParse(JSON.parse(raw)) : null;
    if (parsed?.success && parsed.data.address === held.address) given = parsed.data.given;
    store?.setItem(lanesKey(userId), JSON.stringify({ address: held.address, given: given + 1 }));
  } catch {}
  return held.lane ? `${held.lane}.${given + 1}` : `${given + 1}`;
}

const text = new TextEncoder();
export const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export const fromHex = (value: string): Uint8Array<ArrayBuffer> => Uint8Array.from(value.match(/../g) ?? [], (b) => parseInt(b, 16));
export async function derived(purpose: 'ask' | 'give', ask: string, session: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(`intafaced.venue-session-key\n${purpose}\n${ask}\n${session}`)));
}
export const sealKey = async (ask: string, session: string) =>
  crypto.subtle.importKey('raw', await derived('give', ask, session), 'AES-GCM', false, ['encrypt', 'decrypt']);

export function answerSessionKeyAsks({ open = browserChannel, store = storage() }: ChannelDeps = {}): () => void {
  const channel = open();
  if (!channel) return () => {};
  channel.onmessage = (event) => {
    const ask = keyAskSchema.safeParse(event.data);
    if (!ask.success) return;
    const held = heldKey(ask.data.userId, store);
    const session = held?.session;
    if (!held || !session || held.address !== ask.data.address) return;
    void (async () => {
      if (toHex(await derived('ask', ask.data.ask, session)) !== ask.data.proof) return;
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const given = JSON.stringify({ privateKey: held.privateKey, lane: nextLane(ask.data.userId, held, store) });
      const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(ask.data.ask, session), text.encode(given));
      channel.postMessage({ type: 'give', ask: ask.data.ask, iv: toHex(iv), sealed: toHex(new Uint8Array(sealed)) });
    })().catch(() => {});
  };
  return () => channel.close();
}
