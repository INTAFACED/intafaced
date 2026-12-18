import { bookFromSnapshot, bookTop, type DepthBook, type DepthSnapshot } from '@intafaced/market-data';

export function bookIsCrossed(book: DepthBook): boolean {
  const top = bookTop(book);
  return top.bestBid !== null && top.bestAsk !== null && top.bestBid >= top.bestAsk;
}

export function snapshotIsCrossed(snapshot: DepthSnapshot): boolean {
  return bookIsCrossed(bookFromSnapshot(snapshot));
}
