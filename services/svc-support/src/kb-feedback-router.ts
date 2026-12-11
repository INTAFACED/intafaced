import type { Principal } from '@intafaced/auth';
import { z } from 'zod';
import { supportKbArticleSchema } from '@intafaced/contracts/support';
import { publicProcedure, scopedProcedure } from '@intafaced/contracts/trpc';
import { SEARCH_QUERY_CONTRACT_MAX } from './kb-feedback.js';
import { requireSupportOps, type SupportService } from './support-service.js';

const voteOutput = z.object({
  articleId: z.string(),
  version: z.number().int().positive(),
  helpful: z.boolean(),
});

const readerToken = z.string().regex(/^[A-Za-z0-9_-]{16,80}$/);

export function kbFeedbackProcedures(
  support: SupportService,
  mapError: (err: unknown) => never,
  helpCentreOpen: (principal: Pick<Principal, 'scopes'> | null | undefined) => Promise<void> = async () => {},
) {
  return {
    kbFeedbackPublic: publicProcedure
      .input(
        z.object({
          id: z.string().min(1).max(200),
          helpful: z.boolean(),
          clientRequestId: z.string().min(1).max(200),
          readerToken,
        }),
      )
      .output(voteOutput)
      .mutation(async ({ input }) => {
        await helpCentreOpen(null);
        try {
          return await support.kbFeedbackPublic(input);
        } catch (err) {
          mapError(err);
        }
      }),

    kbFeedbackSummary: scopedProcedure('support:ops')
      .input(z.object({ limit: z.number().int().positive().max(500).optional() }).optional())
      .output(
        z.array(
          z.object({
            articleId: z.string(),
            version: z.number().int().positive(),
            helpful: z.number().int().nonnegative(),
            unhelpful: z.number().int().nonnegative(),
          }),
        ),
      )
      .query(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          return await support.kbFeedbackSummary({ limit: input?.limit });
        } catch (err) {
          mapError(err);
        }
      }),

    kbSearchMisses: scopedProcedure('support:ops')
      .input(z.object({ limit: z.number().int().positive().max(500).optional() }).optional())
      .output(z.array(z.object({ query: z.string(), at: z.string().datetime(), resultCount: z.literal(0) })))
      .query(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          return await support.kbSearchMisses({ limit: input?.limit });
        } catch (err) {
          mapError(err);
        }
      }),

    kbSearchClick: publicProcedure
      .input(
        z.object({
          articleId: z.string().min(1).max(200),
          query: z.string().min(1).max(SEARCH_QUERY_CONTRACT_MAX),
          clientRequestId: z.string().min(1).max(200),
        }),
      )
      .output(z.object({ recorded: z.boolean() }))
      .mutation(async ({ ctx, input }) => {
        try {
          await helpCentreOpen(ctx.principal);
          return await support.kbSearchClick({
            ...input,
            viewer: { signedIn: Boolean(ctx.principal), staff: Boolean(ctx.principal?.scopes.includes('support:ops')) },
          });
        } catch (err) {
          mapError(err);
        }
      }),

    kbAnswer: publicProcedure
      .input(
        z
          .object({
            q: z.string().max(SEARCH_QUERY_CONTRACT_MAX).optional(),
            limit: z.number().int().positive().max(500).optional(),
          })
          .optional(),
      )
      .output(z.object({ sources: z.array(supportKbArticleSchema) }))
      .query(async ({ ctx, input }) => {
        try {
          await helpCentreOpen(ctx.principal);
          return await support.kbAnswer(input?.q ?? '', {
            limit: input?.limit,
            viewer: { signedIn: Boolean(ctx.principal), staff: Boolean(ctx.principal?.scopes.includes('support:ops')) },
          });
        } catch (err) {
          mapError(err);
        }
      }),
  };
}
