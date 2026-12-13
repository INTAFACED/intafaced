import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { poolSettleInputSchema, poolSettleSchema } from '@intafaced/contracts/campaigns-catalogue';
import { CAMPAIGNS_POOL_BOARD } from '@intafaced/contracts/campaigns-procedures';
import { CampaignsError } from '../codes.js';
import { mapError, opsProcedure, refusalOf } from './kit.js';
import type { CampaignServices } from '../router.js';

export function poolRoutes({ pools }: CampaignServices) {
  return {
    customer: {
      pool: router({
        board: mountRecord(
          CAMPAIGNS_POOL_BOARD,
          async ({ ctx, input }) => {
            if (!pools) throw new CampaignsError('campaigns.store_unwired', 'Reward pools are not wired');
            return pools.board({
              campaignId: input.campaignId,
              accountId: ctx.principal.userId,
              forwarded: forwardedPrincipalHeaders(ctx),
            });
          },
          refusalOf,
        ),
      }),
    },
    opsCampaigns: {
      pool: router({
        settle: opsProcedure
          .input(poolSettleInputSchema)
          .output(poolSettleSchema)
          .mutation(async ({ ctx, input }) => {
            try {
              if (!pools) throw new CampaignsError('campaigns.store_unwired', 'Reward pools are not wired');
              return await pools.settle(input.campaignId, input.day, { actor: ctx.principal!.userId, reason: input.reason });
            } catch (err) {
              mapError(err);
            }
          }),
      }),
    },
  };
}
