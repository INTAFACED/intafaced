import {
  builderFeeApprovalSchema,
  tradingDoorStatusSchema,
  tradingOrderByKeySchema,
  tradingPreparedSchema,
  tradingSessionPreparedSchema,
  tradingSessionStatusSchema,
  tradingSubmitSchema,
  type TradingDoorStatus,
  type TradingOrderByKey,
  type TradingPrepared,
  type TradingSessionState,
  type TradingSessionStatus,
  type TradingSessionView,
  type TradingSubmitAnswer,
} from '@intafaced/contracts/protocol-trading-session';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { ApiClient } from '../../../shared/api';
import { DEVICE_SESSION_KEY_PREFIX, tabKeyStore } from '../../../shared/device-session-key';
import { heldSchema, keyAskSchema, keyGiveSchema, keyGivenSchema, lanesGivenSchema, uncertainOrderSchema } from './held-key';

/**
 * The trading session (J-wallet-22 #8, slice D-venue-09): one approval per session, signed by the person's wallet after
 * their passkey, for a FRESH session key made here, on this device, beside the wallet provider's client. The key can
 * trade on the venue and can never withdraw or approve; orders in the session are signed by it with no passkey.
 *
 * The key never leaves this browser in a form that can sign: svc-trade is told its address only
 * (`POST /api/v1/venue/session/start`), and the key itself is kept in each tab's memory only, never where page script can
 * read it back (no sessionStorage or localStorage); a reload or closed tab loses it, and a sign-out drops it at once
 * (shared/device-session-key.ts). The venue keeps one
 * key per account, so the person's other tabs share it rather than each approving its own: a tab that sees the live
 * session under a key it does not hold asks the browser's other tabs for it over a same-origin channel
 * (`keyFromOtherTab`, answered by `answerSessionKeyAsks`). It is used only
 * while svc-trade's record for THIS sign-in names the same address and the venue lists it live; after a sign-out the
 * next sign-in has no session, and the next session approves a new key. A key once used is never approved again (svc-trade refuses it).
 */

export type {
  TradingDoorStatus as DoorStatus,
  TradingOrderByKey as OrderByKey,
  TradingPrepared as Prepared,
  TradingSessionState as SessionState,
  TradingSessionStatus as SessionStatus,
  TradingSessionView as SessionView,
  TradingSubmitAnswer as SubmitAnswer,
};

export interface VenueSignature {
  readonly digest: string;
  readonly signature: string;
  readonly signedBy: string;
}

export function createTradingSessionApi(api: ApiClient) {
  const owner = (address: string) => ({ owner: address.toLowerCase() });
  return {
    door: (signal?: AbortSignal) => api.rest('/venue/status', tradingDoorStatusSchema, { signal }),
    session: (address: string, signal?: AbortSignal) =>
      api.rest('/venue/session', tradingSessionStatusSchema, { query: owner(address), signal }),
    builderFeeApproval: (address: string, signal?: AbortSignal) =>
      api.rest('/venue/builder-fee-approval', builderFeeApprovalSchema, { query: owner(address), signal }),
    start: (address: string, agentAddress: string) =>
      api.rest('/venue/session/start', tradingSessionPreparedSchema, {
        method: 'POST',
        body: { ...owner(address), agentAddress },
      }),
    end: (address: string) => api.rest('/venue/session/end', tradingSessionPreparedSchema, { method: 'POST', body: owner(address) }),
    prepare: (body: unknown) => api.rest('/venue/prepare', tradingPreparedSchema, { method: 'POST', body }),
    submit: (actionKey: string, signature: VenueSignature) =>
      api.rest('/venue/submit', tradingSubmitSchema, { method: 'POST', body: { actionKey, signature } }),
    orderByKey: (actionKey: string, signal?: AbortSignal) =>
      api.rest('/venue/orders/by-key', tradingOrderByKeySchema, { query: { actionKey }, signal }),
  };
}
export type TradingSessionApi = ReturnType<typeof createTradingSessionApi>;

// ── the session key, on this device only ────────────────────────────────────────────────────────────────────────────

