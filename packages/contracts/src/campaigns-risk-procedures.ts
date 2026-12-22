import { defineProcedure, type Refusals } from './procedure.js';
import { CAMPAIGNS_REFUSAL_STATUS, type CampaignsCode } from './campaigns-procedures.js';
import { myRiskCaseSchema, riskAppealInputSchema, riskSignalInputSchema, riskSignalResultSchema } from './campaigns-risk.js';

const refuse = (...codes: readonly CampaignsCode[]): Refusals =>
  Object.freeze(Object.fromEntries(codes.map((code) => [code, CAMPAIGNS_REFUSAL_STATUS[code]])));

const base = { service: 'svc-campaigns', module: 'campaigns', transport: 'trpc' } as const;
const guard = { module: 'campaigns', plane: 'fiat' } as const;

const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const OTHER_ACCOUNT = '33333333-3333-4333-8333-333333333333';

export const CAMPAIGNS_OPS_RISK_SIGNAL = defineProcedure({
  ...base,
  name: 'campaigns.ops.risk.signal',
  kind: 'mutation',
  path: 'ops.risk.signal',
  access: { caller: 'scope', scope: 'campaigns:ops', ...guard },
  refusals: refuse('campaigns.store_unwired'),
  input: riskSignalInputSchema,
  output: riskSignalResultSchema,
  samples: [
    { verdict: 'accept', input: { kind: 'device', subject: 'device:abc123', accountIds: [ACCOUNT, OTHER_ACCOUNT] } },
    { verdict: 'accept', input: { kind: 'duplicate_account', subject: 'phone:hash-1', accountIds: [ACCOUNT], note: 'Same phone' } },
    { verdict: 'refuse', input: {} },
    { verdict: 'refuse', input: { kind: 'device', subject: 'device:abc123', accountIds: [] } },
    { verdict: 'refuse', input: { kind: 'login_country', subject: 'device:abc123', accountIds: [ACCOUNT] } },
    { verdict: 'refuse', input: { kind: 'device', subject: 'a b', accountIds: [ACCOUNT] } },
    { verdict: 'refuse', input: { kind: 'device', subject: 'device:abc123', accountIds: ['not-a-uuid'] } },
  ],
});

export const CAMPAIGNS_RISK_MINE = defineProcedure({
  ...base,
  name: 'campaigns.risk.mine',
  kind: 'query',
  path: 'risk.mine',
  access: { caller: 'scope', scope: 'campaigns:read', ...guard },
  refusals: refuse('campaigns.store_unwired'),
  output: myRiskCaseSchema,
});

export const CAMPAIGNS_RISK_APPEAL = defineProcedure({
  ...base,
  name: 'campaigns.risk.appeal',
  kind: 'mutation',
  path: 'risk.appeal',
  access: { caller: 'scope', scope: 'campaigns:write', ...guard },
  refusals: refuse('campaigns.appeal_not_open', 'campaigns.appeal_window_closed', 'campaigns.store_unwired'),
  input: riskAppealInputSchema,
  output: myRiskCaseSchema,
  samples: [
    { verdict: 'accept', input: { text: 'I hold one account and one phone.' } },
    { verdict: 'refuse', input: {} },
    { verdict: 'refuse', input: { text: 'too short' } },
    { verdict: 'refuse', input: { text: 'x'.repeat(2001) } },
  ],
});
