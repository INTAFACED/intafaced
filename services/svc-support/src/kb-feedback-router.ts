import type { Principal } from '@intafaced/auth';
import { z } from 'zod';
import { supportKbArticleSchema } from '@intafaced/contracts/support';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { SUPPORT_KB_SEARCH_CLICK } from '@intafaced/contracts/support-customer-procedures';
import { publicProcedure, scopedProcedure } from '@intafaced/contracts/trpc';
import { SEARCH_QUERY_CONTRACT_MAX } from './kb-feedback.js';
import { supportRefusal } from './record-refusal.js';
import { kbViewerOf, requireSupportOps, type SupportService } from './support-service.js';

const voteOutput = z.object({
  articleId: z.string(),
  version: z.number().int().positive(),
  helpful: z.boolean(),
});

const readerToken = z.string().regex(/^[A-Za-z0-9_-]{16,80}$/);

const inlineSchema1 = z.object({
  id: z.string().min(1).max(200),
  helpful: z.boolean(),
  clientRequestId: z.string().min(1).max(200),
  readerToken,
});
const inlineSchema2 = z.object({ limit: z.number().int().positive().max(500).optional() }).optional();
const inlineSchema3 = z.array(
  z.object({
    articleId: z.string(),
    version: z.number().int().positive(),
    helpful: z.number().int().nonnegative(),
    unhelpful: z.number().int().nonnegative(),
  }),
);
const inlineSchema4 = z.object({ limit: z.number().int().positive().max(500).optional() }).optional();
const inlineSchema5 = z.array(z.object({ query: z.string(), at: z.string().datetime(), resultCount: z.literal(0) }));
const inlineSchema6 = z
  .object({
    q: z.string().max(SEARCH_QUERY_CONTRACT_MAX).optional(),
    limit: z.number().int().positive().max(500).optional(),
  })
  .optional();
const inlineSchema7 = z.object({ sources: z.array(supportKbArticleSchema) });

export function kbFeedbackProcedures(
  support: SupportService,
  mapError: (err: unknown) => never,
  helpCentreOpen: (principal: Pick<Principal, 'scopes'> | null | undefined) => Promise<void> = async () => {},
) {
  return {
    kbFeedbackPublic: publicProcedure
      .input(inlineSchema1)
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
      .input(inlineSchema2)
      .output(inlineSchema3)
      .query(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          return await support.kbFeedbackSummary({ limit: input?.limit });
        } catch (err) {
          mapError(err);
        }
      }),

    kbSearchMisses: scopedProcedure('support:ops')
      .input(inlineSchema4)
      .output(inlineSchema5)
      .query(async ({ ctx, input }) => {
        try {
          requireSupportOps(ctx.principal!);
          return await support.kbSearchMisses({ limit: input?.limit });
        } catch (err) {
          mapError(err);
        }
      }),

    kbSearchClick: mountRecord(
      SUPPORT_KB_SEARCH_CLICK,
      async ({ ctx, input }) => {
        await helpCentreOpen(ctx.principal);
        return support.kbSearchClick({ ...input, viewer: kbViewerOf(ctx.principal) });
      },
      supportRefusal,
    ),

    kbAnswer: publicProcedure
      .input(inlineSchema6)
      .output(inlineSchema7)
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
