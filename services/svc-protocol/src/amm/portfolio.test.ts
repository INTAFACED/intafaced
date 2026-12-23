import { describe, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { readPortfolio, type HolderTransfer, type PortfolioChain } from './portfolio.js';

const FACTORY = '0x00000000000000000000000000000000000fac70' as Address;
const ME = '0x1111111111111111111111111111111111111111' as Address;
const MOVER = '0x2222222222222222222222222222222222222222' as Address;
const A = { address: '0x00000000000000000000000000000000000a11ce' as Address, name: 'TEST Token A', symbol: 'TESTA', decimals: 6 };
const B = { address: '0x00000000000000000000000000000000000b0b00' as Address, name: 'TEST Token B', symbol: 'TESTB', decimals: 18 };
const USD = { address: '0x000000000000000000000000000000000000d011' as Address, name: 'TEST USD', symbol: 'TESTUSD', decimals: 6 };
const THIN = { address: '0x00000000000000000000000000000000000071a0' as Address, name: 'TEST Thin', symbol: 'TESTTHIN', decimals: 18 };
const POOL_AU = '0x000000000000000000000000000000000000a001' as Address;
const POOL_BU = '0x000000000000000000000000000000000000b001' as Address;
const POOL_AT = '0x000000000000000000000000000000000000c001' as Address;
const TOKENS = [A, B, USD, THIN];
const usd = (n: number) => BigInt(Math.round(n * 1e6));
const e18 = (n: number) => BigInt(n) * 10n ** 18n;
const tx = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;

type Sync = { pool: Address; block: bigint; reserve0: bigint; reserve1: bigint };
function world() {
  const transfers: HolderTransfer[] = [];
  const syncs: Sync[] = [];
  const reserves = new Map<string, [bigint, bigint]>();
  let block = 1n;
  const sync = (pool: Address, r0: bigint, r1: bigint) => {
    reserves.set(pool, [r0, r1]);
    syncs.push({ pool, block: block++, reserve0: r0, reserve1: r1 });
  };
  const send = (token: Address, from: Address, to: Address, value: bigint) => {
    transfers.push({ token, from, to, value, block, logIndex: 0, tx: tx(Number(block)) });
    block++;
  };
  sync(POOL_AU, usd(1_000_000), usd(1_000_000));
  sync(POOL_BU, e18(1_000_000), usd(1_000_000));
  sync(POOL_AT, usd(0.001), 10n ** 15n);
  const chain = (): PortfolioChain => {
    const head = block - 1n;
    const balance = (token: Address) =>
      transfers
        .filter((t) => t.token === token)
        .reduce((sum, t) => sum + (t.to === ME ? t.value : 0n) - (t.from === ME ? t.value : 0n), 0n);
    const pools: Record<string, { token0: Address; token1: Address }> = {
      [POOL_AU]: { token0: A.address, token1: USD.address },
      [POOL_BU]: { token0: B.address, token1: USD.address },
      [POOL_AT]: { token0: A.address, token1: THIN.address },
    };
    return {
      headBlock: async () => head,
      factoryPools: async () => [POOL_AU, POOL_BU, POOL_AT],
      poolSnapshot: async (pool) => {
        const [reserve0, reserve1] = reserves.get(pool)!;
        return { ...pools[pool]!, feeBps: 30, reserve0, reserve1, blockTimestampLast: 0 };
      },
      tokenBasics: async (token) => {
        const { name, symbol, decimals } = TOKENS.find((t) => t.address === token)!;
        return { name, symbol, decimals };
      },
      poolLogs: async () => ({
        syncs: syncs.map((s) => ({ ...s, tx: tx(Number(s.block)), logIndex: 0 })),
        swaps: [],
      }),
      blockTimes: async (blocks) => new Map(blocks.map((b) => [b, 1_700_000_000 + Number(b)])),
      balanceOf: async (token) => balance(token),
      holderTransfers: async () => [...transfers],
    };
  };
  return { send, sync, chain };
}
const setting = { usdTokens: new Set([USD.address.toLowerCase()]), minReserveUsd: 1000n };
const read = (chain: PortfolioChain) => readPortfolio({ chain, factory: FACTORY, setting }, ME);

describe('protocol.portfolio.read', () => {
  it('counts deposits and withdrawals even when both land in one block on an empty wallet', async () => {
    const w = world();
    w.send(USD.address, MOVER, ME, usd(100));
    w.send(USD.address, ME, MOVER, usd(100));
    const chain = w.chain();
    const readTransfers = chain.holderTransfers;
    chain.holderTransfers = async (...args) => {
      const [incoming, outgoing] = await readTransfers(...args);
      return [incoming!, { ...outgoing!, block: incoming!.block, logIndex: 1 }];
    };
    const answer = await read(chain);
    expect(answer.transferCount).toBe(2);
    expect(answer.pnl).toMatchObject({ depositsUsd: '100', withdrawalsUsd: '100', usd: '0' });
  });

  it('shows a token of 36 decimals and leaves out one that claims 37', async () => {
    const shownWith = async (decimals: number) => {
      const w = world();
      w.send(A.address, MOVER, ME, 5n);
      w.send(USD.address, MOVER, ME, usd(1));
      const chain = w.chain();
      const { tokenBasics, holderTransfers } = chain;
      chain.tokenBasics = async (token) => ({ ...(await tokenBasics(token)), ...(token === A.address ? { decimals } : {}) });
      chain.holderTransfers = async (tokens, ...rest) => (await holderTransfers(tokens, ...rest)).filter((t) => tokens.includes(t.token));
      return (await read(chain)).holdings.map((held) => held.symbol).sort();
    };
    expect(await shownWith(36)).toEqual(['TESTA', 'TESTUSD']);
    expect(await shownWith(37)).toEqual(['TESTUSD']);
  });
});
