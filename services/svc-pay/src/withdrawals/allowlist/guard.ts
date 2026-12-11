import { PayGuardRefusal, type PartialPayGuards } from '../../seams/guards.js';
import { allowlistLockKey, decideDestination } from './service.js';

const GUARD_DESTINATION_NOT_ALLOWLISTED = 'pay.guard_destination_not_allowlisted' as const;

export function createAllowlistGuards(): PartialPayGuards {
  return {
    beforeUserMoneyWithdrawal: async (ctx) => {
      if (ctx.replay.kind !== 'fresh') return;
      await ctx.tx`SELECT pg_advisory_xact_lock(hashtext(${allowlistLockKey(ctx.userId)}))`;
      const decision = await decideDestination(ctx.tx, ctx.userId, ctx.assetId, ctx.amount, ctx.destination);
      if (!decision.allowed) throw new PayGuardRefusal(GUARD_DESTINATION_NOT_ALLOWLISTED, 'refused');
      if (decision.via === 'entry' && !ctx.stopAfterHold) {
        await ctx.tx`UPDATE pay.allowlist_entries SET last_used_at = now() WHERE id = ${decision.entryId!}`;
      }
    },
  };
}
