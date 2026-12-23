/** What a line is read against: the markets, and this person's own positions, orders and money. Nothing here sends or decides. */
import { abs, div, formatAmount, max, min, mul, parseAmount, SCALE, ZERO, type Amount } from '@intafaced/money-math';
import { roundScaled } from '../../../data/decimal';
import type { Dec, Market, MarketId } from '../../plug';

export { abs, div, max, min, mul, ZERO, type Amount };
export const ONE = SCALE;
export type Dir = 1 | -1;

export interface Pos {
  readonly market: MarketId;
  readonly dir: Dir;
  readonly size: Amount;
  /** What it was bought or sold for. */
  readonly cost: Amount;
  readonly lev: Amount;
  /** The margin set apart for it. Null: it shares the account. */
  readonly iso: Amount | null;
  readonly stop: { readonly price: Amount } | null;
  readonly target: { readonly price: Amount } | null;
}
export interface Mine {
  readonly pos: readonly Pos[];
  /** The positions or the coins weren't read. Then what is missing here says nothing. */
  readonly unread?: boolean;
  readonly coins: readonly { readonly where: 'trading'; readonly market: MarketId; readonly amount: Amount }[];
  readonly orders: readonly { readonly market: MarketId }[];
  readonly watch: readonly MarketId[];
  /** The leverage and margin a new trade there would use. Null: not read yet. */
  setting(id: MarketId): { readonly lev: Amount; readonly mode: 'cross' | 'isolated' } | null;
  /** What the last trade sized by its risk could lose. */
  readonly lastRisk: Amount | null;
  /** Null: the account can't be read, so no share of it can be worked out. */
  readonly money: { readonly equity: Amount; readonly free: Amount } | null;
}
export interface Look {
  market(id: MarketId): Market | null;
  mark(id: MarketId): Amount | null;
  /** The best prices, where they are known. */
  best(id: MarketId): { readonly bid: Amount | null; readonly ask: Amount | null };
}

export const parse = (one: string): Amount => parseAmount(one);
export const text = (one: Amount): Dec => formatAmount(one);
export const posOf = (s: Mine, id: MarketId): Pos | undefined => s.pos.find((one) => one.market === id);

/** On the market's step, to the nearest. */
export function toStep(m: Market, price: Amount): Amount {
  if (price <= ZERO) return price;
  const step = parse(m.priceStep(text(price)));
  if (step <= ZERO) return price;
  const low = price - (price % step);
  return (price - low) * 2n >= step ? low + step : low;
}

export const round = (one: Amount, places: number): Amount => roundScaled(one, places);
/** "44,200", "0.25": no more digits than the number has. */
export function num(one: Amount, places = 8): string {
  const [whole = '0', part = ''] = formatAmount(abs(round(one, places))).split('.');
  return (one < ZERO ? '-' : '') + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (part ? `.${part}` : '');
}
/** "214.30 USDC" */
export function usd(one: Amount, quote = 'USDC'): string {
  const [whole = '0', part = ''] = formatAmount(abs(round(one, 2))).split('.');
  return `${one < ZERO ? '-' : ''}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${part.padEnd(2, '0')} ${quote}`;
}
