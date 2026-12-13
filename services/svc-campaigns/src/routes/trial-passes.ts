import { router } from '@intafaced/contracts/trpc';
import { trialPassGrantInputSchema, trialPassGrantSchema } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignsError } from '../codes.js';
import { mapError, opsProcedure } from './kit.js';
import type { CampaignServices } from '../router.js';

export function trialPassRoutes({ trialPasses }: CampaignServices) {
  return {
    opsCampaigns: {
      trialPass: router({
        grant: opsProcedure
          .input(trialPassGrantInputSchema)
          .output(trialPassGrantSchema)
          .mutation(async ({ ctx, input }) => {
            try {
              if (!trialPasses) throw new CampaignsError('campaigns.store_unwired', 'Trial passes are not wired');
              return await trialPasses.grant(input.campaignId, input.accountId, { actor: ctx.principal!.userId, reason: input.reason });
            } catch (err) {
              mapError(err);
            }
          }),
      }),
    },
  };
}