/** An order sent with no definite answer yet: the next press re-sends this same order, whatever the form now says. */
export interface PendingOrder {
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

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
const storeKey = (userId: string) => `${DEVICE_SESSION_KEY_PREFIX}${userId}`;
function storage(): Storage | null {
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

/** A fresh key, made here and kept in this tab's memory. Never sent anywhere or stored; its address is what svc-trade is told. */
export function freshKey(userId: string, store: Storage | null = storage(), make: () => `0x${string}` = generatePrivateKey): HeldKey {
  const privateKey = make();
  return keepKey(
    userId,
    { address: privateKeyToAccount(privateKey).address.toLowerCase(), privateKey, nextTicket: 1, pendingOrder: null, lane: '' },
    store,
  );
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

export function dropKey(userId: string, store: Storage | null = storage()): void {
  try {
    store?.removeItem(storeKey(userId));
  } catch {
    /* nothing kept */
  }
}

/**
 * Whether the key this tab holds is this sign-in's session key: svc-trade's record for this sign-in names the same
 * address. A key for an approval still out (awaiting the wallet, or sent with no answer) is kept, so the retry is the
 * same approval. Any other key (a session that ended, expired or was replaced, or one from an earlier sign-in) is
 * dropped and never offered again: the next session makes a new one.
 */
export function keyFor(current: TradingSessionView | null, held: HeldKey | null): 'use' | 'pending' | 'drop' | 'none' {
  if (!held) return 'none';
  if (!current || current.agentAddress.toLowerCase() !== held.address) return 'drop';
  if (current.state === 'live') return 'use';
  if (current.state === 'awaiting_signature' || current.state === 'approving') return 'pending';
  return 'drop';
}

/** The session key signs a prepared action itself: no passkey, no provider, nothing leaves the tab but the signature. */
export async function signWithSessionKey(key: HeldKey, prepared: TradingPrepared['prepared']): Promise<VenueSignature> {
  const t = prepared.typedData as Parameters<ReturnType<typeof privateKeyToAccount>['signTypedData']>[0];
  const signature = await privateKeyToAccount(key.privateKey).signTypedData(t);
  return { digest: prepared.digest, signature, signedBy: key.address };
}

/**
 * The business key of one order from the session's ticket: the session, the tab's lane under the key and the ticket's
 * own count, never a random id.
 */
export const orderKey = (userId: string, sessionId: string, ticket: number, lane = '') =>
  `order:${userId}:session:${sessionId}:${lane ? `${lane}-` : ''}${ticket}`;

// ── the one key, shared by the person's tabs ────────────────────────────────────────────────────────────────────────

/** The browser's same-origin channel between this person's tabs: nothing on it reaches a server. */
export type KeyChannel = {
  postMessage: (message: unknown) => void;
  close: () => void;
  onmessage: ((event: { data: unknown }) => void) | null;
};
const SESSION_KEY_CHANNEL = 'intafaced.venue-session-key';
function browserChannel(): KeyChannel | null {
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
type ChannelDeps = { open?: () => KeyChannel | null; store?: Storage | null };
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
const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (value: string): Uint8Array<ArrayBuffer> => Uint8Array.from(value.match(/../g) ?? [], (b) => parseInt(b, 16));
/** A hash of one ask under the session's key at svc-trade: the same in every tab of this sign-in, and only there. */
async function derived(purpose: 'ask' | 'give', ask: string, session: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', text.encode(`intafaced.venue-session-key\n${purpose}\n${ask}\n${session}`)));
}
const sealKey = async (ask: string, session: string) =>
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

/**
 * The live session key at `address`, from another of the person's tabs, kept in this tab with its own lane; null when
 * no tab answers within `waitMs`. `session` is svc-trade's key for this sign-in's live session, as this tab read it:
 * the ask proves it, and only an answer sealed under it opens. An answer whose key does not sign for that address is
 * not taken.
 */
export async function keyFromOtherTab(
  userId: string,
  address: string,
  session: string,
  { open = browserChannel, store = storage(), waitMs = 750 }: ChannelDeps & { waitMs?: number } = {},
): Promise<HeldKey | null> {
  const channel = open();
  if (!channel) return null;
  const wanted = address.toLowerCase();
  // The reply's address on the channel, never a business key: it only pairs this ask with its answer.
  const ask = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const proof = toHex(await derived('ask', ask, session));
  const key = await sealKey(ask, session);
  return new Promise((resolve) => {
    const done = (found: HeldKey | null) => {
      clearTimeout(timer);
      channel.onmessage = null;
      channel.close();
      resolve(found);
    };
    const timer = setTimeout(() => done(null), waitMs);
    const opened = async (iv: string, sealed: string) => {
      try {
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromHex(iv) }, key, fromHex(sealed));
        const given = keyGivenSchema.safeParse(JSON.parse(new TextDecoder().decode(plain)));
        return given.success ? given.data : null;
      } catch {
        return null;
      }
    };
    channel.onmessage = (event) => {
      const give = keyGiveSchema.safeParse(event.data);
      if (!give.success || give.data.ask !== ask) return;
      void opened(give.data.iv, give.data.sealed).then((given) => {
        if (!given) return;
        const privateKey = given.privateKey as `0x${string}`;
        if (privateKeyToAccount(privateKey).address.toLowerCase() !== wanted) return;
        const mine = heldKey(userId, store);
        done(
          mine?.address === wanted
            ? mine
            : keepKey(userId, { address: wanted, privateKey, nextTicket: 1, pendingOrder: null, lane: given.lane, session }, store),
        );
      });
    };
    channel.postMessage({ type: 'ask', ask, userId, address: wanted, proof });
  });
}

/**
 * The key this tab holds is this sign-in's live session key: it is kept with svc-trade's key for that session, which
 * is what lets this tab hand it to the person's other tabs. Null when nothing changes.
 */
export function bindLiveKey(
  userId: string,
  current: TradingSessionView | null,
  held: HeldKey | null,
  store: Storage | null = storage(),
): HeldKey | null {
  if (!current || !held || keyFor(current, held) !== 'use' || held.session === current.actionKey) return null;
  return keepKey(userId, { ...held, session: current.actionKey }, store);
}

/** This sign-in's session is live under a key this tab does not hold: the key another tab holds, if one does. */
export function joinLiveSession(
  userId: string,
  current: TradingSessionView | null,
  held: HeldKey | null,
  join: (address: string, session: string) => Promise<HeldKey | null> = (address, session) => keyFromOtherTab(userId, address, session),
): Promise<HeldKey | null> {
  if (current?.state !== 'live' || keyFor(current, held) === 'use') return Promise.resolve(null);
  return join(current.agentAddress, current.actionKey);
}

/**
 * The business key and owner address of an order whose answer was not definite: kept in this tab's sessionStorage under
 * its own prefix (never the session key's), with zero key material, so a reload that drops the in-memory session key
 * still reads back the order's real outcome by its business key instead of offering a second order.
 */
export interface UncertainOrder {
  readonly key: string;
  readonly owner: string;
}

const UNCERTAIN_ORDER_PREFIX = 'intafaced.venue-pending-order:';
const uncertainOrderKey = (userId: string) => `${UNCERTAIN_ORDER_PREFIX}${userId}`;
function tabSessionStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readUncertainOrder(userId: string, store: Storage | null = tabSessionStorage()): UncertainOrder | null {
  try {
    const raw = store?.getItem(uncertainOrderKey(userId));
    const parsed = raw ? uncertainOrderSchema.safeParse(JSON.parse(raw)) : null;
    return parsed?.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function keepUncertainOrder(userId: string, order: UncertainOrder, store: Storage | null = tabSessionStorage()): UncertainOrder {
  const clean: UncertainOrder = { key: order.key, owner: order.owner.toLowerCase() };
  try {
    store?.setItem(uncertainOrderKey(userId), JSON.stringify(clean));
  } catch {
    return clean;
  }
  return clean;
}

export function dropUncertainOrder(userId: string, store: Storage | null = tabSessionStorage()): void {
  try {
    store?.removeItem(uncertainOrderKey(userId));
  } catch {
    return;
  }
}
