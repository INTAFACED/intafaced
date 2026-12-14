import { z } from 'zod';
import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { router } from '@intafaced/contracts/trpc';
import {
  payoutRecordListSchema,
  potFundingApproveInputSchema,
  potFundingRequestInputSchema,
  potFundingSchema,
} from '@intafaced/contracts/campaigns-catalogue';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { CAMPAIGNS_OPS_PAYOUTS_BOARD, CAMPAIGNS_TASKS_CLAIM, CAMPAIGNS_TASKS_PROGRESS } from '@intafaced/contracts/campaigns-procedures';
import { mapError, opsProcedure, refusalOf, requireOpsMfa } from './kit.js';
import type { CampaignServices } from '../router.js';
import { CAMPAIGNS_REWARDS_MINE } from '@intafaced/contracts/campaigns-rewards-procedures';
import { CAMPAIGNS_TASKS_WELCOME_LIST, CAMPAIGNS_TASKS_WELCOME_CLAIM } from '@intafaced/contracts/campaigns-tasks-procedures';

const inlineSchema1 = z.object({ campaignId: z.string().min(1).max(128).optional() }).strict();
const inlineSchema2 = z.array(potFundingSchema);

export function taskRoutes({ tasks }: CampaignServices) {
  return {
    customer: {
      tasks: router({
        progress: mountRecord(
          CAMPAIGNS_TASKS_PROGRESS,
          async ({ ctx, input }) =>
            tasks.progress({ campaignId: input.campaignId, accountId: ctx.principal.userId, forwarded: forwardedPrincipalHeaders(ctx) }),
          refusalOf,
        ),
        claim: mountRecord(
          CAMPAIGNS_TASKS_CLAIM,
          async ({ ctx, input }) =>
            tasks.claim({ campaignId: input.campaignId, accountId: ctx.principal.userId, forwarded: forwardedPrincipalHeaders(ctx) }),
          refusalOf,
        ),
        welcome: router({
          list: mountRecord(
            CAMPAIGNS_TASKS_WELCOME_LIST,
            async ({ ctx }) => {
              try {
                return await tasks.welcomeChecklist({ accountId: ctx.principal!.userId, forwarded: forwardedPrincipalHeaders(ctx) });
              } catch (err) {
                mapError(err);
              }
            },
            refusalOf,
          ),
          claim: mountRecord(
            CAMPAIGNS_TASKS_WELCOME_CLAIM,
            async ({ ctx, input }) => {
              try {
                return await tasks.welcomeClaim({
                  accountId: ctx.principal!.userId,
                  event: input.event,
                  forwarded: forwardedPrincipalHeaders(ctx),
                });
              } catch (err) {
                mapError(err);
              }
            },
            refusalOf,
          ),
        }),
      }),

      rewards: router({
        mine: mountRecord(
          CAMPAIGNS_REWARDS_MINE,
          async ({ ctx }) => {
            try {
              return await tasks.myRewards({ accountId: ctx.principal!.userId, forwarded: forwardedPrincipalHeaders(ctx) });
            } catch (err) {
              mapError(err);
            }
          },
          refusalOf,
        ),
      }),
    },
    ops: {
      payouts: router({
        board: mountRecord(
          CAMPAIGNS_OPS_PAYOUTS_BOARD,
          async ({ ctx, input }) => {
            requireOpsMfa(ctx);
            return tasks.payoutBoard(input);
          },
          refusalOf,
        ),
        list: opsProcedure
          .input(inlineSchema1)
          .output(payoutRecordListSchema)
          .query(async ({ input }) => {
            try {
              return await tasks.payoutRecords(input);
            } catch (err) {
              mapError(err);
            }
          }),
      }),
      pot: router({
        list: opsProcedure.output(inlineSchema2).query(async () => {
          try {
            return await tasks.fundings();
          } catch (err) {
            mapError(err);
          }
        }),
        request: opsProcedure
          .input(potFundingRequestInputSchema)
          .output(potFundingSchema)
          .mutation(async ({ ctx, input }) => {
            try {
              return await tasks.requestFunding({ ...input, actor: ctx.principal!.userId });
            } catch (err) {
              mapError(err);
            }
          }),
        approve: opsProcedure
          .input(potFundingApproveInputSchema)
          .output(potFundingSchema)
          .mutation(async ({ ctx, input }) => {
            try {
              return await tasks.approveFunding({ reference: input.reference, actor: ctx.principal!.userId });
            } catch (err) {
              mapError(err);
            }
          }),
      }),
    },
  };
}
