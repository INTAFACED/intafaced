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
import { onForgetDeviceSessionKeys } from '../../../shared/device-session-key';
import { keyGiveSchema, keyGivenSchema, uncertainOrderSchema } from './held-key';
import {
  browserChannel,
  derived,
  fromHex,
  heldKey as readHeldKey,
  keepForNextVisit,
  letBrowserKeep,
  keepKey as writeHeldKey,
  sealKey,
  storage,
  storeKey,
  toHex,
  type ChannelDeps,
  type HeldKey,
  type Storage,
} from './session-key-channel';

export { type HeldKey } from './session-key-channel';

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
    session: async (address: string, signal?: AbortSignal) => {
      const answer = await api.rest('/venue/session', tradingSessionStatusSchema, { query: owner(address), signal });
      if (answer.ok) letBrowserKeep(answer.data.keptInBrowser === true);
      return answer;
    },
    builderFeeApproval: (address: string, signal?: AbortSignal) =>
      api.rest('/venue/builder-fee-approval', builderFeeApprovalSchema, { query: owner(address), signal }),
    start: (address: string, agentAddress: string) =>
      api.rest('/venue/session/start', tradingSessionPreparedSchema, {
        method: 'POST',
        body: { ...owner(address), agentAddress },
      }),
    /** Without `sessionId` the one of this sign-in. */
    end: (address: string, sessionId?: string) =>
      api.rest('/venue/session/end', tradingSessionPreparedSchema, {
        method: 'POST',
        body: { ...owner(address), ...(sessionId === undefined ? {} : { sessionId }) },
      }),
    prepare: (body: unknown) => api.rest('/venue/prepare', tradingPreparedSchema, { method: 'POST', body }),
    submit: (actionKey: string, signature: VenueSignature) =>
      api.rest('/venue/submit', tradingSubmitSchema, { method: 'POST', body: { actionKey, signature } }),
    orderByKey: (actionKey: string, signal?: AbortSignal) =>
      api.rest('/venue/orders/by-key', tradingOrderByKeySchema, { query: { actionKey }, signal }),
  };
}
export type TradingSessionApi = ReturnType<typeof createTradingSessionApi>;

type ViemAccounts = typeof import('viem/accounts');
let accountsPromise: Promise<ViemAccounts> | null = null;
const accounts = (): Promise<ViemAccounts> => (accountsPromise ??= import('viem/accounts'));

const MAX_SIGNER_ACCOUNTS = 4;
const signerAccounts = new Map<`0x${string}`, PrivateKeyAccount>();
let signerGeneration = 0;
onForgetDeviceSessionKeys(() => {
  signerGeneration += 1;
  signerAccounts.clear();
});

function warmSigner(key: HeldKey | null): void {
  if (!key || typeof window === 'undefined') return;
  const gen = signerGeneration;
  void accounts()
    .then(({ privateKeyToAccount }) => {
      if (gen !== signerGeneration || signerAccounts.has(key.privateKey)) return;
      if (signerAccounts.size >= MAX_SIGNER_ACCOUNTS) {
        const oldest = signerAccounts.keys().next().value;
        if (oldest !== undefined) signerAccounts.delete(oldest);
      }
      signerAccounts.set(key.privateKey, privateKeyToAccount(key.privateKey));
    })
    .catch(() => {});
}

export function heldKey(userId: string, store: Storage | null = storage()): HeldKey | null {
  const key = readHeldKey(userId, store);
  if (key) warmSigner(key);
  return key;
}

export function keepKey(userId: string, key: HeldKey, store: Storage | null = storage()): HeldKey {
  const saved = writeHeldKey(userId, key, store);
  warmSigner(saved);
  return saved;
}

export async function unheldKey(make?: () => `0x${string}`): Promise<HeldKey> {
  const { generatePrivateKey, privateKeyToAccount } = await accounts();
  const privateKey = (make ?? generatePrivateKey)();
  return { address: privateKeyToAccount(privateKey).address.toLowerCase(), privateKey, nextTicket: 1, pendingOrder: null, lane: '' };
}

export async function freshKey(userId: string, store: Storage | null = storage(), make?: () => `0x${string}`): Promise<HeldKey> {
  return keepKey(userId, await unheldKey(make), store);
}

export function dropKey(userId: string, store: Storage | null = storage()): void {
  signerGeneration += 1;
  const existing = readHeldKey(userId, store);
  if (existing) signerAccounts.delete(existing.privateKey);
  try {
    store?.removeItem(storeKey(userId));
  } catch {}
  keepForNextVisit(userId, null);
}

export function keyFor(current: TradingSessionView | null, held: HeldKey | null): 'use' | 'pending' | 'drop' | 'none' {
  if (!held) return 'none';
  if (!current || current.agentAddress.toLowerCase() !== held.address) return 'drop';
  if (current.state === 'live') return 'use';
  if (current.state === 'awaiting_signature' || current.state === 'approving') return 'pending';
  return 'drop';
}

export async function signWithSessionKey(key: HeldKey, prepared: TradingPrepared['prepared']): Promise<VenueSignature> {
  const t = prepared.typedData as Parameters<PrivateKeyAccount['signTypedData']>[0];
  let account = signerAccounts.get(key.privateKey);
  if (!account) {
    const { privateKeyToAccount } = await accounts();
    account = privateKeyToAccount(key.privateKey);
    if (signerAccounts.size >= MAX_SIGNER_ACCOUNTS) {
      const oldest = signerAccounts.keys().next().value;
      if (oldest !== undefined) signerAccounts.delete(oldest);
    }
    signerAccounts.set(key.privateKey, account);
  }
  const signature = await account.signTypedData(t);
  return { digest: prepared.digest, signature, signedBy: key.address };
}

export const orderKey = (userId: string, sessionId: string, ticket: number, lane = '') =>
  `order:${userId}:session:${sessionId}:${lane ? `${lane}-` : ''}${ticket}`;

export async function keyFromOtherTab(
  userId: string,
  address: string,
  session: string,
  { open = browserChannel, store = storage(), waitMs = 750 }: ChannelDeps & { waitMs?: number } = {},
): Promise<HeldKey | null> {
  const channel = open();
  if (!channel) return null;
  const wanted = address.toLowerCase();
  const { privateKeyToAccount } = await accounts();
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

/** Binds the key to the session that runs on it, and leaves it for the next visit where the server lets this browser keep one. */
export function bindLiveKey(
  userId: string,
  current: TradingSessionView | null,
  held: HeldKey | null,
  store: Storage | null = storage(),
): HeldKey | null {
  if (!held) return null;
  if (!current || keyFor(current, held) !== 'use') {
    if (keyFor(current, held) === 'drop') keepForNextVisit(userId, null);
    return null;
  }
  const bound = held.session === current.actionKey ? held : keepKey(userId, { ...held, session: current.actionKey }, store);
  keepForNextVisit(userId, bound);
  return bound === held ? null : bound;
}

export function joinLiveSession(
  userId: string,
  current: TradingSessionView | null,
  held: HeldKey | null,
  join: (address: string, session: string) => Promise<HeldKey | null> = (address, session) => keyFromOtherTab(userId, address, session),
): Promise<HeldKey | null> {
  if (current?.state !== 'live' || keyFor(current, held) === 'use') return Promise.resolve(null);
  return join(current.agentAddress, current.actionKey);
}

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
