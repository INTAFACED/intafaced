import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  CAMPAIGNS_OPS_CAMPAIGNS_DISTRIBUTION_PLAN,
  CAMPAIGNS_OPS_CAMPAIGNS_DISTRIBUTION_RUN,
} from '@intafaced/contracts/campaigns-procedures';
import { CampaignsError } from '../codes.js';
import { mapError, refusalOf, requireOpsMfa } from './kit.js';
import type { CampaignServices } from '../router.js';
import { CAMPAIGNS_DISTRIBUTION_MINE } from '@intafaced/contracts/campaigns-distribution-procedures';

export function distributionRoutes({ distributions }: CampaignServices) {
  return {
    customer: {
      distribution: router({
        mine: mountRecord(
          CAMPAIGNS_DISTRIBUTION_MINE,
          async ({ ctx, input }) => {
            try {
              if (!distributions) throw new CampaignsError('campaigns.store_unwired', 'Distributions are not wired');
              return await distributions.mine({
                kind: input.kind,
                accountId: ctx.principal!.userId,
                forwarded: forwardedPrincipalHeaders(ctx),
              });
            } catch (err) {
              mapError(err);
            }
          },
          refusalOf,
        ),
      }),
    },
    opsCampaigns: {
      distribution: router({
        plan: mountRecord(
          CAMPAIGNS_OPS_CAMPAIGNS_DISTRIBUTION_PLAN,
          async ({ ctx, input }) => {
            requireOpsMfa(ctx);
            if (!distributions) throw new CampaignsError('campaigns.store_unwired', 'Distributions are not wired');
            return distributions.plan(input.campaignId);
          },
          refusalOf,
        ),
        run: mountRecord(
          CAMPAIGNS_OPS_CAMPAIGNS_DISTRIBUTION_RUN,
          async ({ ctx, input }) => {
            requireOpsMfa(ctx);
            if (!distributions) throw new CampaignsError('campaigns.store_unwired', 'Distributions are not wired');
            return distributions.run(input.campaignId, { actor: ctx.principal.userId, reason: input.reason });
          },
          refusalOf,
        ),
      }),
    },
  };
}
