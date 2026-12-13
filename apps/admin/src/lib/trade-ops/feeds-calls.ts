import 'server-only';
import { edgeCall, trpcSpec, type TradeCtx } from './edge';
import type { Outcome } from './outcome';
import { parseFeedListView, parseFeedMarketView, type FeedListView, type FeedMarketView } from './feeds-model';

export function readFeeds(ctx: TradeCtx): Promise<Outcome<FeedListView>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.feedHealth.list', 'query', {}, parseFeedListView));
}

export function readFeedMarket(ctx: TradeCtx, symbol: string, gapWindowMinutes: number): Promise<Outcome<FeedMarketView>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.feedHealth.market', 'query', { symbol, gapWindowMinutes }, parseFeedMarketView));
}
