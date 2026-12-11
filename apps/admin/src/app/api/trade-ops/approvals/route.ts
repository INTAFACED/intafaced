import { actOnApproval, listApprovals, proposeRestriction, restrictionPayloadHash } from '@/lib/trade-ops/approvals-calls';
import { validateAct, validateApply } from '@/lib/trade-ops/approvals';
import { tradeOpsRoute } from '@/lib/trade-ops/bff';
import { BLOCKERS } from '@/lib/trade-ops/blockers';
import { blocked, ok, refused } from '@/lib/trade-ops/outcome';
import { validateChange } from '@/lib/trade-ops/restrictions';

export const dynamic = 'force-dynamic';

export const POST = (req: Request) =>
  tradeOpsRoute(req, async (ctx, body) => {
    const action = body.action;
    if (action === 'hash' || action === 'propose' || action === 'apply') {
      const change = validateChange({ ...body, action: body.change });
      if (!change.ok) return refused(change.code, change.message, 400);
      if (action === 'hash') return ok({ payloadHash: restrictionPayloadHash(change.value) });
      if (action === 'apply') {
        const apply = validateApply(body);
        if (!apply.ok) return refused(apply.code, apply.message, 400);
        return blocked(BLOCKERS.restriction_no_four_eyes);
      }
      return proposeRestriction(ctx, change.value);
    }
    if (action === 'list') {
      if (body.view !== 'pending' && body.view !== 'mine') return refused('trade_ops.view_invalid', 'Choose pending or mine.', 400);
      return listApprovals(ctx, body.view, 50);
    }
    if (action === 'approve' || action === 'reject' || action === 'revoke') {
      const act = validateAct({ ...body, verb: action }, ctx.session.userId);
      if (!act.ok) return refused(act.code, act.message, act.code === 'action_approval.same_person' ? 409 : 400);
      return actOnApproval(ctx, act.value);
    }
    return refused('trade_ops.action_unknown', 'Unknown approvals action.', 400);
  });
