import { tradeOpsRoute } from '@/lib/trade-ops/bff';
import type { TradeCtx } from '@/lib/trade-ops/edge';
import { ok, refused, type Outcome } from '@/lib/trade-ops/outcome';
import {
  approvedVenueChange,
  proposeVenueChange,
  readVenueMarkets,
  venueChangeRequest,
  writeVenueChange,
} from '@/lib/trade-ops/venue-markets-calls';

export const dynamic = 'force-dynamic';

const TOKEN = /^[A-Za-z0-9_.:-]{1,128}$/;

async function handler(ctx: TradeCtx, body: Record<string, unknown>): Promise<Outcome<unknown>> {
  if (body.action === 'read') return readVenueMarkets(ctx);
  if (body.action !== 'propose' && body.action !== 'apply') return refused('trade_ops.bad_action', 'Unknown venue markets action.', 400);
  const req = await venueChangeRequest(ctx, body);
  if (req.kind !== 'ok') return req;
  if (body.action === 'propose') {
    const filed = await proposeVenueChange(ctx, req.data);
    return filed.kind === 'ok'
      ? ok(
          { approval: filed.data, payloadHash: req.data.hashAt(req.data.currentVersion), expectedVersion: req.data.currentVersion },
          filed.asOf,
        )
      : filed;
  }
  const approvalId = typeof body.approvalId === 'string' ? body.approvalId.trim() : '';
  if (!TOKEN.test(approvalId)) return refused('trade_ops.approval_id_invalid', 'Enter the id of an APPROVED request.', 400);
  const approval = await approvedVenueChange(ctx, approvalId, req.data);
  if (approval.kind !== 'ok') return approval;
  return writeVenueChange(ctx, req.data, approval.data);
}

export const POST = (req: Request) => tradeOpsRoute(req, handler);
