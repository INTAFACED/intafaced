import { z } from 'zod';
import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { drawRunInputSchema } from '@intafaced/contracts/campaigns-catalogue';
import { CAMPAIGNS_DRAW_BOARD } from '@intafaced/contracts/campaigns-procedures';
import { CampaignsError } from '../codes.js';
import { mapError, opsProcedure, refusalOf } from './kit.js';
import type { CampaignServices } from '../router.js';

export function drawRoutes({ draws }: CampaignServices) {
  return {
    customer: {
      draw: router({
        board: mountRecord(
          CAMPAIGNS_DRAW_BOARD,
          async ({ ctx, input }) => {
            if (!draws) throw new CampaignsError('campaigns.store_unwired', 'Draws are not wired');
            return draws.board({ campaignId: input.campaignId, accountId: ctx.principal.userId });
          },
          refusalOf,
        ),
      }),
    },
    opsCampaigns: {
      draw: router({
        run: opsProcedure
          .input(drawRunInputSchema)
          .output(z.never())
          .mutation(async ({ ctx, input }) => {
            try {
              if (!draws) throw new CampaignsError('campaigns.store_unwired', 'Draws are not wired');
              return await draws.refuseRun({ ...input, actor: ctx.principal!.userId, action: 'run' });
            } catch (err) {
              mapError(err);
            }
          }),
        settle: opsProcedure
          .input(drawRunInputSchema)
          .output(z.never())
          .mutation(async ({ ctx, input }) => {
            try {
              if (!draws) throw new CampaignsError('campaigns.store_unwired', 'Draws are not wired');
              return await draws.refuseRun({ ...input, actor: ctx.principal!.userId, action: 'settle' });
            } catch (err) {
              mapError(err);
            }
          }),
      }),
    },
  };
}
