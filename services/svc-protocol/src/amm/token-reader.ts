import { parseAbiItem, type Address, type PublicClient } from 'viem';
import type { TokenBasics } from '@intafaced/contracts';
import { TOKENS_READ_TOO_LARGE } from '@intafaced/contracts/protocol-tokens';
import { classifyChainError } from '../chain/availability.js';
import { type PairsChain } from './pairs.js';
import { MAX_LOGS, TokensReadError, type SwapLog, type SyncLog } from './tokens.js';

const sync = parseAbiItem('event Sync(uint112 reserve0, uint112 reserve1)');
const swap = parseAbiItem(
  'event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)',
);

const erc20Abi = [
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
] as const;

const RPC_BATCH = 16;
const BLOCK_TIMES_KEPT = 100_000;
const TOKEN_TEXT_LIMIT = 64;
const MAX_DECIMALS = 36;

export interface TokenLogsChain extends PairsChain {
  poolLogs(pools: Address[], toBlock: bigint): Promise<{ syncs: Omit<SyncLog, 'time'>[]; swaps: Omit<SwapLog, 'time'>[] }>;
  blockTimes(blocks: bigint[]): Promise<Map<bigint, number>>;
  balanceOf(token: Address, holder: Address, blockNumber: bigint): Promise<bigint>;
}

const tooLarge = (count: number) => {
  if (count > MAX_LOGS)
    throw new TokensReadError(
      TOKENS_READ_TOO_LARGE,
      `${count} logs is more than this read takes (${MAX_LOGS}); the indexer must project them.`,
    );
};

export function tokenLogsChain(pairs: PairsChain, client: () => PublicClient, rpcUrl: () => string): TokenLogsChain {
  const blockTime = new Map<bigint, number>();
  const read = async <T>(what: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof TokensReadError) throw err;
      throw classifyChainError(err, what, rpcUrl());
    }
  };
  return {
    headBlock: () => pairs.headBlock(),
    factoryPools: (factory, limit, block) => pairs.factoryPools(factory, limit, block),
    poolSnapshot: (pool, block) => pairs.poolSnapshot(pool, block),
    tokenBasics: (token) => pairs.tokenBasics(token),
    poolLogs: (pools, toBlock) =>
      read('poolLogs', async () => {
        if (pools.length === 0) return { syncs: [], swaps: [] };
        const [syncs, swaps] = await Promise.all([
          client().getLogs({ address: pools, event: sync, fromBlock: 0n, toBlock }),
          client().getLogs({ address: pools, event: swap, fromBlock: 0n, toBlock }),
        ]);
        tooLarge(syncs.length + swaps.length);
        return {
          syncs: syncs.map((log) => ({
            pool: log.address,
            tx: log.transactionHash!,
            logIndex: log.logIndex!,
            block: log.blockNumber!,
            reserve0: log.args.reserve0!,
            reserve1: log.args.reserve1!,
          })),
          swaps: swaps.map((log) => ({
            pool: log.address,
            tx: log.transactionHash!,
            logIndex: log.logIndex!,
            block: log.blockNumber!,
            amount0In: log.args.amount0In!,
            amount1In: log.args.amount1In!,
            amount0Out: log.args.amount0Out!,
            amount1Out: log.args.amount1Out!,
            wallet: log.args.to!,
          })),
        };
      }),
    blockTimes: (blocks) =>
      read('blockTimes', async () => {
        const answer = new Map<bigint, number>();
        for (const block of blocks) {
          const time = blockTime.get(block);
          if (time === undefined) continue;
          answer.set(block, time);
          blockTime.delete(block);
          blockTime.set(block, time);
        }
        const missing = [...new Set(blocks)].filter((block) => !answer.has(block));
        for (let i = 0; i < missing.length; i += RPC_BATCH) {
          const batch = missing.slice(i, i + RPC_BATCH);
          const times = await Promise.all(
            batch.map((blockNumber) =>
              client()
                .getBlock({ blockNumber })
                .then((b) => Number(b.timestamp)),
            ),
          );
          batch.forEach((block, j) => {
            answer.set(block, times[j]!);
            blockTime.set(block, times[j]!);
          });
        }
        for (const block of blockTime.keys()) {
          if (blockTime.size <= BLOCK_TIMES_KEPT) break;
          blockTime.delete(block);
        }
        return answer;
      }),
    balanceOf: (token, holder, blockNumber) =>
      read('balanceOf', () =>
        client().readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [holder], blockNumber }),
      ),
  };
}

const BIDI_CONTROLS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
const cut = (text: string) => [...text.replace(BIDI_CONTROLS, '')].slice(0, TOKEN_TEXT_LIMIT).join('');

export function shapeToken<T extends TokenBasics>(token: T): T | null {
  if (!Number.isInteger(token.decimals) || token.decimals < 0 || token.decimals > MAX_DECIMALS) return null;
  return { ...token, name: cut(token.name), symbol: cut(token.symbol) };
}
