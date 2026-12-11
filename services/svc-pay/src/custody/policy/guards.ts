import type { Sql } from 'postgres';
import { PayGuardRefusal, type PartialPayGuards } from '../../seams/guards.js';
import { evaluatePolicy } from './engine.js';
import { loadPublishedPolicy, withdrawalsUsedInWindow } from './service.js';
import { INTERNAL_RAIL } from '../../withdrawals/internal.js';

const PAY_CUSTODY_POLICY_MODE_ENV = 'PAY_CUSTODY_POLICY';
const GUARD_CUSTODY_POLICY_UNSET = 'pay.guard_custody_policy_unset' as const;
export const GUARD_CUSTODY_POLICY_BLOCKED = 'pay.guard_custody_policy_blocked' as const;
const GUARD_CUSTODY_POLICY_NO_MATCH = 'pay.guard_custody_policy_no_match' as const;
const GUARD_CUSTODY_POLICY_APPROVAL_UNWIRED = 'pay.guard_custody_policy_approval_unwired' as const;

export type CustodyPolicyMode = 'off' | 'required';

export function loadCustodyPolicyMode(env: Record<string, string | undefined>): CustodyPolicyMode {
  const raw = env[PAY_CUSTODY_POLICY_MODE_ENV];
  if (raw === undefined) return 'required';
  if (raw === 'off' || raw === 'required') return raw;
  throw new Error(`${PAY_CUSTODY_POLICY_MODE_ENV} must be "off" or "required" (got ${JSON.stringify(raw)}); refusing to boot`);
}

export function createCustodyPolicyGuards(deps: { readonly sql: Sql; readonly mode: CustodyPolicyMode }): PartialPayGuards {
  const mode = deps.mode;
  if (mode === 'off') return {};
  return {
    beforeUserMoneyWithdrawal: async (ctx) => {
      if (ctx.replay.kind !== 'fresh') return;
      if (ctx.rail === INTERNAL_RAIL) return;
      await ctx.tx`SELECT pg_advisory_xact_lock(hashtext(${`pay.withdrawal_limit:${ctx.userId}`}))`;
      const policy = await loadPublishedPolicy(ctx.tx);
      if (!policy) throw new PayGuardRefusal(GUARD_CUSTODY_POLICY_UNSET, 'refused');
      const decision = await evaluatePolicy(
        policy.rules,
        {
          initiator: ctx.userId,
          assetId: ctx.assetId,
          amount: ctx.amount,
          network: ctx.networkId ?? ctx.rail,
          destinationKind: ctx.destination.kind,
          destinationRef: ctx.destination.ref,
          txType: 'transfer',
        },
        withdrawalsUsedInWindow(ctx.tx, ctx.clientRef),
      );
      switch (decision.outcome) {
        case 'allow':
          return;
        case 'block':
          throw new PayGuardRefusal(GUARD_CUSTODY_POLICY_BLOCKED, 'refused');
        case 'no_match':
          throw new PayGuardRefusal(GUARD_CUSTODY_POLICY_NO_MATCH, 'refused');
        default:
          throw new PayGuardRefusal(GUARD_CUSTODY_POLICY_APPROVAL_UNWIRED, 'refused');
      }
    },
  };
}
