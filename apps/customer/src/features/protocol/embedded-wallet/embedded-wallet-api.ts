import {
  PROTOCOL_EMBEDDED_WALLET_REFUSALS,
  WALLET_NODE_DOWN,
  WALLET_SEND_FEE,
  WALLET_SEND_REAL_NETWORK,
  WALLET_SEND_TOO_MANY,
  protocolEmbeddedWalletReadInputSchema,
  type EmbeddedWalletPasskey,
  type ProtocolEmbeddedWalletStatus,
} from '@intafaced/contracts/protocol-embedded-wallet';
import {
  PROTOCOL_EMBEDDED_WALLET_BACKED_UP,
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_HANDED_IN,
  PROTOCOL_EMBEDDED_WALLET_MAY_SIGN,
  PROTOCOL_EMBEDDED_WALLET_READ,
  PROTOCOL_EMBEDDED_WALLET_SEND,
  PROTOCOL_EMBEDDED_WALLET_SIGNED,
  PROTOCOL_EMBEDDED_WALLET_STATUS,
} from '@intafaced/contracts/protocol-wallet-procedures';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { onWalletLeaving } from './leaving';
import type { WalletDoor } from './owner-transaction';
import type { ClientFailure, NodeRead } from './provider-client';

const keepSessionFor = PROTOCOL_EMBEDDED_WALLET_REFUSALS;
const SHARED_STATUS_TTL_MS = 30_000;

interface SharedStatusEntry {
  generation: number;
  inFlight: Promise<ApiResult<ProtocolEmbeddedWalletStatus>> | null;
  status: ProtocolEmbeddedWalletStatus | null;
  at: number;
}

let statusGeneration = 0;
let sharedStatuses = new WeakMap<Pick<ApiClient, 'call'>, SharedStatusEntry>();

onWalletLeaving(() => {
  statusGeneration += 1;
  sharedStatuses = new WeakMap();
});

function awaitWithSignal<T>(flight: Promise<ApiResult<T>>, signal?: AbortSignal): Promise<ApiResult<T>> {
  if (!signal) return flight;
  if (signal.aborted) return Promise.resolve({ ok: false, reason: 'aborted', message: 'Request cancelled.' });
  return new Promise((resolve) => {
    const onAbort = () => resolve({ ok: false, reason: 'aborted', message: 'Request cancelled.' });
    signal.addEventListener('abort', onAbort, { once: true });
    void flight.then((result) => {
      signal.removeEventListener('abort', onAbort);
      if (!signal.aborted) resolve(result);
    });
  });
}

function storeStatus(api: Pick<ApiClient, 'call'>, generation: number, data: ProtocolEmbeddedWalletStatus): void {
  if (generation !== statusGeneration) return;
  const entry = sharedStatuses.get(api) ?? { generation, inFlight: null, status: null, at: 0 };
  if (entry.generation !== generation) {
    entry.generation = generation;
    entry.inFlight = null;
  }
  entry.status = data;
  entry.at = Date.now();
  sharedStatuses.set(api, entry);
}

export function forgetEmbeddedWalletStatus(api: Pick<ApiClient, 'call'>): void {
  sharedStatuses.delete(api);
}

export function readSharedEmbeddedStatus(
  api: Pick<ApiClient, 'call'>,
  signal?: AbortSignal,
): Promise<ApiResult<ProtocolEmbeddedWalletStatus>> {
  const gen = statusGeneration;
  let entry = sharedStatuses.get(api);
  if (entry && entry.generation !== gen) {
    sharedStatuses.delete(api);
    entry = undefined;
  }
  if (entry?.status && Date.now() - entry.at < SHARED_STATUS_TTL_MS) {
    return Promise.resolve({ ok: true, data: entry.status });
  }
  if (entry?.inFlight) return awaitWithSignal(entry.inFlight, signal);
  const next: SharedStatusEntry = entry ?? { generation: gen, inFlight: null, status: null, at: 0 };
  const flight = api.call(PROTOCOL_EMBEDDED_WALLET_STATUS, undefined, { keepSessionFor }).then((result) => {
    if (next.inFlight === flight) next.inFlight = null;
    if (result.ok && statusGeneration === gen && sharedStatuses.get(api) === next) {
      next.status = result.data;
      next.at = Date.now();
    }
    return result;
  });
  next.inFlight = flight;
  sharedStatuses.set(api, next);
  return awaitWithSignal(flight, signal);
}

