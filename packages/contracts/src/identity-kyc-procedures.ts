import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { kycHistoryForOutputSchema, kycHistoryOutputSchema, kycReasonCodeSchema } from './identity-kyc-cases.js';
import {
  kycSelfieDecideInputSchema,
  kycSelfieForComplianceSchema,
  kycSelfieHandoffSchema,
  kycSelfieReadSchema,
  kycSelfieSchema,
  kycSelfieSubmitInputSchema,
  kycSelfieHandoffCheckInputSchema,
  kycSelfieHandoffCheckSchema,
} from './identity-kyc-selfie.js';
import { kycPoaReadInputSchema, kycPoaReadSchema, kycPoaSubmissionSchema, kycPoaSubmitInputSchema } from './identity-kyc-poa.js';
import { kycCapabilitiesOutputSchema, kycCapabilitySchema, kycGatesOutputSchema } from './identity-kyc-capabilities.js';
import { kycAttemptsSchema } from './identity-kyc-attempts.js';
import { kycLevelsDescribeOutputSchema } from './identity-kyc-levels.js';
import { kycTradingChecksResultSchema, kycTradingChecksRunInputSchema, kycTradingChecksSchema } from './identity-kyc-trading-checks.js';
import { kycPendingRecordOutput, kycRecordOutput, submittableTier } from './identity-call-schemas.js';
import { kycProfileSaveStepInputSchema, kycProfileDraftExactSchema } from './identity-kyc-profile.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;

