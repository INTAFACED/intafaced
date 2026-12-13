import { protectedProcedure, TRPCError } from '@intafaced/contracts/trpc';
import { isInteractiveFounderPrincipal } from './auth/action-approval-audience.js';

export interface Founders {
  isFounder(userId: string): Promise<boolean>;
}

export function founderProcedure(founders: Founders) {
  return protectedProcedure.use(async ({ ctx, next }) => {
    const p = ctx.principal;
    if (!isInteractiveFounderPrincipal(p) || !(await founders.isFounder(p.userId)))
      throw new TRPCError({ code: 'FORBIDDEN', message: 'operator.denied' });
    return next({ ctx: { ...ctx, founderUserId: p.userId } });
  });
}
