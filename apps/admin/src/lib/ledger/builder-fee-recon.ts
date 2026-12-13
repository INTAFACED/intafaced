import 'server-only';
import { edgeCall, trpcSpec, type Outcome, type TradeCtx } from '@/lib/trade-ops';
import { parseBuilderFeeRecon, type BuilderFeeRecon } from './builder-fee-recon-parse';

export function readBuilderFeeRecon(ctx: TradeCtx, from: string, to: string): Promise<Outcome<BuilderFeeRecon>> {
  return edgeCall(ctx, trpcSpec('trade', 'admin.builderFees.recon', 'query', { from, to }, parseBuilderFeeRecon));
}
