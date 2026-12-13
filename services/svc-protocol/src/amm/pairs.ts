import type { Address } from 'viem';
import type { ProtocolSwapPairs } from '@intafaced/contracts';
import { chainDown } from '../chain/availability.js';

export interface PairsChain {
  headBlock(): Promise<bigint>;
  factoryPools(factory: Address, limit: number, blockNumber: bigint): Promise<Address[]>;
  poolSnapshot(
    pool: Address,
    blockNumber: bigint,
  ): Promise<{ token0: Address; token1: Address; feeBps: number; reserve0: bigint; reserve1: bigint; blockTimestampLast: number }>;
  tokenBasics(token: Address): Promise<{ name: string; symbol: string; decimals: number }>;
}

export const PAIRS_READ_LIMIT = 200;

export async function listPairs(chain: PairsChain, factory: Address, blockNumber?: bigint): Promise<ProtocolSwapPairs> {
  const block = blockNumber ?? (await chain.headBlock());
  const addresses = await chain.factoryPools(factory, PAIRS_READ_LIMIT, block);
  const snapshots = await Promise.allSettled(addresses.map((pool) => chain.poolSnapshot(pool, block)));
  const down = snapshots.find((entry) => entry.status === 'rejected' && chainDown(entry.reason));
  if (down && down.status === 'rejected') throw down.reason;
  const read = snapshots.flatMap((entry, index) =>
    entry.status === 'fulfilled'
      ? [
          {
            pool: addresses[index]!,
            token0: entry.value.token0,
            token1: entry.value.token1,
            feeBps: entry.value.feeBps,
            reserve0: entry.value.reserve0.toString(),
            reserve1: entry.value.reserve1.toString(),
            blockTimestampLast: entry.value.blockTimestampLast,
          },
        ]
      : [],
  );
  const unique = [...new Map(read.flatMap((row) => [row.token0, row.token1]).map((a) => [a.toLowerCase(), a])).values()];
  const basics = await Promise.allSettled(unique.map((address) => chain.tokenBasics(address)));
  const tokenDown = basics.find((entry) => entry.status === 'rejected' && chainDown(entry.reason));
  if (tokenDown && tokenDown.status === 'rejected') throw tokenDown.reason;
  const tokens = basics.flatMap((entry, index) => (entry.status === 'fulfilled' ? [{ address: unique[index]!, ...entry.value }] : []));
  const known = new Set(tokens.map((token) => token.address.toLowerCase()));
  const pools = read.filter((row) => known.has(row.token0.toLowerCase()) && known.has(row.token1.toLowerCase()));
  return { factory, blockNumber: block.toString(), tokens, pools, skipped: addresses.length - pools.length };
}

export function pairsReader(chain: PairsChain) {
  let last: { key: string; answer: Promise<ProtocolSwapPairs> } | null = null;
  return async (factory: Address): Promise<ProtocolSwapPairs> => {
    const block = await chain.headBlock();
    const key = `${factory.toLowerCase()}:${block}`;
    if (last?.key !== key) {
      const answer = listPairs(chain, factory, block);
      last = { key, answer };
      answer.catch(() => {
        if (last?.key === key) last = null;
      });
    }
    return last.answer;
  };
}
