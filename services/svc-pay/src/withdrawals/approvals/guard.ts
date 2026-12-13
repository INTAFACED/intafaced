import { parseAmount } from '@intafaced/ledger-client';
import { PayGuardRefusal, type PartialPayGuards } from '../../seams/guards.js';
import { approvalLockKey, policyAppliesTo } from './service.js';

const GUARD_WITHDRAWAL_APPROVAL_REQUIRED = 'pay.guard_withdrawal_approval_required' as const;
const GUARD_WITHDRAWAL_APPROVAL_TERMS = 'pay.guard_withdrawal_approval_terms' as const;

export function createWithdrawalApprovalGuards(deps: { now?: () => Date } = {}): PartialPayGuards {
  const now = deps.now ?? (() => new Date());
  return {
    beforeUserMoneyWithdrawal: async (ctx) => {
      await ctx.tx`SELECT pg_advisory_xact_lock(hashtext(${approvalLockKey(ctx.userId, ctx.assetId)}))`;
      const [request] = await ctx.tx<
        Array<{
          status: string;
          hold_at_submit: boolean;
          asset_id: string;
          amount: string;
          rail: string;
          destination: { kind: string; ref: string };
        }>
      >`
        SELECT status, hold_at_submit, asset_id, amount::text AS amount, rail, destination
          FROM pay.withdrawal_approval_requests
         WHERE user_id = ${ctx.userId} AND client_ref = ${ctx.clientRef}`;
      if (request) {
        const frozen =
          request.asset_id === ctx.assetId &&
          parseAmount(request.amount) === ctx.amount &&
          request.rail === ctx.rail &&
          request.destination.kind === ctx.destination.kind &&
          request.destination.ref === ctx.destination.ref;
        if (!frozen) throw new PayGuardRefusal(GUARD_WITHDRAWAL_APPROVAL_TERMS, 'refused');
        const sendable =
          request.status === 'approved' ||
          request.status === 'executed' ||
          (request.status === 'pending' && request.hold_at_submit && ctx.stopAfterHold === true);
        if (!sendable) throw new PayGuardRefusal(GUARD_WITHDRAWAL_APPROVAL_REQUIRED, 'refused');
        return;
      }
      if (ctx.replay.kind !== 'fresh') return;
      if (await policyAppliesTo(ctx.tx, now(), ctx.userId, ctx.assetId, ctx.amount, ctx.clientRef)) {
        throw new PayGuardRefusal(GUARD_WITHDRAWAL_APPROVAL_REQUIRED, 'refused');
      }
    },
  };
}
