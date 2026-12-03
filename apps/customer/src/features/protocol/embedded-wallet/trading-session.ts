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
import { isRecord } from '@intafaced/contracts/guards';
import { keccak256, stringToHex } from 'viem';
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

export type ExpectedOwnerAction =
  | { readonly kind: 'approve_agent'; readonly agentAddress: string }
  | { readonly kind: 'revoke_agent'; readonly agentAddress: string }
  | { readonly kind: 'approve_builder_fee'; readonly builder: string; readonly maxFeeBps: string };

export interface OwnerActionContext {
  readonly owner: string;
  readonly venueId: string;
  readonly test: boolean;
}

type FieldDef = { readonly name: string; readonly type: string };

const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;
const SESSION_KEY_NAME = 'trading-session';
const SESSION_KEY_NAME_RE = /^trading-session(?: valid_until \d+)?$/;
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const REVOKE_STAND_IN_MS = 24n * 60n * 60n * 1000n;
const MAX_UINT64 = 0xffffffffffffffffn;

const HL_DOMAIN_FIELDS: readonly FieldDef[] = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
const HL_APPROVE_AGENT_FIELDS: readonly FieldDef[] = [
  { name: 'hyperliquidChain', type: 'string' },
  { name: 'agentAddress', type: 'address' },
  { name: 'agentName', type: 'string' },
  { name: 'nonce', type: 'uint64' },
];
const HL_APPROVE_BUILDER_FEE_FIELDS: readonly FieldDef[] = [
  { name: 'hyperliquidChain', type: 'string' },
  { name: 'maxFeeRate', type: 'string' },
  { name: 'builder', type: 'address' },
  { name: 'nonce', type: 'uint64' },
];

const SIM_DOMAIN_FIELDS: readonly FieldDef[] = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
];
const SIM_ACTION_FIELDS: readonly FieldDef[] = [
  { name: 'venue', type: 'string' },
  { name: 'owner', type: 'string' },
  { name: 'subAccount', type: 'string' },
  { name: 'signer', type: 'string' },
  { name: 'signerRole', type: 'string' },
  { name: 'kind', type: 'string' },
  { name: 'payload', type: 'string' },
  { name: 'nonce', type: 'string' },
];

function exactKeys(record: Record<string, unknown>, allowed: readonly string[]): boolean {
  const keys = Object.keys(record);
  return keys.length === allowed.length && allowed.every((k) => Object.hasOwn(record, k));
}

function exactFields(fields: unknown, expected: readonly FieldDef[]): boolean {
  if (!Array.isArray(fields) || fields.length !== expected.length) return false;
  return expected.every((e, i) => {
    const f = fields[i];
    return isRecord(f) && exactKeys(f, ['name', 'type']) && f.name === e.name && f.type === e.type;
  });
}

function typesMatch(types: unknown, primaryType: string, expectedFields: readonly FieldDef[], domainFields: readonly FieldDef[]): boolean {
  if (!isRecord(types)) return false;
  for (const key of Object.keys(types)) {
    if (key === primaryType) {
      if (!exactFields(types[key], expectedFields)) return false;
    } else if (key === 'EIP712Domain') {
      if (!exactFields(types[key], domainFields)) return false;
    } else {
      return false;
    }
  }
  return Object.hasOwn(types, primaryType);
}

function sameAddress(actual: unknown, expected: string): boolean {
  return (
    typeof actual === 'string' && ADDRESS_RE.test(actual) && ADDRESS_RE.test(expected) && actual.toLowerCase() === expected.toLowerCase()
  );
}

function positiveChainId(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function parseUint64(value: unknown): bigint | null {
  if (typeof value === 'bigint') return value >= 0n && value <= MAX_UINT64 ? value : null;
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  if (typeof value === 'string' && /^(?:0|[1-9]\d*)$/.test(value)) {
    const parsed = BigInt(value);
    return parsed <= MAX_UINT64 ? parsed : null;
  }
  return null;
}

function scaleDecimal(value: string): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,18}))?$/.exec(value);
  if (!m) return null;
  return BigInt(m[1]!) * 10n ** 18n + BigInt((m[2] ?? '').padEnd(18, '0'));
}

function sameDecimal(a: string, b: string): boolean {
  const x = scaleDecimal(a);
  const y = scaleDecimal(b.trim());
  return x !== null && y !== null && x === y;
}

function matchesPercentBps(maxFeeRate: string, maxFeeBps: string): boolean {
  if (!/^\d+(?:\.\d{1,18})?%$/.test(maxFeeRate)) return false;
  const percent = scaleDecimal(maxFeeRate.slice(0, -1));
  const bps = scaleDecimal(maxFeeBps.trim());
  return percent !== null && bps !== null && percent * 100n === bps;
}

function keylessStandIn(revoked: string, nonce: string): string {
  return `0x${keccak256(stringToHex(`intafaced hyperliquid revoked agent ${revoked.toLowerCase()} ${nonce}`)).slice(-40)}`;
}

