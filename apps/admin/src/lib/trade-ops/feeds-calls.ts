import 'server-only';
import { edgeCall, trpcSpec, type TradeCtx } from './edge';
import type { Outcome } from './outcome';
import { parseFeedListView, type FeedListView } from './feeds-model';

export function readFeeds(ctx: TradeCtx): Promise<Outcome<FeedListView>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.feedHealth.list', 'query', {}, parseFeedListView));
}
