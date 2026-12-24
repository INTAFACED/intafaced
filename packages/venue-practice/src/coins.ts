import { add, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { AccountChange } from './change.js';
import { symbolOf } from './market.js';

/**
 * The coins a person can own here. External: the real exchange trades a future of each (its `meta`, read 24 Dec 2026), and a coin is
 * bought and sold on the book of that future: of most of them it has no market of the coin itself.
 */
const COINS: ReadonlySet<string> = new Set('BTC ETH SOL LINK XRP SUI AVAX AAVE ADA DOGE NEAR UNI DOT HYPE BNB LTC'.split(' '));
const PAID_IN = '-USDC';

export const coinSymbol = (coin: string): string => `${coin}${PAID_IN}`;

export const isOwnable = (coin: string): boolean => COINS.has(coin);

/** The coin that `BTC-USDC` buys. Null: the symbol is no coin market. */
export function coinOf(symbol: string): string | null {
  const coin = symbol.endsWith(PAID_IN) ? symbol.slice(0, -PAID_IN.length) : '';
  return COINS.has(coin) ? coin : null;
}

/** External: the last decimal the real exchange rounds a coin's fee to (its spot tokens keep 8 or more, read 24 Dec 2026). */
export const COIN_UNIT = parseAmount('0.00000001');

/** The market a symbol is traded in: a coin has the book, the price and the trades of its own future. */
export function tradedAs(symbol: string): string {
  const coin = coinOf(symbol);
  return coin === null ? symbol : symbolOf(coin);
}

export interface CoinDeal {
  readonly coin: string;
  readonly fillId: string;
  readonly side: 'buy' | 'sell';
  readonly price: Amount;
  readonly size: Amount;
  /** Paid in the coin on a purchase, in dollars on a sale. */
  readonly venueFee: Amount;
  /** In dollars, and only on a sale. */
  readonly builderFee: Amount;
}

/** Dollars one way and coins the other, under one key. A price times a size has at most six decimals here, so nothing is rounded. */
export function bookCoin(tx: AccountChange, d: CoinDeal): void {
  const ref = `coin:${d.fillId}`;
  const worth = mul(d.price, d.size);
  if (d.side === 'buy') {
    tx.put('coin', ref, -worth);
    tx.hold(d.coin, ref, sub(d.size, d.venueFee));
  } else {
    tx.put('coin', ref, sub(worth, add(d.venueFee, d.builderFee)));
    tx.hold(d.coin, ref, -d.size);
  }
}

export const heldOf = (coins: ReadonlyMap<string, Amount>, coin: string): Amount => coins.get(coin) ?? ZERO;
