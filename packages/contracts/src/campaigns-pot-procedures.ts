import { defineProcedure, type Refusals } from './procedure.js';
import { CAMPAIGNS_REFUSAL_STATUS, type CampaignsCode } from './campaigns-procedures.js';
import {
  payoutRecordListSchema,
  potFundingApproveInputSchema,
  potFundingRequestInputSchema,
  potFundingSchema,
} from './campaigns-rewards.js';
import { z } from 'zod';

// The reward pot and the reward records an operator reads (CM-payouts-ledger-02): a founder asks to move INTAFACED's own
// fees into the campaigns reward pot, a second founder approves it, and svc-campaigns posts `sweepFeesToRewards` once by
// the funding's reference. Each refusal below is one the service throws for that call.

const refuse = (...codes: readonly CampaignsCode[]): Refusals =>
  Object.freeze(Object.fromEntries(codes.map((code) => [code, CAMPAIGNS_REFUSAL_STATUS[code]])));

const base = { service: 'svc-campaigns', module: 'campaigns', transport: 'trpc', refusals: {} } as const;
const OPS = { caller: 'scope', scope: 'campaigns:ops', module: 'campaigns', plane: 'fiat', check: 'requireOpsMfa' } as const;

export const CAMPAIGNS_OPS_POT_LIST = defineProcedure({
  ...base,
  name: 'campaigns.ops.pot.list',
  kind: 'query',
  path: 'ops.pot.list',
  access: OPS,
  output: z.array(potFundingSchema),
});

export const CAMPAIGNS_OPS_POT_REQUEST = defineProcedure({
  ...base,
  name: 'campaigns.ops.pot.request',
  kind: 'mutation',
  path: 'ops.pot.request',
  access: OPS,
  refusals: refuse('campaigns.budget_unset', 'campaigns.funding_reference_taken', 'campaigns.number_on_wire'),
  input: potFundingRequestInputSchema,
  output: potFundingSchema,
  samples: [
    { verdict: 'accept', input: { reference: 'pot-2026-12', sourceModule: 'builder', asset: 'USDC', amount: '25.50' } },
    { verdict: 'refuse', input: { reference: 'pot-2026-12', sourceModule: 'treasury', asset: 'USDC', amount: '25.50' } },
    { verdict: 'refuse', input: { reference: '-x', sourceModule: 'builder', asset: 'USDC', amount: '25.50' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const CAMPAIGNS_OPS_POT_APPROVE = defineProcedure({
  ...base,
  name: 'campaigns.ops.pot.approve',
  kind: 'mutation',
  path: 'ops.pot.approve',
  access: OPS,
  refusals: refuse('campaigns.funding_unknown', 'campaigns.reward_saga_unwired', 'campaigns.second_person_required'),
  input: potFundingApproveInputSchema,
  output: potFundingSchema,
  samples: [
    { verdict: 'accept', input: { reference: 'pot-2026-12' } },
    { verdict: 'refuse', input: { reference: 'pot-2026-12', amount: '1' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const CAMPAIGNS_OPS_PAYOUTS_LIST = defineProcedure({
  ...base,
  name: 'campaigns.ops.payouts.list',
  kind: 'query',
  path: 'ops.payouts.list',
  access: OPS,
  input: z.object({ campaignId: z.string().min(1).max(128).optional() }).strict(),
  output: payoutRecordListSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'accept', input: { campaignId: 'placeholder' } },
    { verdict: 'refuse', input: { campaignId: '' } },
    { verdict: 'refuse', input: 7 },
  ],
});
