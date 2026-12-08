import { DEVICE_SESSION_KEY_PREFIX, tabKeyStore } from '../../../shared/device-session-key';
import { heldSchema, keyAskSchema, lanesGivenSchema } from './held-key';

/**
 * The trading session key as this tab keeps it, and the same-origin channel the person's tabs share it on
 * (trading-session.ts says how the session works). In a file of its own, with no signing code, because the app starts
 * answering the other tabs' asks on its first page (main.tsx): the key's signing library loads only where a session
 * is made or used.
 */

/** An order sent with no definite answer yet: the next press re-sends this same order, whatever the form now says. */
interface PendingOrder {
  readonly key: string;
  readonly intent: Record<string, unknown>;
}

export interface HeldKey {
  readonly address: string;
  readonly privateKey: `0x${string}`;
  /** The session ticket's next order count: kept with the key, so no order in this tab reuses a business key; a reload loses both, and the tab's next key is a new lane or session. */
  readonly nextTicket: number;
  readonly pendingOrder: PendingOrder | null;
  /** This tab's own ticket lane under the key ('' for the tab that made it), so two tabs never number one order alike. */
  readonly lane?: string;
  /** svc-trade's key for the session this key was last read live in: what the person's other tabs prove they know. */
  readonly session?: string;
}

export type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
export const storeKey = (userId: string) => `${DEVICE_SESSION_KEY_PREFIX}${userId}`;
export function storage(): Storage | null {
  return tabKeyStore();
}

/** The key this tab holds for the person, if any. */
export function heldKey(userId: string, store: Storage | null = storage()): HeldKey | null {
  try {
    const raw = store?.getItem(storeKey(userId));
    const parsed = raw ? heldSchema.safeParse(JSON.parse(raw)) : null;
    return parsed?.success ? { ...parsed.data, privateKey: parsed.data.privateKey as `0x${string}` } : null;
  } catch {
    return null;
  }
}

/** Keep the key and its ticket state in this tab's memory. */
export function keepKey(userId: string, key: HeldKey, store: Storage | null = storage()): HeldKey {
  try {
    store?.setItem(storeKey(userId), JSON.stringify(key));
  } catch {
    /* a tab that cannot keep it still signs with it until it is closed or reloaded */
  }
  return key;
}

/** The browser's same-origin channel between this person's tabs: nothing on it reaches a server. */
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

/** The next lane under `held` for a tab this one hands the key to: `1`, `2`, … under the maker, `1.1` under lane `1`. */
function nextLane(userId: string, held: HeldKey, store: Storage | null): string {
  let given = 0;
  try {
    const raw = store?.getItem(lanesKey(userId));
    const parsed = raw ? lanesGivenSchema.safeParse(JSON.parse(raw)) : null;
    if (parsed?.success && parsed.data.address === held.address) given = parsed.data.given;
    store?.setItem(lanesKey(userId), JSON.stringify({ address: held.address, given: given + 1 }));
  } catch {
    /* a tab that cannot count its lanes still hands on a distinct one this time */
  }
  return held.lane ? `${held.lane}.${given + 1}` : `${given + 1}`;
}

const text = new TextEncoder();
export const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export const fromHex = (value: string): Uint8Array<ArrayBuffer> => Uint8Array.from(value.match(/../g) ?? [], (b) => parseInt(b, 16));
/** A hash of one ask under the session's key at svc-trade: the same in every tab of this sign-in, and only there. */
export async function derived(purpose: 'ask' | 'give', ask: string, session: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(`intafaced.venue-session-key\n${purpose}\n${ask}\n${session}`)));
}
export const sealKey = async (ask: string, session: string) =>
  crypto.subtle.importKey('raw', await derived('give', ask, session), 'AES-GCM', false, ['encrypt', 'decrypt']);

/**
 * This tab answers the person's other tabs. It hands on only the key it holds for that person at that address, only
 * while that key is the one it last read live for this sign-in's session, and only to an ask that proves it read the
 * same session from svc-trade. The answer is sealed under that session, so another tab on the channel that has not read
 * it cannot open it. Started once with the app (main.tsx); a key this tab no longer holds (a sign-out, an ended
 * session) is never handed on.
 */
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
    })().catch(() => {
      /* an ask this tab cannot answer is left to the others */
    });
  };
  return () => channel.close();
}
