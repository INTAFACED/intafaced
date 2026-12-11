import { defineProcedure } from './procedure.js';
import {
  payDepositTravelRuleDeclareInputSchema,
  payDepositTravelRuleGetInputSchema,
  payDepositTravelRuleViewSchema,
} from './pay-custody-deposit.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_CUSTODY_DEPOSIT_TRAVEL_RULE_GET = defineProcedure({
  ...base,
  name: 'pay.custodyDeposit.travelRule.get',
  kind: 'query',
  path: 'custodyDeposit.travelRule.get',
  access: { caller: 'scope', scope: 'trade:read', module: 'ledger' },
  refusals: {},
  input: payDepositTravelRuleGetInputSchema,
  output: payDepositTravelRuleViewSchema,
  samples: [
    { verdict: 'accept', input: { depositId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_CUSTODY_DEPOSIT_TRAVEL_RULE_DECLARE = defineProcedure({
  ...base,
  name: 'pay.custodyDeposit.travelRule.declare',
  kind: 'mutation',
  path: 'custodyDeposit.travelRule.declare',
  access: { caller: 'scope', scope: 'trade:write', module: 'ledger' },
  refusals: {},
  input: payDepositTravelRuleDeclareInputSchema,
  output: payDepositTravelRuleViewSchema,
  samples: [
    { verdict: 'accept', input: { depositId: '11111111-1111-4111-8111-111111111111', walletType: 'exchange', fields: {} } },
    { verdict: 'refuse', input: 42 },
  ],
});