function matchesHyperliquid(
  domain: Record<string, unknown>,
  types: unknown,
  primaryType: unknown,
  message: Record<string, unknown>,
  expected: ExpectedOwnerAction,
  context: OwnerActionContext,
): boolean {
  if (!exactKeys(domain, ['name', 'version', 'chainId', 'verifyingContract'])) return false;
  if (domain.name !== 'HyperliquidSignTransaction' || domain.version !== '1') return false;
  if (!positiveChainId(domain.chainId) || !sameAddress(domain.verifyingContract, ZERO_ADDRESS)) return false;

  const expectedChain = context.test ? 'Testnet' : 'Mainnet';
  if (expected.kind === 'approve_agent' || expected.kind === 'revoke_agent') {
    if (primaryType !== 'HyperliquidTransaction:ApproveAgent') return false;
    if (!typesMatch(types, 'HyperliquidTransaction:ApproveAgent', HL_APPROVE_AGENT_FIELDS, HL_DOMAIN_FIELDS)) return false;
    if (!exactKeys(message, ['hyperliquidChain', 'agentAddress', 'agentName', 'nonce'])) return false;
    if (message.hyperliquidChain !== expectedChain) return false;
    const nonce = parseUint64(message.nonce);
    if (nonce === null) return false;
    if (expected.kind === 'approve_agent') {
      return (
        sameAddress(message.agentAddress, expected.agentAddress) &&
        typeof message.agentName === 'string' &&
        SESSION_KEY_NAME_RE.test(message.agentName)
      );
    }
    const standIn = keylessStandIn(expected.agentAddress, nonce.toString());
    return (
      sameAddress(message.agentAddress, standIn) &&
      message.agentName === `${SESSION_KEY_NAME} valid_until ${(nonce + REVOKE_STAND_IN_MS).toString()}`
    );
  }

  if (primaryType !== 'HyperliquidTransaction:ApproveBuilderFee') return false;
  if (!typesMatch(types, 'HyperliquidTransaction:ApproveBuilderFee', HL_APPROVE_BUILDER_FEE_FIELDS, HL_DOMAIN_FIELDS)) return false;
  if (!exactKeys(message, ['hyperliquidChain', 'maxFeeRate', 'builder', 'nonce'])) return false;
  if (message.hyperliquidChain !== expectedChain) return false;
  if (parseUint64(message.nonce) === null) return false;
  return (
    sameAddress(message.builder, expected.builder) &&
    typeof message.maxFeeRate === 'string' &&
    matchesPercentBps(message.maxFeeRate, expected.maxFeeBps)
  );
}

function matchesTestSimulator(
  domain: Record<string, unknown>,
  types: unknown,
  primaryType: unknown,
  message: Record<string, unknown>,
  expected: ExpectedOwnerAction,
  context: OwnerActionContext,
): boolean {
  if (!context.test) return false;
  if (!exactKeys(domain, ['name', 'version', 'chainId'])) return false;
  if (domain.name !== 'INTAFACED TEST venue simulator' || domain.version !== '1') return false;
  if (!positiveChainId(domain.chainId)) return false;
  if (primaryType !== 'Action') return false;
  if (!typesMatch(types, 'Action', SIM_ACTION_FIELDS, SIM_DOMAIN_FIELDS)) return false;
  if (!exactKeys(message, ['venue', 'owner', 'subAccount', 'signer', 'signerRole', 'kind', 'payload', 'nonce'])) return false;
  if (message.venue !== context.venueId) return false;
  if (!sameAddress(message.owner, context.owner) || message.subAccount !== '') return false;
  if (!sameAddress(message.signer, context.owner) || message.signerRole !== 'owner') return false;
  if (message.kind !== expected.kind) return false;
  if (typeof message.nonce !== 'string' || message.nonce.length === 0) return false;
  if (typeof message.payload !== 'string') return false;

  let payload: unknown;
  try {
    payload = JSON.parse(message.payload);
  } catch {
    return false;
  }
  if (!isRecord(payload) || payload.kind !== expected.kind) return false;

  if (expected.kind === 'approve_agent') {
    return (
      exactKeys(payload, ['kind', 'agentAddress', 'agentName', 'validUntil']) &&
      sameAddress(payload.agentAddress, expected.agentAddress) &&
      payload.agentName === SESSION_KEY_NAME &&
      (payload.validUntil === null || (typeof payload.validUntil === 'string' && !Number.isNaN(Date.parse(payload.validUntil))))
    );
  }
  if (expected.kind === 'revoke_agent') {
    return exactKeys(payload, ['kind', 'agentAddress']) && sameAddress(payload.agentAddress, expected.agentAddress);
  }
  return (
    exactKeys(payload, ['kind', 'builder', 'maxFeeBps']) &&
    sameAddress(payload.builder, expected.builder) &&
    typeof payload.maxFeeBps === 'string' &&
    sameDecimal(payload.maxFeeBps, expected.maxFeeBps)
  );
}

export function matchesOwnerActionTypedData(typedData: unknown, expected: ExpectedOwnerAction, context: OwnerActionContext): boolean {
  if (!isRecord(typedData) || !exactKeys(typedData, ['domain', 'types', 'primaryType', 'message'])) return false;
  if (!isRecord(typedData.domain) || !isRecord(typedData.message)) return false;
  if (typedData.domain.name === 'HyperliquidSignTransaction') {
    return matchesHyperliquid(typedData.domain, typedData.types, typedData.primaryType, typedData.message, expected, context);
  }
  if (typedData.domain.name === 'INTAFACED TEST venue simulator') {
    return matchesTestSimulator(typedData.domain, typedData.types, typedData.primaryType, typedData.message, expected, context);
  }
  return false;
}
