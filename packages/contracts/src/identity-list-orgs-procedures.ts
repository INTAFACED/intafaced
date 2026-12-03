import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

// Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends.
/** svc-identity `.*`, one record per call: svc-identity mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const orgRoleSchema = z.enum(['admin', 'trader', 'auditor', 'risk-manager']);

/** I-account-lifecycle-05: the caller's organisations. */
export const IDENTITY_LIST_ORGS = defineProcedure({
  ...base,
  name: 'identity.listOrgs',
  kind: 'query',
  path: 'listOrgs',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ orgs: z.array(z.object({ id: z.string().guid(), name: z.string(), role: orgRoleSchema, createdAt: z.string() })) }),
  samples: [{ verdict: 'accept' }],
});

const SAMPLE_UUID = '22222222-2222-4222-8222-222222222222';

/** Pending organisation seat invitations offered to the caller; a seat takes effect only once accepted. */
export const IDENTITY_LIST_ORG_INVITES = defineProcedure({
  ...base,
  name: 'identity.listOrgInvites',
  kind: 'query',
  path: 'listOrgInvites',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: { 'org.actor_id_required': 'BAD_REQUEST' },
  input: NO_INPUT,
  output: z.object({
    invites: z.array(
      z.object({
        orgId: z.string().guid(),
        orgName: z.string(),
        role: orgRoleSchema,
        invitedBy: z.string().guid(),
        createdAt: z.string(),
      }),
    ),
  }),
  samples: [{ verdict: 'accept' }],
});

/** Accept a pending organisation seat invitation offered to the caller. */
export const IDENTITY_ACCEPT_ORG_INVITE = defineProcedure({
  ...base,
  name: 'identity.acceptOrgInvite',
  kind: 'mutation',
  path: 'acceptOrgInvite',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {
    'org.invite_not_found': 'NOT_FOUND',
    'org.already_member': 'CONFLICT',
    'org.not_admin': 'FORBIDDEN',
    'org.second_approver_required': 'FORBIDDEN',
    'org.self_approval': 'FORBIDDEN',
    'org.second_approver_not_admin': 'FORBIDDEN',
    'org.id_required': 'BAD_REQUEST',
    'org.actor_id_required': 'BAD_REQUEST',
    'org.role_required': 'BAD_REQUEST',
    'org.role_invalid': 'BAD_REQUEST',
  },
  input: z.object({ orgId: z.string().guid() }),
  output: z.object({ orgId: z.string().guid(), userId: z.string().guid(), role: orgRoleSchema }),
  samples: [
    { verdict: 'accept', input: { orgId: SAMPLE_UUID } },
    { verdict: 'refuse', input: { orgId: 'not-a-uuid' } },
  ],
});

/** Decline the caller's own pending organisation seat invitation, or (for an org admin) cancel another user's pending invitation. */
export const IDENTITY_DECLINE_ORG_INVITE = defineProcedure({
  ...base,
  name: 'identity.declineOrgInvite',
  kind: 'mutation',
  path: 'declineOrgInvite',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {
    'org.invite_not_found': 'NOT_FOUND',
    'org.not_found': 'NOT_FOUND',
    'org.membership_denied': 'FORBIDDEN',
    'org.not_admin': 'FORBIDDEN',
    'org.id_required': 'BAD_REQUEST',
    'org.actor_id_required': 'BAD_REQUEST',
    'org.member_id_required': 'BAD_REQUEST',
  },
  input: z.object({ orgId: z.string().guid(), memberId: z.string().guid().optional() }),
  output: z.object({ orgId: z.string().guid(), userId: z.string().guid(), declined: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { orgId: SAMPLE_UUID } },
    { verdict: 'accept', input: { orgId: SAMPLE_UUID, memberId: SAMPLE_UUID } },
    { verdict: 'refuse', input: { orgId: 'not-a-uuid' } },
  ],
});
