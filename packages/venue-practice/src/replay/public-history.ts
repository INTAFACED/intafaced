import {
  AddressReader,
  type RealAccount,
  type RealFill,
  type RealFunding,
  type RealLines,
  type RealMove,
  type RealRecord,
  type RealRole,
  type RealSubAccount,
} from '@intafaced/address-reader';
import { MarketReader, type RealCandle, type RealMarket } from '@intafaced/market-reader';
import type { Amount } from '@intafaced/ledger-client/money';

export interface PublicReplayReader {
  markets(): Promise<readonly RealMarket[]>;
  candles(ask: {
    readonly coin: string;
    readonly interval: string;
    readonly startMs: number;
    readonly endMs: number;
    readonly turn: 'first' | 'person' | 'past' | 'later';
  }): Promise<readonly RealCandle[]>;
  traders(coins: readonly string[]): Promise<readonly string[]>;
  role(address: string): Promise<RealRole>;
  fills(address: string, turn?: 'first' | 'person' | 'past'): Promise<RealLines<RealFill>>;
  funding(
    address: string,
    range: { readonly fromMs: number; readonly untilMs: number },
    turn?: 'first' | 'person' | 'past',
  ): Promise<readonly RealFunding[] | null>;
  moves(address: string, sinceMs: number, turn?: 'first' | 'person' | 'past'): Promise<RealLines<RealMove>>;
  others(address: string): Promise<readonly RealSubAccount[]>;
  record(address: string, turn?: 'first' | 'person' | 'past'): Promise<RealRecord>;
  account(address: string): Promise<RealAccount>;
  volume(address: string): Promise<ReadonlyMap<string, Amount>>;
  close(): void;
}

/**
 * Strictly read-only facade combining `MarketReader` (shared Hyperliquid rate budget + public candles/markets)
 * and `AddressReader` (public historical fills, funding, moves, portfolio equity, and live open orders).
 * Can never sign or submit any order. Intended for offline/runner replay evaluation.
 */
export function createPublicReplayReader(options?: { readonly warn?: (message: string) => void }): PublicReplayReader {
  const market = new MarketReader({
    events: {
      onBook: () => undefined,
      onTrades: () => undefined,
      onPrices: () => undefined,
      onAway: () => undefined,
    },
    warn: options?.warn ?? (() => undefined),
  });
  const addresses = new AddressReader({ allowance: market });

  return {
    markets: () => market.markets(),
    candles: (ask) => market.candles(ask),
    traders: (coins) => addresses.traders(coins),
    role: (address) => addresses.role(address),
    fills: (address, turn = 'person') => addresses.fills(address, turn),
    funding: (address, range, turn = 'person') => addresses.funding(address, range, turn),
    moves: (address, sinceMs, turn = 'person') => addresses.moves(address, sinceMs, turn),
    others: (address) => addresses.others(address),
    record: (address, turn = 'person') => addresses.record(address, turn),
    account: (address) => addresses.account(address),
    volume: (address) => addresses.volume(address),
    close: () => {
      addresses.close();
      market.close();
    },
  };
}
