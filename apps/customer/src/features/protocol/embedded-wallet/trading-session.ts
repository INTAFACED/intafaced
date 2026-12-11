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
import type { PrivateKeyAccount } from 'viem/accounts';
import type { ApiClient } from '../../../shared/api';
import { keyGiveSchema, keyGivenSchema, uncertainOrderSchema } from './held-key';
import {
  browserChannel,
  derived,
  fromHex,
  heldKey,
  keepKey,
  sealKey,
  storage,
  storeKey,
  toHex,
  type ChannelDeps,
  type HeldKey,
  type Storage,
} from './session-key-channel';

export { heldKey, keepKey, type HeldKey } from './session-key-channel';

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

/**
 * The key's signing library, loaded when a key is made, used or taken from another tab: never with the page that only
 * shows the desk (its curve code is a large part of a phone's first download).
 */
const accounts = () => import('viem/accounts');

/** A fresh key, made here and kept in this tab's memory. Never sent anywhere or stored; its address is what svc-trade is told. */
export async function freshKey(userId: string, store: Storage | null = storage(), make?: () => `0x${string}`): Promise<HeldKey> {
  const { generatePrivateKey, privateKeyToAccount } = await accounts();
  const privateKey = (make ?? generatePrivateKey)();
  return keepKey(
    userId,
    { address: privateKeyToAccount(privateKey).address.toLowerCase(), privateKey, nextTicket: 1, pendingOrder: null, lane: '' },
    store,
  );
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
  const t = prepared.typedData as Parameters<PrivateKeyAccount['signTypedData']>[0];
  const { privateKeyToAccount } = await accounts();
  const signature = await privateKeyToAccount(key.privateKey).signTypedData(t);
  return { digest: prepared.digest, signature, signedBy: key.address };
}

/**
 * The business key of one order from the session's ticket: the session, the tab's lane under the key and the ticket's
 * own count, never a random id.
 */
export const orderKey = (userId: string, sessionId: string, ticket: number, lane = '') =>
  `order:${userId}:session:${sessionId}:${lane ? `${lane}-` : ''}${ticket}`;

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
  // Before the ask goes out, so the wait for an answer never includes the library's download.
  const { privateKeyToAccount } = await accounts();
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
