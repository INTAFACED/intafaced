import { tradeOpsRoute } from '@/lib/trade-ops/bff';
import type { TradeCtx } from '@/lib/trade-ops/edge';
import { refused, type Outcome } from '@/lib/trade-ops/outcome';
import { readBuilderRecovery, recordBuilderRecovery, withdrawBuilderRecovery } from '@/lib/trade-ops/builder-recovery';

export const dynamic = 'force-dynamic';

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

async function handler(ctx: TradeCtx, body: Record<string, unknown>): Promise<Outcome<unknown>> {
  if (body.action === 'read') return readBuilderRecovery(ctx);
  if (body.action === 'record') {
    const method = text(body.method);
    if (method.length < 10)
      return refused('trade_ops.builder_recovery_method_required', 'Write how the address is recovered (at least 10 characters).', 400);
    const at = new Date(text(body.lastTestedAt));
    if (Number.isNaN(at.getTime()))
      return refused('trade_ops.builder_recovery_tested_required', 'Give when the recovery was last tested.', 400);
    return recordBuilderRecovery(ctx, { method, lastTestedAt: at.toISOString() });
  }
  if (body.action === 'withdraw') {
    const recordId = text(body.recordId);
    if (!/^\d+$/.test(recordId)) return refused('trade_ops.builder_recovery_record_required', 'Choose the record to withdraw.', 400);
    return withdrawBuilderRecovery(ctx, { recordId });
  }
  return refused('trade_ops.bad_action', 'Unknown action.', 400);
}

export const POST = (req: Request) => tradeOpsRoute(req, handler);
