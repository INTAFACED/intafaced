import {
  protocolEmbeddedWalletReadOutputSchema,
  WALLET_NODE_DOWN,
  WALLET_NODE_NO_WALLET,
  WALLET_NODE_UNSET,
  type EmbeddedWalletNodeReadMethod,
  type NodeJson,
} from '@intafaced/contracts/protocol-embedded-wallet';
import { madeWalletSendsOn } from '@intafaced/contracts/made-wallet-networks';
import { z } from 'zod';
import { EmbeddedWalletRefusedError, type EmbeddedWalletStore } from './embedded.js';
import type { SendLock } from './real-sends.js';
import { agreed } from './two-nodes.js';

const NODE_TIMEOUT_MS = 5_000;
/**
 * The beta's practice network answers nobody while it writes its copy, about eight seconds every ten minutes (tooling/scripts/local-test-chain-kept.mjs).
 * Whoever asks then waits for it. Shorter than the 15 seconds that the edge and the page wait, so a node that is really away is still said to be.
 */
const PRACTICE_NODE_TIMEOUT_MS = 12_000;
/** So long the network that a node says it is on is believed. After that it is asked again, so one that changes its network is noticed. */
const BELIEVED_MS = 30_000;
const MAX_KNOWN_WALLETS = 4_096;
const NODE_URLS = z.record(z.string().regex(/^[1-9]\d{0,15}$/), z.union([z.string().url(), z.array(z.string().url())]));
/** External: the networks that developers run on their own machine (Hardhat, Ganache). Like the beta's list, money there is worth nothing. */
const ON_OWN_MACHINE: readonly number[] = [31_337, 1_337];
/** Money there is worth nothing. */
export const isPractice = (chainId: number): boolean => madeWalletSendsOn(chainId) || ON_OWN_MACHINE.includes(chainId);

/** One node. Where money is real several, that have to agree. */
export type NodeAt = string | readonly string[];
type Real = ReadonlyMap<number, readonly string[]>;
export type WalletNodes =
  | { readonly kind: 'unset' }
  /** `real`: the networks where money is real. Nothing reaches one without the lock that holds what may leave there. */
  | { readonly kind: 'set'; readonly urls: ReadonlyMap<number, string>; readonly real?: { readonly urls: Real; readonly lock: SendLock } };
export type WalletNodeSetting =
  { readonly kind: 'unset' } | { readonly kind: 'set'; readonly urls: ReadonlyMap<number, string>; readonly real: Real };

/** Null: no node is set there. */
export const nodesAt = (nodes: WalletNodes, chainId: number): NodeAt | null =>
  nodes.kind === 'set' ? (nodes.urls.get(chainId) ?? nodes.real?.urls.get(chainId) ?? null) : null;

export function walletNodesFromSetting(value: string | undefined): WalletNodeSetting {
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
  const urls = new Map<number, string>();
  const real = new Map<number, readonly string[]>();
  for (const [id, at] of Object.entries(parsed.data)) {
    const chainId = Number(id);
    const each = (typeof at === 'string' ? [at] : at).map((url) => new URL(url));
    if (!each.every(({ protocol }) => /^https?:$/.test(protocol)))
      throw new Error('PROTOCOL_WALLET_NODE_URLS takes http(s) node URLs only. Refusing to boot.');
    if (typeof at === 'string' && isPractice(chainId)) urls.set(chainId, at);
    else if (typeof at !== 'string' && !isPractice(chainId) && at.length > 1 && new Set(each.map(({ host }) => host)).size === at.length)
      real.set(chainId, at);
    else
      throw new Error(
        `PROTOCOL_WALLET_NODE_URLS: money on chain ${chainId} is real, so it needs a list of two or more nodes at different hosts, and a practice network needs one. Refusing to boot.`,
      );
  }
  return { kind: 'set', urls, real };
}
/** The lock is asked for only where a real network is set, and without it this service doesn't start. */
export async function nodesBehindLock(setting: WalletNodeSetting, lock: () => Promise<SendLock>): Promise<WalletNodes> {
  if (setting.kind === 'unset') return setting;
  const { urls, real } = setting;
  return { kind: 'set', urls, ...(real.size > 0 ? { real: { urls: real, lock: await lock() } } : {}) };
}

/** `waitMs`: so long the node may take. */
export type NodePost = (url: string, body: string, waitMs: number) => Promise<unknown>;

export const nodePost: NodePost = async (url, body, waitMs) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    signal: AbortSignal.timeout(waitMs),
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
  url: NodeAt;
  chainId: number;
  method: string;
  params: unknown[];
}

export async function askNode(post: NodePost, ask: NodeAsk): Promise<Omit<WalletNodeAnswer, 'chainId'>> {
  const { url, chainId, method, params } = ask;
  if (typeof url === 'string') return askOne(post, { ...ask, url });
  // Without one of them there are no two that agree.
  const said = await Promise.all(url.map((one) => askOne(post, { ...ask, url: one })));
  const no = said.find(({ error }) => error !== null);
  if (no) return no;
  const result = agreed(
    method,
    params,
    said.map((one) => one.result),
  );
  if (result === undefined) throw down(chainId, 'two of its nodes contradict each other');
  return { result, error: null };
}
async function askOne(
  post: NodePost,
  { url, chainId, method, params }: NodeAsk & { url: string },
): Promise<Omit<WalletNodeAnswer, 'chainId'>> {
  let answer: unknown;
  try {
    const waitMs = isPractice(chainId) ? PRACTICE_NODE_TIMEOUT_MS : NODE_TIMEOUT_MS;
    answer = await post(url, JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), waitMs);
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
    const key = `${req.chainId}\0${String(req.url)}\0${req.method}\0${JSON.stringify(req.params)}`;
    const existing = rpcInFlight.get(key);
    if (existing) return existing;
    const pending = askNode(post, req).finally(() => {
      if (rpcInFlight.get(key) === pending) rpcInFlight.delete(key);
    });
    rpcInFlight.set(key, pending);
    return pending;
  };

  const ensureChainId = (chainId: number, url: NodeAt): Promise<void> => {
    const key = `${chainId}:${String(url)}`;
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
    const url = nodesAt(deps.nodes(), input.chainId);
    if (!url) throw new EmbeddedWalletRefusedError(WALLET_NODE_UNSET, `No node is set for chain ${input.chainId}.`);
    if (!(await hasWallet(userId))) throw new EmbeddedWalletRefusedError(WALLET_NODE_NO_WALLET, 'This person has no made wallet to read.');
    await ensureChainId(input.chainId, url);
    return { chainId: input.chainId, ...(await askOnce({ url, ...input })) };
  };
}
