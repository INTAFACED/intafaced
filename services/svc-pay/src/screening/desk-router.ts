import { requireMfa } from '@intafaced/auth';
import { router, scopedProcedure } from '@intafaced/contracts/trpc';
import { screeningDeskToTrpcError } from './desk-errors.js';
import {
  caseDecideInputSchema,
  caseDetailSchema,
  caseKeyInputSchema,
  caseListInputSchema,
  caseListSchema,
  caseRescreenInputSchema,
  caseViewSchema,
  listStatusSchema,
} from './desk-schemas.js';
import type { ScreeningDeskService } from './desk-service.js';
import { z } from 'zod';
import { makeTrpcWrap } from '../namespaces/trpc-domain-error.js';

const wrap = makeTrpcWrap(screeningDeskToTrpcError);

const inlineSchema1 = z.object({}).strict().optional();

export function createScreeningRouter(desk: ScreeningDeskService) {
  const compliance = scopedProcedure('admin:compliance', { module: 'pay' });
  return router({
    screening: router({
      cases: router({
        list: compliance
          .input(caseListInputSchema)
          .output(caseListSchema)
          .query(({ input }) => wrap(() => desk.list(input))),
        get: compliance
          .input(caseKeyInputSchema)
          .output(caseDetailSchema)
          .query(({ input }) => wrap(() => desk.get(input.subjectKind, input.caseId))),
        decide: compliance
          .input(caseDecideInputSchema)
          .output(caseViewSchema)
          .mutation(({ ctx, input }) =>
            wrap(async () => {
              requireMfa(ctx.principal);
              return desk.decide(ctx.principal.userId, input);
            }),
          ),
        rescreen: compliance
          .input(caseRescreenInputSchema)
          .output(caseViewSchema)
          .mutation(({ ctx, input }) =>
            wrap(async () => {
              requireMfa(ctx.principal);
              return desk.rescreen(ctx.principal.userId, input);
            }),
          ),
      }),
      sanctions: router({
        status: compliance
          .input(inlineSchema1)
          .output(listStatusSchema)
          .query(() => desk.listStatus()),
      }),
    }),
  });
}
