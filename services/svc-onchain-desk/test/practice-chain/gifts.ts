import { formatUnits, parseAbiItem, zeroAddress, type Address } from 'viem';
import { ADMIN, localAccount, USDC, WETH, type LocalClient } from '../support/local-chain.js';

export interface Gift {
  readonly wallet: Address;
  /** In milliseconds, before the first of it lay there. */
  readonly at: number;
  readonly gives: readonly { readonly symbol: string; readonly amount: string }[];
}
const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
/** So long the coins of one gift can take into their blocks. Two gifts to one wallet are on two days. */
const ARRIVES_MS = 10 * 60_000;

/**
 * What wallets got before anybody wrote that down (until #21990), from the network's own blocks: it still has each one in which something happened.
 * `known`: what is written down. `eth`: what came with every one of them and left no transfer behind. `not`: the market, which was filled the same way.
 */
export async function giftsBefore(
  client: LocalClient,
  { known, eth, not }: { readonly known: Iterable<Gift>; readonly eth: string; readonly not: Address },
): Promise<readonly Gift[]> {
  const by = [
    { token: USDC, from: zeroAddress },
    { token: WETH, from: localAccount(ADMIN).address },
  ];
  const sent = await Promise.all(
    by.map(async ({ token, from }) => {
      const logs = await client.getLogs({ address: token.address, event: TRANSFER, args: { from }, fromBlock: 0n, strict: true });
      return logs.map(({ args, blockNumber }) => ({
        wallet: args.to.toLowerCase() as Address,
        block: blockNumber,
        gives: { symbol: token.symbol, amount: formatUnits(args.value, token.decimals) },
      }));
    }),
  );
  const all = new Map<Address, Gift[]>();
  for (const one of known) all.set(one.wallet, [...(all.get(one.wallet) ?? []), one]);
  const found = new Set<Gift>();
  const times = new Map<bigint, number>();
  for (const { wallet, block, gives } of sent.flat().sort((a, b) => Number(a.block - b.block))) {
    if (wallet === not.toLowerCase()) continue;
    const at = times.get(block) ?? Number((await client.getBlock({ blockNumber: block })).timestamp) * 1000;
    times.set(block, at);
    const own = all.get(wallet) ?? [];
    // a block says whole seconds, so it can seem to be a moment older than the press that it holds
    const same = own.find((one) => at >= one.at - 1000 && at <= one.at + ARRIVES_MS);
    if (same && !found.has(same)) continue;
    const gift = same
      ? { ...same, gives: [...same.gives.slice(0, -1), gives, same.gives.at(-1)!] }
      : { wallet, at, gives: [gives, { symbol: 'ETH', amount: eth }] };
    if (same) found.delete(same);
    found.add(gift);
    all.set(wallet, [...own.filter((one) => one !== same), gift]);
  }
  return [...found];
}
