import { tradeOpsRoute } from '@/lib/trade-ops/bff';
import type { TradeCtx } from '@/lib/trade-ops/edge';
import { massCancelOutcome } from '@/lib/trade-ops/kill-switch-model';
import { handleMatchingRequest } from '@/lib/trade-ops/matching-edge';
import { refused, type Outcome } from '@/lib/trade-ops/outcome';

export const dynamic = 'force-dynamic';

async function handler(ctx: TradeCtx, body: Record<string, unknown>): Promise<Outcome<unknown>> {
  switch (body.action) {
    case 'halt_all':
    case 'resume_all':
      return handleMatchingRequest(ctx, body);
    case 'mass_cancel':
      return massCancelOutcome(body, ctx.session.userId);
    default:
      return refused('trade_ops.bad_action', 'Unknown kill switch action.', 400);
  }
}

export const POST = (req: Request) => tradeOpsRoute(req, handler);
