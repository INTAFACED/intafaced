import { router } from '@intafaced/contracts/trpc';
import { CampaignsError } from '../codes.js';
import { mapError, refusalOf } from './kit.js';
import type { CampaignServices } from '../router.js';
import { CAMPAIGNS_REFERRAL_INVITEES } from '@intafaced/contracts/campaigns-referral-procedures';
import { CAMPAIGNS_REFERRAL_EARNINGS } from '@intafaced/contracts/campaigns-referral-earnings-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';

export function referralRoutes({ referrals }: CampaignServices) {
  return {
    customer: {
      referral: router({
        invitees: mountRecord(
          CAMPAIGNS_REFERRAL_INVITEES,
          async ({ ctx }) => {
            try {
              if (!referrals) throw new CampaignsError('campaigns.store_unwired', 'Referral progress is not wired');
              return await referrals.myInvitees({ referrerId: ctx.principal!.userId });
            } catch (err) {
              mapError(err);
            }
          },
          refusalOf,
        ),
        earnings: mountRecord(
          CAMPAIGNS_REFERRAL_EARNINGS,
          async ({ ctx }) => {
            try {
              if (!referrals) throw new CampaignsError('campaigns.store_unwired', 'Referral rewards are not wired');
              return await referrals.earnings({ accountId: ctx.principal!.userId });
            } catch (err) {
              mapError(err);
            }
          },
          refusalOf,
        ),
      }),
    },
  };
}
