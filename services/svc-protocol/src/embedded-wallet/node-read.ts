import {
  protocolEmbeddedWalletReadOutputSchema,
  WALLET_NODE_DOWN,
  WALLET_NODE_NO_WALLET,
  WALLET_NODE_UNSET,
  type EmbeddedWalletNodeReadMethod,
  type NodeJson,
} from '@intafaced/contracts/protocol-embedded-wallet';
import { z } from 'zod';
import { EmbeddedWalletRefusedError, type EmbeddedWalletStore } from './embedded.js';

const NODE_TIMEOUT_MS = 5_000;
/** So long the network that a node says it is on is believed. After that it is asked again, so one that changes its network is noticed. */
const BELIEVED_MS = 30_000;
const MAX_KNOWN_WALLETS = 4_096;
const NODE_URLS = z.record(z.string().regex(/^[1-9]\d{0,15}$/), z.string().url());

export type WalletNodes = { readonly kind: 'unset' } | { readonly kind: 'set'; readonly urls: ReadonlyMap<number, string> };

export function walletNodesFromSetting(value: string | undefined): WalletNodes {
  const raw = value?.trim() ?? '';
  if (!raw) return { kind: 'unset' };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    json = null;
  }
  const parsed = NODE_URLS.safeParse(json);
  if (!parsed.success || Object.keys(parsed.data).length === 0)
    throw new Error('PROTOCOL_WALLET_NODE_URLS must be JSON {"<chainId>": "<node URL>"} with at least one node. Refusing to boot.');
  for (const url of Object.values(parsed.data)) {
    if (!/^https?:$/.test(new URL(url).protocol))
      throw new Error('PROTOCOL_WALLET_NODE_URLS takes http(s) node URLs only. Refusing to boot.');
  }
  return { kind: 'set', urls: new Map(Object.entries(parsed.data).map(([id, url]) => [Number(id), url])) };
}

export type NodePost = (url: string, body: string) => Promise<unknown>;

export const nodePost: NodePost = async (url, body) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    signal: AbortSignal.timeout(NODE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`the node answered ${res.status}`);
  return res.json();
};

export interface WalletNodeReadDeps {
  readonly store: EmbeddedWalletStore;
  readonly nodes: () => WalletNodes;
  readonly post?: NodePost;
  readonly now?: () => number;
}

export interface WalletNodeAnswer {
  chainId: number;
  result: NodeJson;
  error: { code: number; message: string } | null;
}

const down = (chainId: number, why: string) =>
  new EmbeddedWalletRefusedError(WALLET_NODE_DOWN, `The node for chain ${chainId} could not be read: ${why}.`);

const RPC_REPLY = z.object({
  result: z.unknown().optional(),
  error: z.object({ code: z.unknown().optional(), message: z.unknown().optional() }).optional(),
});

interface NodeAsk {
  url: string;
  chainId: number;
  method: string;
  params: unknown[];
}

export async function askNode(post: NodePost, { url, chainId, method, params }: NodeAsk): Promise<Omit<WalletNodeAnswer, 'chainId'>> {
  let answer: unknown;
  try {
    answer = await post(url, JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
  } catch (err) {
    throw down(chainId, err instanceof Error ? err.message : 'no answer');
  }
  const reply = RPC_REPLY.safeParse(answer);
  if (!reply.success) throw down(chainId, 'it answered something that is not JSON-RPC');
  const { error } = reply.data;
  if (error) {
    const code = typeof error.code === 'number' && Number.isInteger(error.code) ? error.code : -32603;
    const message = typeof error.message === 'string' ? error.message.slice(0, 500) : 'the node refused the read';
    return { result: null, error: { code, message } };
  }
  const value = protocolEmbeddedWalletReadOutputSchema.shape.result.safeParse(reply.data.result ?? null);
  if (!('result' in reply.data) || !value.success) throw down(chainId, 'it answered something that is not JSON-RPC');
  return { result: value.data, error: null };
}

export function walletNodeReader(deps: WalletNodeReadDeps) {
  const post = deps.post ?? nodePost;
  // Embedded wallets are immutable once created (no delete/deactivate path in svc-protocol);
  // cache positive hits only (bounded FIFO) and singleflight in-flight lookups so missing wallets are never cached.
  const knownWallets = new Set<string>();
  const findInFlight = new Map<string, Promise<boolean>>();
  const now = deps.now ?? Date.now;
  const checked = new Map<string, number>();
  const chainIdInFlight = new Map<string, Promise<void>>();
  const rpcInFlight = new Map<string, Promise<Omit<WalletNodeAnswer, 'chainId'>>>();

  const hasWallet = (userId: string): Promise<boolean> => {
    if (knownWallets.has(userId)) return Promise.resolve(true);
    const existing = findInFlight.get(userId);
    if (existing) return existing;
    const pending = (async () => {
      const row = await deps.store.find(userId);
      if (!row) return false;
      if (!knownWallets.has(userId)) {
        if (knownWallets.size >= MAX_KNOWN_WALLETS) {
          const oldest = knownWallets.values().next().value;
          if (oldest !== undefined) knownWallets.delete(oldest);
        }
        knownWallets.add(userId);
      }
      return true;
    })().finally(() => {
      if (findInFlight.get(userId) === pending) findInFlight.delete(userId);
    });
    findInFlight.set(userId, pending);
    return pending;
  };

  const askOnce = (req: NodeAsk): Promise<Omit<WalletNodeAnswer, 'chainId'>> => {
    const key = `${req.chainId}\0${req.url}\0${req.method}\0${JSON.stringify(req.params)}`;
    const existing = rpcInFlight.get(key);
    if (existing) return existing;
    const pending = askNode(post, req).finally(() => {
      if (rpcInFlight.get(key) === pending) rpcInFlight.delete(key);
    });
    rpcInFlight.set(key, pending);
    return pending;
  };

  const ensureChainId = (chainId: number, url: string): Promise<void> => {
    const key = `${chainId}:${url}`;
    const at = checked.get(key);
    if (at !== undefined && now() - at < BELIEVED_MS) return Promise.resolve();
    const existing = chainIdInFlight.get(key);
    if (existing) return existing;
    const pending = (async () => {
      const id = await askOnce({ url, chainId, method: 'eth_chainId', params: [] });
      const answered = typeof id.result === 'string' && /^0x[0-9a-fA-F]{1,16}$/.test(id.result) ? Number(BigInt(id.result)) : null;
      if (answered !== chainId) throw down(chainId, `it is on chain ${answered ?? 'unknown'}`);
      checked.set(key, now());
    })().finally(() => {
      if (chainIdInFlight.get(key) === pending) chainIdInFlight.delete(key);
    });
    chainIdInFlight.set(key, pending);
    return pending;
  };

  return async (
    userId: string,
    input: { chainId: number; method: EmbeddedWalletNodeReadMethod; params: unknown[] },
  ): Promise<WalletNodeAnswer> => {
    const nodes = deps.nodes();
    const url = nodes.kind === 'set' ? nodes.urls.get(input.chainId) : undefined;
    if (!url) throw new EmbeddedWalletRefusedError(WALLET_NODE_UNSET, `No node is set for chain ${input.chainId}.`);
    if (!(await hasWallet(userId))) throw new EmbeddedWalletRefusedError(WALLET_NODE_NO_WALLET, 'This person has no made wallet to read.');
    await ensureChainId(input.chainId, url);
    return { chainId: input.chainId, ...(await askOnce({ url, ...input })) };
  };
}
