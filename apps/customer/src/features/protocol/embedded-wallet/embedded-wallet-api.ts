import {
  EMBEDDED_WALLET_READS_AT_ONCE,
  PROTOCOL_EMBEDDED_WALLET_REFUSALS,
  protocolEmbeddedWalletReadAllInputSchema,
  protocolEmbeddedWalletReadInputSchema,
  type EmbeddedWalletPasskey,
  type ProtocolEmbeddedWalletBackedUp,
  type ProtocolEmbeddedWalletStatus,
} from '@intafaced/contracts/protocol-embedded-wallet';
import {
  PROTOCOL_EMBEDDED_WALLET_BACKED_UP,
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_READ,
  PROTOCOL_EMBEDDED_WALLET_READ_ALL,
  PROTOCOL_EMBEDDED_WALLET_STATUS,
  PROTOCOL_EMBEDDED_WALLET_TICKET,
} from '@intafaced/contracts/protocol-wallet-procedures';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { onWalletLeaving } from './leaving';
import type { WalletDoor } from './owner-transaction';
import type { NodeAsk, NodeRead, TicketFor } from './provider-client';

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

/** The way to our service, there at once and opened when somebody needs it. */
export const lateDoor = (opened: () => Promise<WalletDoor>): WalletDoor => ({
  maySign: async (...asked) => (await opened()).maySign(...asked),
  handedIn: async (...asked) => (await opened()).handedIn(...asked),
  open: async (...asked) => (await opened()).open(...asked),
  close: async (...asked) => (await opened()).close(...asked),
  handIn: async (...asked) => (await opened()).handIn(...asked),
  again: async (...asked) => (await opened()).again(...asked),
  kept: async () => (await (await opened()).kept?.()) ?? null,
});

export function createEmbeddedWalletApi(api: Pick<ApiClient, 'call'>) {
  const read: NodeRead = async (method, params, chainId) => {
    const ask = protocolEmbeddedWalletReadInputSchema.safeParse({ chainId, method, params });
    if (!ask.success) return undefined;
    const answer = await api.call(PROTOCOL_EMBEDDED_WALLET_READ, ask.data, { keepSessionFor }).catch(() => null);
    return answer?.ok && answer.data.error === null ? (answer.data.result ?? null) : undefined;
  };
  /** Several reads of one network in one question, each with its own answer in their order. Undefined: nobody answered that one. */
  const readAll = async (asks: readonly NodeAsk[], chainId: number): Promise<unknown[]> => {
    const some = asks.slice(0, EMBEDDED_WALLET_READS_AT_ONCE);
    if (some.length === 0) return [];
    const rest = readAll(asks.slice(some.length), chainId);
    const ask = protocolEmbeddedWalletReadAllInputSchema.safeParse({ chainId, reads: some });
    const answer = ask.success ? await api.call(PROTOCOL_EMBEDDED_WALLET_READ_ALL, ask.data, { keepSessionFor }).catch(() => null) : null;
    const said = some.map((_, i) => {
      const one = answer?.ok ? answer.data.answers[i] : null;
      return one && one.error === null ? (one.result ?? null) : undefined;
    });
    return [...said, ...(await rest)];
  };
  /** Loaded when somebody signs, so nobody waits for it before the page stands. */
  const door = lateDoor(async () => (await import('./wallet-door')).walletDoor(api, () => forgetEmbeddedWalletStatus(api)));
  const ticketFor: TicketFor = async (act, hash) => {
    const answer = await api.call(PROTOCOL_EMBEDDED_WALLET_TICKET, { act, hash }, { keepSessionFor });
    return answer.ok ? answer.data.ticket : null;
  };
  const status = async (signal?: AbortSignal) => {
    const gen = statusGeneration;
    const result = await api.call(PROTOCOL_EMBEDDED_WALLET_STATUS, undefined, { keepSessionFor, signal });
    if (result.ok) storeStatus(api, gen, result.data);
    return result;
  };
  return {
    read,
    readAll,
    door,
    status,
    ticketFor,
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
    /** `what`: what opens it beside that one passkey from now on. */
    backedUp: async (what: ProtocolEmbeddedWalletBackedUp) => {
      forgetEmbeddedWalletStatus(api);
      const result = await api.call(PROTOCOL_EMBEDDED_WALLET_BACKED_UP, what, { keepSessionFor });
      forgetEmbeddedWalletStatus(api);
      return result;
    },
  };
}
export type EmbeddedWalletApi = ReturnType<typeof createEmbeddedWalletApi>;
