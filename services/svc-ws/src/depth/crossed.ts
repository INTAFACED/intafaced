import { bookTop, type DepthBook } from '@intafaced/market-data';

export function bookIsCrossed(book: DepthBook): boolean {
  const top = bookTop(book);
  return top.bestBid !== null && top.bestAsk !== null && top.bestBid >= top.bestAsk;
}
