import { defineProcedure, NO_INPUT } from './procedure.js';
import { approvalPolicyRowsReadSchema, approvalPolicySetInputSchema, approvalPolicySetResultSchema } from './action-approval-policy.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_APPROVAL_POLICY_ROWS = defineProcedure({
  ...base,
  name: 'identity.approvalPolicy.rows',
  kind: 'query',
  path: 'approvalPolicy.rows',
  access: { caller: 'founder' },
  refusals: {},
  input: NO_INPUT,
  output: approvalPolicyRowsReadSchema,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_APPROVAL_POLICY_SET = defineProcedure({
  ...base,
  name: 'identity.approvalPolicy.set',
  kind: 'mutation',
  path: 'approvalPolicy.set',
  access: { caller: 'founder' },
  refusals: {},
  input: approvalPolicySetInputSchema,
  output: approvalPolicySetResultSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        actionType: 'identity.staff.invite',
        requiredApprovals: 'USDC',
        approverAudience: 'USDC',
        applier: 'USDC',
        maxAgeSeconds: 'USDC',
        expectedVersion: '1',
        approvalId: 'USDC',
        operationId: 'USDC',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});
