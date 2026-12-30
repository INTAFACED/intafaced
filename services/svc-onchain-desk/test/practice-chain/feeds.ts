import { messageOf } from '@intafaced/feature-kit';
import type { Address } from 'viem';
import { FEED_ABI } from '../../src/cow/abi.js';
import { USDC, WETH, type LocalChain } from '../support/local-chain.js';
import type { LivePrices } from './prices.js';

/** Chainlink writes ETH down again when it moved by half a percent or after an hour, and a dollar once a day. */
const MOVED = 200n;
const ETH_EVERY = 3_600;
const DOLLAR_EVERY = 86_400;
const DOLLAR = 100_000_000n;

/** Whether a feed would write its price down again now. `last`: the price it holds and when that was written. */
export function due(price: bigint, last: { price: bigint; at: number } | null, now: number, every: number): boolean {
  if (last === null || now - last.at >= every) return true;
  const by = price > last.price ? price - last.price : last.price - price;
  return by * MOVED >= last.price;
}

/** The two price feeds of the practice network. They move as Chainlink's do, which is less often than the market: a stop follows the feed. */
export class Feeds {
  constructor(
    private readonly chain: Pick<LocalChain, 'send' | 'client'>,
    private readonly prices: Pick<LivePrices, 'middle'>,
    private readonly clock: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  /** What a feed holds is read from the chain, so a restart changes nothing. */
  private async last(feed: Address): Promise<{ price: bigint; at: number } | null> {
    try {
      const [, price, , at] = await this.chain.client.readContract({ address: feed, abi: FEED_ABI, functionName: 'latestRoundData' });
      return { price, at: Number(at) };
    } catch (err) {
      // One that holds no price yet refuses.
      if (messageOf(err).includes('No data present')) return null;
      throw err;
    }
  }

  /** Writes down what is due. While there is no live price ETH's feed stays as it is, and grows old as a real one would. */
  async look(): Promise<void> {
    const eth = this.prices.middle();
    for (const { feed, price, every } of [
      { feed: USDC.feed, price: DOLLAR, every: DOLLAR_EVERY },
      { feed: WETH.feed, price: eth, every: ETH_EVERY },
    ])
      if (price !== null && due(price, await this.last(feed), this.clock(), every)) await this.chain.send(feed, 'push', [price]);
  }
}
