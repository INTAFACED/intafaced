import { INDEXER_SYMBOL_MAX_CHARS } from '@intafaced/contracts/indexer-procedures';
import { BaseError, decodeAbiParameters, hexToString, numberToHex, RpcRequestError, type Hex, type PublicClient } from 'viem';
import { classifyChainError } from './availability.js';
import { isRateLimited } from './internal-txs.js';
import { storableReason } from './revert-reason.js';
import type { ChainToken } from '../source.js';

const SELECTOR = { symbol: '0x95d89b41', name: '0x06fdde03', decimals: '0x313ce567' } as const;

const NAME_MAX_CHARS = 64;

const CACHE_MAX = 10_000;

export const TOKEN_CALL_GAS = 200_000n;

export const TOKEN_READS_PER_BLOCK = 64;

const TOKEN_READ_CONCURRENCY = 8;

const EXECUTION_FAILED =
  /execution reverted|\brevert|invalid opcode|out of gas|gas required exceeds|stack (?:underflow|overflow)|invalid jump|write protection|EVM error|opcode|static call|precompile|code size|insufficient funds for gas/i;

export function isCallFailedInEvm(err: unknown): boolean {
  let current = err;
  for (let depth = 0; current !== undefined && current !== null && depth < 12; depth += 1) {
    const { code, message, details } = current as { code?: unknown; message?: unknown; details?: unknown };
    if (code === 3) return true;
    if (typeof code === 'number' && [message, details].some((text) => typeof text === 'string' && EXECUTION_FAILED.test(text))) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * The node answered, and refused this block. External: a node that prunes, or that began from a snapshot, still has the logs of an old
 * block and no longer its state, and every client says so in words of its own ("missing trie node", "BlockOutOfRangeError").
 */
const refusedBlock = (err: unknown): boolean =>
  !isRateLimited(err) && err instanceof BaseError && err.walk((cause) => cause instanceof RpcRequestError) !== null;

function cleaned(text: string, max: number): string | null {
  const clean = storableReason(text.replace(/\u0000+$/u, ''));
  if (clean === null) return null;
  const chars = Array.from(clean);
  return chars.length <= max ? clean : null;
}

function decodeTokenText(data: string, max: number): string | null {
  if (!/^0x([0-9a-fA-F]{2})*$/.test(data) || data.length <= 2) return null;
  try {
    const [text] = decodeAbiParameters([{ type: 'string' }], data as Hex);
    return cleaned(text, max);
  } catch {
    if (data.length !== 66) return null;
    try {
      return cleaned(hexToString(data as Hex), max);
    } catch {
      return null;
    }
  }
}

function decodeTokenDecimals(data: string): number | null {
  if (!/^0x[0-9a-fA-F]{64}$/.test(data)) return null;
  const value = BigInt(data);
  return value <= 255n ? Number(value) : null;
}

export class TokenMetaReader {
  readonly #known = new Map<string, ChainToken>();

  constructor(
    private readonly client: PublicClient,
    private readonly rpcUrl: string,
  ) {}

  async read(addresses: readonly string[], height: number): Promise<ChainToken[]> {
    const out: ChainToken[] = new Array(addresses.length);
    let next = 0;
    const worker = async () => {
      for (let i = next++; i < addresses.length; i = next++) out[i] = await this.#one((addresses[i] as string).toLowerCase(), height);
    };
    await Promise.all(Array.from({ length: Math.min(TOKEN_READ_CONCURRENCY, addresses.length) }, worker));
    return out;
  }

  async #one(address: string, height: number): Promise<ChainToken> {
    const known = this.#known.get(address);
    if (known) return known;
    const [symbol, name, decimals] = await Promise.all([
      this.#call(address, SELECTOR.symbol, height),
      this.#call(address, SELECTOR.name, height),
      this.#call(address, SELECTOR.decimals, height),
    ]);
    const token = {
      address,
      symbol: symbol === null ? null : decodeTokenText(symbol, INDEXER_SYMBOL_MAX_CHARS),
      name: name === null ? null : decodeTokenText(name, NAME_MAX_CHARS),
      decimals: decimals === null ? null : decodeTokenDecimals(decimals),
    };
    if (this.#known.size >= CACHE_MAX) this.#known.clear();
    this.#known.set(address, token);
    return token;
  }

  /**
   * Asked at the block it was seen in. A token's name doesn't belong to a block, so where the node no longer knows that one, the answer at
   * its newest block is as good. A node that isn't past the block yet may not know the token: that stays a failure, because an empty
   * answer would be kept for good.
   */
  async #call(to: string, data: string, height: number): Promise<string | null> {
    try {
      return await this.#ask(to, data, height).catch(async (err: unknown) => {
        if (isCallFailedInEvm(err) || !refusedBlock(err)) throw err;
        const head = await this.client.getBlockNumber({ cacheTime: 0 }).then(Number, () => height);
        if (head <= height) throw err;
        return this.#ask(to, data, head);
      });
    } catch (err) {
      if (isCallFailedInEvm(err)) return null;
      throw classifyChainError(err, `tokenMeta(${to})`, this.rpcUrl);
    }
  }

  async #ask(to: string, data: string, height: number): Promise<string | null> {
    const answer = await this.client.request({
      method: 'eth_call',
      params: [{ to: to as Hex, data: data as Hex, gas: `0x${TOKEN_CALL_GAS.toString(16)}` as Hex }, numberToHex(height)],
    });
    return typeof answer === 'string' ? answer : null;
  }
}
