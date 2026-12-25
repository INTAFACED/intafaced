import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import {
  crmRetentionStatusSchema,
  crmRetentionReviewStatusInputSchema,
  crmRetentionReviewSchema,
  crmErasurePreviewInputSchema,
  crmErasurePreviewSchema,
  crmErasureStatusInputSchema,
  crmErasureStatusSchema,
  crmRetentionReviewInputSchema,
  crmErasureBeginInputSchema,
  crmErasureAdvanceInputSchema,
} from './crm-privacy.js';
import { crmListInputSchema, crmOpportunityPageSchema } from './outreach-crm.js';

const base = { service: 'svc-ops', module: 'ops', transport: 'trpc' } as const;

export const OPS_OUTREACH_PRIVACY_RETENTION_STATUS = defineProcedure({
  ...base,
  name: 'ops.outreach.privacyRetentionStatus',
  kind: 'query',
  path: 'outreach.privacyRetentionStatus',
  access: { caller: 'scope', scope: 'ops:read', check: 'authority' },
  refusals: {},
  input: NO_INPUT,
  output: crmRetentionStatusSchema,
  samples: [{ verdict: 'accept' }],
});

export const OPS_OUTREACH_OWNERS = defineProcedure({
  ...base,
  name: 'ops.outreach.owners',
  kind: 'query',
  path: 'outreach.owners',
  access: { caller: 'scope', scope: 'ops:read', check: 'authority' },
  refusals: {},
  input: NO_INPUT,
  output: z
    .object({
      ownerUserIds: z.array(z.string().guid()).length(2),
      initialOwnerUserId: z.string().guid(),
      owners: z.tuple([
        z.object({ userId: z.string().guid(), displayName: z.literal('Nitro') }).strict(),
        z.object({ userId: z.string().guid(), displayName: z.literal('Phantom') }).strict(),
      ]),
    })
    .strict(),
  samples: [{ verdict: 'accept' }],
});

export const OPS_OUTREACH_PRIVACY_RETENTION_REVIEW_STATUS = defineProcedure({
  ...base,
  name: 'ops.outreach.privacyRetentionReviewStatus',
  kind: 'query',
  path: 'outreach.privacyRetentionReviewStatus',
  access: { caller: 'scope', scope: 'ops:read', check: 'authority' },
  refusals: {},
  input: crmRetentionReviewStatusInputSchema,
  output: crmRetentionReviewSchema.nullable(),
  outputChecks: {
    crm_retention_review_holds: {
      at: 'output',
      says: 'Inactive reviews do not exempt a contact; Active review must expire within 30 days',
    },
  },
  samples: [
    { verdict: 'accept', input: { canonicalContactId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const OPS_OUTREACH_PRIVACY_PREVIEW = defineProcedure({
  ...base,
  name: 'ops.outreach.privacyPreview',
  kind: 'query',
  path: 'outreach.privacyPreview',
  access: { caller: 'scope', scope: 'ops:read', check: 'authority' },
  refusals: {},
  input: crmErasurePreviewInputSchema,
  output: crmErasurePreviewSchema,
  samples: [
    { verdict: 'accept', input: { canonicalContactId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const OPS_OUTREACH_PRIVACY_STATUS = defineProcedure({
  ...base,
  name: 'ops.outreach.privacyStatus',
  kind: 'query',
  path: 'outreach.privacyStatus',
  access: { caller: 'scope', scope: 'ops:read', check: 'authority' },
  refusals: {},
  input: crmErasureStatusInputSchema,
  output: crmErasureStatusSchema,
  outputChecks: {
    crm_erasure_status_holds: {
      at: 'output',
      says: 'Erasure attribution must match its actual actor; Completion requires all original notification erasure receipts; Pending erasure cannot claim completion',
    },
  },
  samples: [
    { verdict: 'accept', input: { intentId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const OPS_OUTREACH_PRIVACY_RETENTION_REVIEW = defineProcedure({
  ...base,
  name: 'ops.outreach.privacyRetentionReview',
  kind: 'mutation',
  path: 'outreach.privacyRetentionReview',
  access: { caller: 'scope', scope: 'ops:write', check: 'authority' },
  refusals: {},
  input: crmRetentionReviewInputSchema,
  output: crmRetentionReviewSchema,
  outputChecks: {
    crm_retention_review_holds: {
      at: 'output',
      says: 'Inactive reviews do not exempt a contact; Active review must expire within 30 days',
    },
  },
  samples: [
    {
      verdict: 'accept',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        canonicalContactId: '11111111-1111-4111-8111-111111111111',
        expectedCanonicalRevision: 1,
        expectedReviewRevision: 0,
        state: 'active',
        evidenceRef: 'USDC',
        reason: 'USDC',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const OPS_OUTREACH_PRIVACY_BEGIN = defineProcedure({
  ...base,
  name: 'ops.outreach.privacyBegin',
  kind: 'mutation',
  path: 'outreach.privacyBegin',
  access: { caller: 'scope', scope: 'ops:write', check: 'authority' },
  refusals: {},
  input: crmErasureBeginInputSchema,
  output: crmErasureStatusSchema,
  outputChecks: {
    crm_erasure_status_holds: {
      at: 'output',
      says: 'Erasure attribution must match its actual actor; Completion requires all original notification erasure receipts; Pending erasure cannot claim completion',
    },
  },
  samples: [
    {
      verdict: 'accept',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        canonicalContactId: '11111111-1111-4111-8111-111111111111',
        expectedCanonicalRevision: 1,
        snapshot: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        confirmedEntireCluster: true,
        reason: 'confirmed_privacy_request',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const OPS_OUTREACH_PRIVACY_ADVANCE = defineProcedure({
  ...base,
  name: 'ops.outreach.privacyAdvance',
  kind: 'mutation',
  path: 'outreach.privacyAdvance',
  access: { caller: 'scope', scope: 'ops:write', check: 'authority' },
  refusals: {},
  input: crmErasureAdvanceInputSchema,
  output: crmErasureStatusSchema,
  outputChecks: {
    crm_erasure_status_holds: {
      at: 'output',
      says: 'Erasure attribution must match its actual actor; Completion requires all original notification erasure receipts; Pending erasure cannot claim completion',
    },
  },
  samples: [
    {
      verdict: 'accept',
      input: { requestId: '11111111-1111-4111-8111-111111111111', intentId: '11111111-1111-4111-8111-111111111111', expectedRevision: 1 },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const OPS_OUTREACH_LIST_OPPORTUNITIES = defineProcedure({
  ...base,
  name: 'ops.outreach.listOpportunities',
  kind: 'query',
  path: 'outreach.listOpportunities',
  access: { caller: 'scope', scope: 'ops:read', check: 'authority' },
  refusals: {},
  input: crmListInputSchema,
  output: crmOpportunityPageSchema,
  outputChecks: {
    crm_opportunity_page_holds: {
      at: 'output',
      says: 'List contacts must match the visible opportunities; List submissions must match the visible opportunities; Alias matches must belong to the visible opportunities',
    },
    crm_opportunity_holds: {
      at: 'output.items[]',
      says: 'Closed stage requires disposition and evidence; Open stage cannot carry closing facts; Open opportunities require a next action; closed opportunities do not',
    },
    unique_holds: { at: 'output.contacts[].interests', says: 'Duplicate selections are not allowed' },
  },
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});
