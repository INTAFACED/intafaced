import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { CAMPAIGNS_COMPETITION_BOARD } from '@intafaced/contracts/campaigns-procedures';
import { CampaignsError } from '../codes.js';
import { refusalOf } from './kit.js';
import type { CampaignServices } from '../router.js';

export function competitionRoutes({ competitions }: CampaignServices) {
  return {
    customer: {
      competition: router({
        board: mountRecord(
          CAMPAIGNS_COMPETITION_BOARD,
          async ({ ctx, input }) => {
            if (!competitions) throw new CampaignsError('campaigns.store_unwired', 'Competitions are not wired');
            return competitions.board({
              campaignId: input.campaignId,
              accountId: ctx.principal.userId,
              forwarded: forwardedPrincipalHeaders(ctx),
            });
          },
          refusalOf,
        ),
      }),
    },
  };
}
