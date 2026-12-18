import { UNRESOLVED_REGION, isRegionResolved } from '@intafaced/config';
import { router } from '@intafaced/contracts/trpc';
import type { KycTier } from '@intafaced/config';
import { describeLevels, type KycLadderSettings } from './levels.js';
import { IDENTITY_KYC_LEVELS_DESCRIBE } from '@intafaced/contracts/identity-kyc-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from '../record-refusal.js';

export function createKycLevelsRouter(deps: { kycTier: (userId: string) => Promise<KycTier>; settings: KycLadderSettings }) {
  return router({
    describe: mountRecord(
      IDENTITY_KYC_LEVELS_DESCRIBE,
      async ({ ctx }) => {
        const region = ctx.region?.trim() || UNRESOLVED_REGION;
        return describeLevels({
          held: await deps.kycTier(ctx.principal.userId),
          region,
          regionResolved: isRegionResolved(region),
          settings: deps.settings,
        });
      },
      codedRefusal,
    ),
  });
}
