import { z } from 'zod';
import { router, scopedProcedure, publicProcedure } from './trpc.js';
import { BASE_PERKS, getPerksInput, getRankInput, rankPerksSchema, rankStateSchema, principalSummarySchema } from './identity.js';

export const exampleIdentityRouter = router({
  health: publicProcedure.output(z.object({ ok: z.literal(true), service: z.string() })).query(() => ({
    ok: true as const,
    service: 'svc-identity',
  })),

  rank: router({
    get: scopedProcedure('identity:read')
      .input(getRankInput)
      .output(rankStateSchema)
      .query(({ input }) => ({
        userId: input.userId,
        rank: 0,
        xp: '0',
        seasonXp: '0',
        nextRankAt: '1000',
        updatedAt: new Date().toISOString(),
      })),

    perks: scopedProcedure('identity:read')
      .input(getPerksInput)
      .output(rankPerksSchema)
      .query(() => BASE_PERKS),
  }),

  me: scopedProcedure('identity:read', { module: 'identity' })
    .output(principalSummarySchema)
    .query(({ ctx }) => ({
      userId: ctx.principal.userId,
      handle: 'sovereign',
      tier: ctx.principal.tier,
      region: ctx.region.length === 2 ? ctx.region : null,
      rank: 0,
      modes: ['trader' as const],
      blueprintId: null,
    })),
});

export type ExampleIdentityRouter = typeof exampleIdentityRouter;
