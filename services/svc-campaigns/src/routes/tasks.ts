import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { CAMPAIGNS_OPS_PAYOUTS_BOARD, CAMPAIGNS_TASKS_CLAIM, CAMPAIGNS_TASKS_PROGRESS } from '@intafaced/contracts/campaigns-procedures';
import {
  CAMPAIGNS_OPS_PAYOUTS_LIST,
  CAMPAIGNS_OPS_POT_APPROVE,
  CAMPAIGNS_OPS_POT_LIST,
  CAMPAIGNS_OPS_POT_REQUEST,
} from '@intafaced/contracts/campaigns-pot-procedures';
import { mapError, refusalOf, requireOpsMfa } from './kit.js';
import type { CampaignServices } from '../router.js';
import { CAMPAIGNS_REWARDS_MINE } from '@intafaced/contracts/campaigns-rewards-procedures';
import { CAMPAIGNS_TASKS_WELCOME_LIST, CAMPAIGNS_TASKS_WELCOME_CLAIM } from '@intafaced/contracts/campaigns-tasks-procedures';

const OPS_PARTS = { refusalOf, checks: { requireOpsMfa } };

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
        list: mountRecord(CAMPAIGNS_OPS_PAYOUTS_LIST, async ({ input }) => tasks.payoutRecords(input), OPS_PARTS),
      }),
      pot: router({
        list: mountRecord(CAMPAIGNS_OPS_POT_LIST, async () => tasks.fundings(), OPS_PARTS),
        request: mountRecord(
          CAMPAIGNS_OPS_POT_REQUEST,
          async ({ ctx, input }) => tasks.requestFunding({ ...input, actor: ctx.principal.userId }),
          OPS_PARTS,
        ),
        approve: mountRecord(
          CAMPAIGNS_OPS_POT_APPROVE,
          async ({ ctx, input }) => tasks.approveFunding({ reference: input.reference, actor: ctx.principal.userId }),
          OPS_PARTS,
        ),
      }),
    },
  };
}
