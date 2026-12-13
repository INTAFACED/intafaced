import { createPublicClient, http, type Hex, type PublicClient } from 'viem';
import { ChainUnavailableError, classifyChainError } from '../chain/evm/availability.js';

const INDEXER_SEARCH_NETWORKS_INVALID = 'indexer.search_networks_invalid' as const;

const SEARCH_TIMEOUT_MS = 5_000;

const SEARCH_DEADLINE_MS = 6_000;

const CHAIN_ID_TTL_MS = 60_000;

const SEARCH_NETWORKS_MAX = 8;

export interface SearchNetwork {
  readonly chainId: number;
  readonly rpcUrl: string;
}

class SearchNetworksInvalidError extends Error {
  readonly code = INDEXER_SEARCH_NETWORKS_INVALID;
  constructor(detail: string) {
    super(`INDEXER_SEARCH_NETWORKS is not a usable list (${detail}). Expected JSON [{"chainId":<id>,"rpcUrl":"http…"}].`);
    this.name = 'SearchNetworksInvalidError';
  }
}

export function parseSearchNetworks(raw: string | undefined, followedChainId: number): SearchNetwork[] {
  const text = raw?.trim() ?? '';
  if (text === '') return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new SearchNetworksInvalidError('not JSON');
  }
  if (!Array.isArray(value)) throw new SearchNetworksInvalidError('not a list');
  if (value.length > SEARCH_NETWORKS_MAX) throw new SearchNetworksInvalidError(`more than ${SEARCH_NETWORKS_MAX} networks`);
  const seen = new Set<number>([followedChainId]);
  return value.map((entry, i) => {
    const { chainId, rpcUrl } = (entry ?? {}) as { chainId?: unknown; rpcUrl?: unknown };
    if (typeof chainId !== 'number' || !Number.isSafeInteger(chainId) || chainId < 1) {
      throw new SearchNetworksInvalidError(`entry ${i}: chainId is not a positive integer`);
    }
    if (seen.has(chainId)) throw new SearchNetworksInvalidError(`entry ${i}: chain ${chainId} is listed twice or is the followed one`);
    seen.add(chainId);
    let url: URL;
    try {
      url = new URL(typeof rpcUrl === 'string' ? rpcUrl : '');
    } catch {
      throw new SearchNetworksInvalidError(`entry ${i}: rpcUrl is not a URL`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SearchNetworksInvalidError(`entry ${i}: rpcUrl is not http(s)`);
    return { chainId, rpcUrl: url.toString() };
  });
}

export type NetworkAnswer =
  | { chainId: number; state: 'found'; pending: boolean; blockHeight: number | null; status: 'success' | 'failed' | null }
  | { chainId: number; state: 'not_found' }
  | { chainId: number; state: 'not_checked'; code: string };

export type FindTx = (hash: string) => Promise<NetworkAnswer>;

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : '';
}

export type ChainIdCheck = (client: PublicClient) => Promise<number>;

async function findTxOn(
  client: PublicClient,
  network: SearchNetwork,
  hash: string,
  chainIdOf: ChainIdCheck = (c) => c.getChainId(),
): Promise<NetworkAnswer> {
  const id = hash.toLowerCase() as Hex;
  try {
    const observed = await chainIdOf(client);
    if (observed !== network.chainId) return { chainId: network.chainId, state: 'not_checked', code: 'indexer.chain_id_mismatch' };
    let tx;
    try {
      tx = await client.getTransaction({ hash: id });
    } catch (err) {
      if (errorName(err) === 'TransactionNotFoundError') return { chainId: network.chainId, state: 'not_found' };
      throw err;
    }
    if (tx.blockNumber === null) return { chainId: network.chainId, state: 'found', pending: true, blockHeight: null, status: null };
    const blockHeight = Number(tx.blockNumber);
    let receipt;
    try {
      receipt = await client.getTransactionReceipt({ hash: id });
    } catch (err) {
      if (errorName(err) === 'TransactionReceiptNotFoundError')
        return { chainId: network.chainId, state: 'found', pending: false, blockHeight, status: null };
      throw err;
    }
    return {
      chainId: network.chainId,
      state: 'found',
      pending: false,
      blockHeight,
      status: receipt.status === 'success' ? 'success' : 'failed',
    };
  } catch (err) {
    const failure = err instanceof ChainUnavailableError ? err : classifyChainError(err, `search(${id})`, network.rpcUrl);
    return { chainId: network.chainId, state: 'not_checked', code: failure.code };
  }
}

function withDeadline(chainId: number, answer: Promise<NetworkAnswer>, ms: number): Promise<NetworkAnswer> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<NetworkAnswer>((resolve) => {
    timer = setTimeout(() => resolve({ chainId, state: 'not_checked', code: 'indexer.chain_unreachable' }), ms);
    timer.unref();
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

export interface FinderOptions {
  readonly deadlineMs?: number;
  readonly chainIdTtlMs?: number;
  readonly now?: () => number;
}

export function searchNetworkFinders(
  networks: readonly SearchNetwork[],
  { deadlineMs = SEARCH_DEADLINE_MS, chainIdTtlMs = CHAIN_ID_TTL_MS, now = Date.now }: FinderOptions = {},
): Array<{ chainId: number; find: FindTx }> {
  return networks.map((network) => {
    const client = createPublicClient({ transport: http(network.rpcUrl, { timeout: SEARCH_TIMEOUT_MS, retryCount: 0 }) });
    let confirmedUntil = 0;
    const chainIdOf: ChainIdCheck = async (c) => {
      if (now() < confirmedUntil) return network.chainId;
      const observed = await c.getChainId();
      if (observed === network.chainId) confirmedUntil = now() + chainIdTtlMs;
      return observed;
    };
    const inFlight = new Map<string, Promise<NetworkAnswer>>();
    const find: FindTx = (hash) => {
      const key = hash.toLowerCase();
      const running = inFlight.get(key);
      if (running) return running;
      const answer = withDeadline(network.chainId, findTxOn(client, network, key, chainIdOf), deadlineMs).finally(() =>
        inFlight.delete(key),
      );
      inFlight.set(key, answer);
      return answer;
    };
    return { chainId: network.chainId, find };
  });
}
