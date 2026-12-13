import { defineProcedure } from './procedure.js';
import { campaignCatalogueSchema, campaignGetInputSchema, campaignViewSchema } from './campaigns-catalogue.js';

const base = { service: 'svc-campaigns', module: 'campaigns', transport: 'trpc', refusals: {} } as const;

export const CAMPAIGNS_CATALOGUE_LIST = defineProcedure({
  ...base,
  name: 'campaigns.catalogue.list',
  kind: 'query',
  path: 'catalogue.list',
  access: { caller: 'scope', scope: 'campaigns:read', module: 'campaigns', plane: 'fiat' },
  output: campaignCatalogueSchema,
  outputChecks: { tier_id_holds: { at: 'output.campaigns[].trialPass.tierId', says: 'a pass grants a tier above regular' } },
});

export const CAMPAIGNS_CATALOGUE_GET = defineProcedure({
  ...base,
  name: 'campaigns.catalogue.get',
  kind: 'query',
  path: 'catalogue.get',
  access: { caller: 'scope', scope: 'campaigns:read', module: 'campaigns', plane: 'fiat' },
  input: campaignGetInputSchema,
  output: campaignViewSchema,
  outputChecks: { tier_id_holds: { at: 'output.trialPass.tierId', says: 'a pass grants a tier above regular' } },
  samples: [
    { verdict: 'accept', input: { id: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
