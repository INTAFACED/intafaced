import { tradeTier } from '@intafaced/auth';
import { checkAccess } from '@intafaced/config';
import { JurisdictionError, TRPCError, type ServiceCheck } from '@intafaced/contracts/trpc';

const venueTradeClear: ServiceCheck = (ctx) => {
  const decision = checkAccess({ module: 'trade', plane: 'fiat', region: ctx.region, kycTier: tradeTier(ctx.principal) });
  if (!decision.allowed) throw new TRPCError({ code: 'FORBIDDEN', message: decision.reason, cause: new JurisdictionError(decision) });
};

export const venueChecks = { venueTradeClear } as const;
