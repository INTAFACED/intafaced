import { z } from 'zod';
import {
  supportWithdrawalFreezeRecordsResultSchema,
  supportWithdrawalFreezeResultSchema,
} from '@intafaced/contracts/support-withdrawal-freeze';
import { scopedProcedure } from '@intafaced/contracts/trpc';
import { requireSupportOps } from './support-service.js';
import type { WithdrawalFreezes } from './withdrawal-freeze.js';

const inlineSchema1 = z.object({ ticketId: z.string().guid(), reason: z.string().trim().min(1).max(500) }).strict();
const inlineSchema2 = z.object({ ticketId: z.string().guid() }).strict();

export function withdrawalFreezeProcedures(freezes: WithdrawalFreezes, mapError: (err: unknown) => never) {
  return {
    requestWithdrawalFreeze: scopedProcedure('support:ops')
      .input(inlineSchema1)
      .output(supportWithdrawalFreezeResultSchema)
      .mutation(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal);
          return await freezes.request(ctx.principal.userId, input);
        } catch (err) {
          mapError(err);
        }
      }),
    withdrawalFreezeRecords: scopedProcedure('support:ops')
      .input(inlineSchema2)
      .output(supportWithdrawalFreezeRecordsResultSchema)
      .query(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal);
          return await freezes.records(ctx.principal.userId, input);
        } catch (err) {
          mapError(err);
        }
      }),
  };
}
