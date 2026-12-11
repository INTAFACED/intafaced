/**
 * The trade jurisdiction for a record that reads the person's own venue account from our record (their order labels, the
 * exits held for their entries): the same gate the venue's REST door runs (private-rest.ts `attachUserVenueRoutes`),
 * where the trading checks' clear (`trd`) counts as `basic` (`tradeTier`). The venue holds the person's own funds, not
 * ours, and the browser reads these beside the orders that door placed: a person the door lets trade can list them.
 */
import { tradeTier } from '@intafaced/auth';
import { checkAccess } from '@intafaced/config';
import { JurisdictionError, TRPCError, type ServiceCheck } from '@intafaced/contracts/trpc';

const venueTradeClear: ServiceCheck = (ctx) => {
  const decision = checkAccess({ module: 'trade', plane: 'fiat', region: ctx.region, kycTier: tradeTier(ctx.principal) });
  if (!decision.allowed) throw new TRPCError({ code: 'FORBIDDEN', message: decision.reason, cause: new JurisdictionError(decision) });
};

/** The checks the venue records name (`access.check`), as their mounts hand them over. */
export const venueChecks = { venueTradeClear } as const;