export const IDENTITY_KYC_HISTORY_FOR = defineProcedure({
  ...base,
  name: 'identity.kyc.historyFor',
  kind: 'query',
  path: 'kyc.historyFor',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: z.object({ userId: z.string().guid(), limit: z.number().int().min(1).max(200) }),
  output: kycHistoryForOutputSchema,
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_SELFIE_LIST_FOR = defineProcedure({
  ...base,
  name: 'identity.kyc.selfie.listFor',
  kind: 'query',
  path: 'kyc.selfie.listFor',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: z.object({ userId: z.string().uuid(), limit: z.number().int().min(1).max(50) }).strict(),
  output: z.object({ selfies: z.array(kycSelfieForComplianceSchema) }),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_SELFIE_DECIDE = defineProcedure({
  ...base,
  name: 'identity.kyc.selfie.decide',
  kind: 'mutation',
  path: 'kyc.selfie.decide',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: kycSelfieDecideInputSchema,
  output: kycSelfieForComplianceSchema,
  samples: [
    { verdict: 'accept', input: { selfieId: '11111111-1111-4111-8111-111111111111', decision: 'accepted' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_APPROVE = defineProcedure({
  ...base,
  name: 'identity.kyc.approve',
  kind: 'mutation',
  path: 'kyc.approve',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: z.object({
    recordId: z.string().guid(),
    expiresAt: z.string().datetime({ offset: true }).nullish(),
    confirmOperatorId: z.string().max(128).nullish(),
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  }),
  output: kycRecordOutput,
  samples: [
    { verdict: 'accept', input: { recordId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_PENDING = defineProcedure({
  ...base,
  name: 'identity.kyc.pending',
  kind: 'query',
  path: 'kyc.pending',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(200) }),
  output: z.array(kycPendingRecordOutput),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_REJECT = defineProcedure({
  ...base,
  name: 'identity.kyc.reject',
  kind: 'mutation',
  path: 'kyc.reject',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: z.object({
    recordId: z.string().guid(),
    reasonCode: kycReasonCodeSchema,
    customerNote: z.string().trim().min(1).max(500).nullish(),
    noteVisible: z.boolean().optional(),
    confirmOperatorId: z.string().max(128).nullish(),
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  }),
  output: kycRecordOutput,
  samples: [
    { verdict: 'accept', input: { recordId: '11111111-1111-4111-8111-111111111111', reasonCode: 'abc' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_PROOF_OF_ADDRESS_LIST_FOR = defineProcedure({
  ...base,
  name: 'identity.kyc.proofOfAddress.listFor',
  kind: 'query',
  path: 'kyc.proofOfAddress.listFor',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: z.object({ userId: z.string().uuid(), limit: z.number().int().min(1).max(50) }).strict(),
  output: z.object({ submissions: z.array(kycPoaSubmissionSchema) }),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_CAPABILITIES_GET_FOR = defineProcedure({
  ...base,
  name: 'identity.kyc.capabilities.getFor',
  kind: 'query',
  path: 'kyc.capabilities.getFor',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: z.object({ userId: z.string().guid() }),
  output: kycCapabilitiesOutputSchema,
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_CAPABILITIES_SET = defineProcedure({
  ...base,
  name: 'identity.kyc.capabilities.set',
  kind: 'mutation',
  path: 'kyc.capabilities.set',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: z.object({
    userId: z.string().guid(),
    capability: kycCapabilitySchema,
    state: z.literal('inactive'),
    reasonCode: kycReasonCodeSchema,
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  }),
  output: kycCapabilitiesOutputSchema,
  samples: [
    {
      verdict: 'accept',
      input: { userId: '11111111-1111-4111-8111-111111111111', capability: 'custody_crypto', state: 'inactive', reasonCode: 'abc' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_SUBMIT = defineProcedure({
  ...base,
  name: 'identity.kyc.submit',
  kind: 'mutation',
  path: 'kyc.submit',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: z.object({
    tier: submittableTier,
    jurisdiction: z.string().length(2).toUpperCase(),
  }),
  output: kycRecordOutput,
  samples: [
    { verdict: 'accept', input: { tier: 'basic', jurisdiction: 'en' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_ATTEMPTS_READ = defineProcedure({
  ...base,
  name: 'identity.kyc.attempts.read',
  kind: 'query',
  path: 'kyc.attempts.read',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: kycAttemptsSchema,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_KYC_CAPABILITIES_GET = defineProcedure({
  ...base,
  name: 'identity.kyc.capabilities.get',
  kind: 'query',
  path: 'kyc.capabilities.get',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: kycCapabilitiesOutputSchema,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_KYC_GATES_READ = defineProcedure({
  ...base,
  name: 'identity.kyc.gates.read',
  kind: 'query',
  path: 'kyc.gates.read',
  access: { caller: 'service', callers: ['svc-pay', 'svc-trade', 'svc-bank'] },
  refusals: { 'auth.not_found': 'NOT_FOUND' },
  input: z.object({ userId: z.string().guid() }),
  output: kycGatesOutputSchema,
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_HISTORY = defineProcedure({
  ...base,
  name: 'identity.kyc.history',
  kind: 'query',
  path: 'kyc.history',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(200) }),
  output: kycHistoryOutputSchema,
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_LEVELS_DESCRIBE = defineProcedure({
  ...base,
  name: 'identity.kyc.levels.describe',
  kind: 'query',
  path: 'kyc.levels.describe',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({}).strict().optional(),
  output: kycLevelsDescribeOutputSchema,
  outputChecks: { kyc_levels_describe_output_holds: { at: ['output', 'output'], says: 'one current rung; levels are in ladder order' } },
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_PROOF_OF_ADDRESS_READ = defineProcedure({
  ...base,
  name: 'identity.kyc.proofOfAddress.read',
  kind: 'query',
  path: 'kyc.proofOfAddress.read',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: kycPoaReadInputSchema,
  output: kycPoaReadSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_PROOF_OF_ADDRESS_SUBMIT = defineProcedure({
  ...base,
  name: 'identity.kyc.proofOfAddress.submit',
  kind: 'mutation',
  path: 'kyc.proofOfAddress.submit',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: kycPoaSubmitInputSchema,
  output: kycPoaSubmissionSchema,
  samples: [
    { verdict: 'accept', input: { type: 'abc', country: 'US', issuedOn: '2026-01-01', contentType: 'USDC', bytesBase64: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_SELFIE_READ = defineProcedure({
  ...base,
  name: 'identity.kyc.selfie.read',
  kind: 'query',
  path: 'kyc.selfie.read',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: kycSelfieReadSchema,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_KYC_SELFIE_SUBMIT = defineProcedure({
  ...base,
  name: 'identity.kyc.selfie.submit',
  kind: 'mutation',
  path: 'kyc.selfie.submit',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: kycSelfieSubmitInputSchema,
  output: kycSelfieSchema,
  samples: [
    { verdict: 'accept', input: { contentType: 'USDC', bytesBase64: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_SELFIE_HANDOFF_START = defineProcedure({
  ...base,
  name: 'identity.kyc.selfie.handoff.start',
  kind: 'mutation',
  path: 'kyc.selfie.handoff.start',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: NO_INPUT,
  output: kycSelfieHandoffSchema,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_KYC_TRADING_CHECKS_READ = defineProcedure({
  ...base,
  name: 'identity.kyc.tradingChecks.read',
  kind: 'query',
  path: 'kyc.tradingChecks.read',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: kycTradingChecksSchema,
  samples: [{ verdict: 'accept' }],
});

export const IDENTITY_KYC_TRADING_CHECKS_RUN = defineProcedure({
  ...base,
  name: 'identity.kyc.tradingChecks.run',
  kind: 'mutation',
  path: 'kyc.tradingChecks.run',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: kycTradingChecksRunInputSchema,
  output: kycTradingChecksResultSchema,
  samples: [
    { verdict: 'accept', input: { legalName: 'USDC', country: 'US', confirmed: true } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const kycDocMetaOutput = z.object({
  id: z.string().guid(),
  userId: z.string().guid(),
  contentType: z.string(),
  byteLength: z.number().int().positive(),
  storedBy: z.string().nullable(),
  createdAt: z.string(),
});

export const kycDocListOutput = kycDocMetaOutput.extend({
  reviewStatus: z.enum(['not_attached', 'pending', 'approved', 'rejected', 'expired']),
  reviewRecordId: z.string().guid().nullable(),
  reviewTier: z.enum(['none', 'basic', 'full', 'institutional']).nullable(),
});

export const IDENTITY_KYC_LIST_DOCUMENTS = defineProcedure({
  ...base,
  name: 'identity.kyc.listDocuments',
  kind: 'query',
  path: 'kyc.listDocuments',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: z.object({ userId: z.string().guid(), limit: z.number().int().min(1).max(200) }),
  output: z.array(kycDocListOutput),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_GET_DOCUMENT = defineProcedure({
  ...base,
  name: 'identity.kyc.getDocument',
  kind: 'mutation',
  path: 'kyc.getDocument',
  access: { caller: 'scope', scope: 'admin:compliance' },
  refusals: {},
  input: z.object({
    documentId: z.string().guid(),
    confirmOperatorId: z.string().max(128).nullish(),
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  }),
  output: kycDocMetaOutput.extend({ bytesBase64: z.string() }),
  samples: [
    { verdict: 'accept', input: { documentId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_STATUS = defineProcedure({
  ...base,
  name: 'identity.kyc.status',
  kind: 'query',
  path: 'kyc.status',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(200) }),
  output: z.object({
    tier: z.enum(['none', 'basic', 'full', 'institutional']),
    tradingOnly: z.boolean(),
    records: z.array(kycRecordOutput),
  }),
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_PROFILE_SAVE_STEP = defineProcedure({
  ...base,
  name: 'identity.kyc.profile.saveStep',
  kind: 'mutation',
  path: 'kyc.profile.saveStep',
  access: { caller: 'scope', scope: 'identity:write' },
  refusals: {},
  input: kycProfileSaveStepInputSchema,
  output: kycProfileDraftExactSchema,
  outputChecks: { kyc_profile_draft_exact_holds: { at: 'output', says: 'not a valid date of birth' } },
  samples: [
    { verdict: 'accept', input: { step: 'residence', version: 1, fields: {} } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_KYC_SELFIE_HANDOFF_CHECK = defineProcedure({
  ...base,
  name: 'identity.kyc.selfie.handoff.check',
  kind: 'query',
  path: 'kyc.selfie.handoff.check',
  access: { caller: 'scope', scope: 'identity:read' },
  refusals: {},
  input: kycSelfieHandoffCheckInputSchema,
  output: kycSelfieHandoffCheckSchema,
  samples: [
    { verdict: 'accept', input: { token: 'placeholderxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' } },
    { verdict: 'refuse', input: 42 },
  ],
});
