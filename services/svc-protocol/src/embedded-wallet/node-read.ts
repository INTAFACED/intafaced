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

const nodePost: NodePost = async (url, body) => {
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

async function ask(post: NodePost, { url, chainId, method, params }: NodeAsk): Promise<Omit<WalletNodeAnswer, 'chainId'>> {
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
  const checked = new Set<string>();
  return async (
    userId: string,
    input: { chainId: number; method: EmbeddedWalletNodeReadMethod; params: unknown[] },
  ): Promise<WalletNodeAnswer> => {
    const nodes = deps.nodes();
    const url = nodes.kind === 'set' ? nodes.urls.get(input.chainId) : undefined;
    if (!url) throw new EmbeddedWalletRefusedError(WALLET_NODE_UNSET, `No node is set for chain ${input.chainId}.`);
    if (!(await deps.store.find(userId)))
      throw new EmbeddedWalletRefusedError(WALLET_NODE_NO_WALLET, 'This person has no made wallet to read.');
    const key = `${input.chainId}:${url}`;
    if (!checked.has(key)) {
      const id = await ask(post, { url, chainId: input.chainId, method: 'eth_chainId', params: [] });
      const answered = typeof id.result === 'string' && /^0x[0-9a-fA-F]{1,16}$/.test(id.result) ? Number(BigInt(id.result)) : null;
      if (answered !== input.chainId) throw down(input.chainId, `it is on chain ${answered ?? 'unknown'}`);
      checked.add(key);
    }
    return { chainId: input.chainId, ...(await ask(post, { url, ...input })) };
  };
}
