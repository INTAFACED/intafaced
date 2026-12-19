import { defineProcedure } from './procedure.js';
import {
  actionApprovalApproveInputSchema,
  actionApprovalIdInputSchema,
  actionApprovalProposeInputSchema,
  actionApprovalSchema,
} from './action-approval.js';
import { actionApprovalPoliciesReadSchema } from './action-approval-policy.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc', refusals: {} } as const;

export const IDENTITY_ACTION_APPROVAL_REJECT = defineProcedure({
  ...base,
  name: 'identity.actionApproval.reject',
  kind: 'mutation',
  path: 'actionApproval.reject',
  access: { caller: 'signedIn' },
  input: actionApprovalIdInputSchema,
  output: actionApprovalSchema,
  samples: [
    { verdict: 'accept', input: { approvalId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACTION_APPROVAL_PROPOSE = defineProcedure({
  ...base,
  name: 'identity.actionApproval.propose',
  kind: 'mutation',
  path: 'actionApproval.propose',
  access: { caller: 'signedIn' },
  input: actionApprovalProposeInputSchema,
  output: actionApprovalSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        actionType: 'USDC',
        targetService: 'USDC',
        targetId: 'USDC',
        expectedVersion: 'USDC',
        payloadHash: 'USDC',
        policyVersion: 'USDC',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACTION_APPROVAL_APPROVE = defineProcedure({
  ...base,
  name: 'identity.actionApproval.approve',
  kind: 'mutation',
  path: 'actionApproval.approve',
  access: { caller: 'signedIn' },
  input: actionApprovalApproveInputSchema,
  output: actionApprovalSchema,
  samples: [
    { verdict: 'accept', input: { approvalId: 'USDC', expectedPayloadHash: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACTION_APPROVAL_POLICIES = defineProcedure({
  ...base,
  name: 'identity.actionApproval.policies',
  kind: 'query',
  path: 'actionApproval.policies',
  access: { caller: 'signedIn' },
  output: actionApprovalPoliciesReadSchema,
});

export const IDENTITY_ACTION_APPROVAL_REVOKE = defineProcedure({
  ...base,
  name: 'identity.actionApproval.revoke',
  kind: 'mutation',
  path: 'actionApproval.revoke',
  access: { caller: 'signedIn' },
  input: actionApprovalIdInputSchema,
  output: actionApprovalSchema,
  samples: [
    { verdict: 'accept', input: { approvalId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
