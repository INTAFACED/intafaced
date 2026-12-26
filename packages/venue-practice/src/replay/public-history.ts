import {
  AddressReader,
  type Allowance,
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
 * Polite FIFO sliding-window allowance for dedicated standalone CI runners with zero live charts
 * sharing the runner's IP (default 960 weight/min = 80% of Hyperliquid's 1,200/min IP ceiling).
 */
function createDedicatedAllowance(weightPerMin: number): Allowance {
  const WINDOW_MS = 60_000;
  const spent: { atMs: number; cost: number }[] = [];
  let total = 0;
  let heldUntilMs = 0;
  let tail: Promise<void> = Promise.resolve();

  const waitMs = (cost: number): number => {
    const now = Date.now();
    while (spent.length > 0 && spent[0]!.atMs <= now - WINDOW_MS) {
      total -= spent.shift()!.cost;
    }
    const holdWait = heldUntilMs > now ? heldUntilMs - now : 0;
    let over = total + Math.min(cost, weightPerMin) - weightPerMin;
    if (over <= 0) return holdWait;
    for (const entry of spent) {
      over -= entry.cost;
      if (over <= 0) return Math.max(holdWait, entry.atMs + WINDOW_MS - now + 25);
    }
    return Math.max(holdWait, WINDOW_MS);
  };

  return {
    room(weight: number): Promise<void> {
      const next = tail.then(async () => {
        for (;;) {
          const delay = waitMs(weight);
          if (delay <= 0) {
            spent.push({ atMs: Date.now(), cost: weight });
            total += weight;
            return;
          }
          await new Promise<void>((resolve) => setTimeout(resolve, delay));
        }
      });
      tail = next.catch(() => undefined);
      return next;
    },
    held(ms: number): void {
      heldUntilMs = Math.max(heldUntilMs, Date.now() + Math.max(ms, 10_000));
    },
  };
}

/**
 * Strictly read-only facade combining `MarketReader` (public candles/markets) and `AddressReader`
 * (public historical fills, funding, moves, portfolio equity, and live open orders).
 * Can never sign or submit any order.
 */
export function createPublicReplayReader(options?: {
  readonly warn?: (message: string) => void;
  readonly dedicatedWeightPerMin?: number;
}): PublicReplayReader {
  const market = new MarketReader({
    events: {
      onBook: () => undefined,
      onTrades: () => undefined,
      onPrices: () => undefined,
      onAway: () => undefined,
    },
    warn: options?.warn ?? (() => undefined),
  });
  const allowance: Allowance =
    options?.dedicatedWeightPerMin !== undefined ? createDedicatedAllowance(options.dedicatedWeightPerMin) : market;
  const addresses = new AddressReader({ allowance });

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
