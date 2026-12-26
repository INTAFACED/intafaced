import { AddressReader } from '@intafaced/address-reader';
import { MarketReader } from '@intafaced/market-reader';

/** The same public readers as replay, with one shared budget and no signing or order path. */
export function createPublicReplayReader() {
  const market = new MarketReader({
    events: {
      onBook: () => undefined,
      onTrades: () => undefined,
      onPrices: () => undefined,
      onAway: () => undefined,
    },
    warn: () => undefined,
  });
  const addresses = new AddressReader({ allowance: market });

  return {
    filledOrders: (address: string) => addresses.filledOrders(address),
    rates: (coin: string, startMs: number, endMs: number) => market.fundingHistory({ coin, startMs, endMs, turn: 'person' }),
    traders: (coins: readonly string[]) => addresses.traders(coins),
    fills: (address: string) => addresses.fills(address, 'person'),
    moves: (address: string, sinceMs: number) => addresses.moves(address, sinceMs, 'person'),
    record: (address: string) => addresses.record(address, 'person'),
    close: () => {
      addresses.close();
      market.close();
    },
  };
}
export type PublicReplayReader = ReturnType<typeof createPublicReplayReader>;