const FAILS: Readonly<Record<string, ClientFailure>> = {
  [WALLET_SEND_REAL_NETWORK]: 'real_network',
  [WALLET_SEND_TOO_MANY]: 'busy',
  [WALLET_SEND_FEE]: 'fee_rose',
  [WALLET_NODE_DOWN]: 'down',
  'wallet.paid_signatures_spent': 'share_used',
  'wallet.paid_signatures_gone': 'spent',
  'wallet.paid_signatures_open': 'busy',
  'edge.rate_limited': 'busy',
};
/** Only what our service or its door turned away in so many words surely went nowhere. */
const turnedAway = (result: Extract<ApiResult<unknown>, { ok: false }>): boolean =>
  PROTOCOL_EMBEDDED_WALLET_REFUSALS.some((code) => code === result.code) ||
  (result.reason !== 'uncertain' && (result.sent === false || result.reason === 'unauthorized' || result.reason === 'forbidden'));

export function createEmbeddedWalletApi(api: Pick<ApiClient, 'call'>) {
  const plain: NodeRead = async (method, params, chainId) => {
    const ask = protocolEmbeddedWalletReadInputSchema.safeParse({ chainId, method, params });
    if (!ask.success) return undefined;
    const answer = await api.call(PROTOCOL_EMBEDDED_WALLET_READ, ask.data, { keepSessionFor }).catch(() => null);
    return answer?.ok && answer.data.error === null ? (answer.data.result ?? null) : undefined;
  };
  const door: WalletDoor = {
    async maySign(what) {
      const said = await api.call(PROTOCOL_EMBEDDED_WALLET_MAY_SIGN, what, { keepSessionFor });
      return said.ok ? null : (FAILS[said.code ?? ''] ?? (turnedAway(said) ? 'refused' : 'down'));
    },
    async signed(hash, signature) {
      const said = await api.call(PROTOCOL_EMBEDDED_WALLET_SIGNED, { hash, signature }, { keepSessionFor });
      // What is left is another number now, and whoever looks at it next has to see that one.
      if (said.ok && said.data.counted) forgetEmbeddedWalletStatus(api);
    },
    async handedIn(chainId) {
      const said = await api.call(PROTOCOL_EMBEDDED_WALLET_HANDED_IN, { chainId }, { keepSessionFor });
      if (!said.ok) return null;
      const now = Date.now();
      return {
        wallet: said.data.wallet,
        handed: said.data.handedIn.map(({ agoMs, maxFeePerGas, maxPriorityFeePerGas, ...one }) => ({
          ...one,
          maxFeePerGas: BigInt(maxFeePerGas),
          maxPriorityFeePerGas: BigInt(maxPriorityFeePerGas),
          at: now - agoMs,
        })),
      };
    },
    async handIn(chainId, signed) {
      const said = await api.call(PROTOCOL_EMBEDDED_WALLET_SEND, { chainId, signed }, { keepSessionFor });
      if (said.ok) {
        forgetEmbeddedWalletStatus(api);
        return { is: 'sent' };
      }
      if (!turnedAway(said)) return { is: 'unknown' };
      // Signed out meanwhile is no word of the network.
      const signedOut = said.reason === 'unauthorized' || said.reason === 'forbidden';
      return { is: 'no', failure: FAILS[said.code ?? ''] ?? (signedOut ? 'refused' : 'chain') };
    },
  };
  /** Only whoever is about to send asks for the next number, so what knows the ones that still wait is loaded then. */
  const read: NodeRead = async (method, params, chainId) => {
    if (method !== 'eth_getTransactionCount' || params[1] !== 'pending') return plain(method, params, chainId);
    const sending = await import('./owner-transaction').catch(() => null);
    return sending?.withNumberBack(plain, door.handedIn)(method, params, chainId);
  };
  return {
    read,
    door,
    status: async (signal?: AbortSignal) => {
      const gen = statusGeneration;
      const result = await api.call(PROTOCOL_EMBEDDED_WALLET_STATUS, undefined, { keepSessionFor, signal });
      if (result.ok) storeStatus(api, gen, result.data);
      return result;
    },
    create: async (passkey?: EmbeddedWalletPasskey) => {
      forgetEmbeddedWalletStatus(api);
      const result = await api.call(PROTOCOL_EMBEDDED_WALLET_CREATE, passkey ? { passkey } : {}, { keepSessionFor });
      forgetEmbeddedWalletStatus(api);
      return result;
    },
    /** One that opens with their sign-in, beside the wallet they have. Asked twice, it is the same one. */
    createSecond: async () => {
      forgetEmbeddedWalletStatus(api);
      const result = await api.call(PROTOCOL_EMBEDDED_WALLET_CREATE, { second: true }, { keepSessionFor });
      forgetEmbeddedWalletStatus(api);
      return result;
    },
    backedUp: async () => {
      forgetEmbeddedWalletStatus(api);
      const result = await api.call(PROTOCOL_EMBEDDED_WALLET_BACKED_UP, undefined, { keepSessionFor });
      forgetEmbeddedWalletStatus(api);
      return result;
    },
  };
}
export type EmbeddedWalletApi = ReturnType<typeof createEmbeddedWalletApi>;
