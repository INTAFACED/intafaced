import { defineProcedure } from './procedure.js';
import { referralEarningsInputSchema, referralEarningsSchema } from './campaigns-referral-earnings.js';
import { CAMPAIGNS_REFUSAL_STATUS } from './campaigns-procedures.js';

const base = { service: 'svc-campaigns', module: 'campaigns', transport: 'trpc' } as const;

// J-campaigns-06 #3 to #8: each referral reward I earned, on either side, with its payout state, my standing in each
// programme (qualified count, tier, next tier) and how much of the programme's per-customer limit this cycle has used.
export const CAMPAIGNS_REFERRAL_EARNINGS = defineProcedure({
  ...base,
  name: 'campaigns.referral.earnings',
  kind: 'query',
  path: 'referral.earnings',
  access: { caller: 'scope', scope: 'campaigns:read', module: 'campaigns', plane: 'fiat' },
  input: referralEarningsInputSchema,
  output: referralEarningsSchema,
  refusals: { 'campaigns.store_unwired': CAMPAIGNS_REFUSAL_STATUS['campaigns.store_unwired'] },
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', input: { referrerId: 'someone-else' } },
  ],
});
