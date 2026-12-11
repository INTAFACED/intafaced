import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

export const OWN_AGENT_DATA_CLASSES = ['own_data', 'market_data', 'draft_write', 'live_write'] as const;
export type OwnAgentDataClass = (typeof OWN_AGENT_DATA_CLASSES)[number];

export const OWN_AGENT_RULE_CHOICES = ['hand_off', 'ask_before', 'act_on_request', 'act_without_asking'] as const;
export type OwnAgentRuleChoice = (typeof OWN_AGENT_RULE_CHOICES)[number];

export const OWN_AGENT_STATES = ['draft', 'published'] as const;

export const ownAgentFindingSchema = z.object({ code: z.string(), blocksPublishing: z.boolean() });

export const ownAgentSchema = z.object({
  id: z.string().uuid(),
  template: z.string(),
  name: z.string(),
  instructions: z.string(),
  tools: z.array(z.string()),
  perSessionCap: z.string().nullable(),
  version: z.number().int().positive(),
  state: z.enum(OWN_AGENT_STATES),
  findings: z.array(ownAgentFindingSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OwnAgent = z.infer<typeof ownAgentSchema>;

export const ownAgentToolShapeSchema = z.object({
  input: z.record(z.string(), z.string()),
  output: z.record(z.string(), z.string()),
});
export type OwnAgentToolShape = z.infer<typeof ownAgentToolShapeSchema>;

export const ownAgentToolSchema = z.object({
  name: z.string(),
  module: z.string(),
  movesMoney: z.boolean(),
  dataClass: z.enum(OWN_AGENT_DATA_CLASSES).nullable().default(null),
  shape: ownAgentToolShapeSchema.nullable().default(null),
  refusals: z.array(z.string()).default([]),
});

export const ownAgentCatalogueSchema = z.object({
  templates: z.array(z.object({ id: z.string(), tools: z.array(z.string()) })),
  tools: z.array(ownAgentToolSchema),
});
export type OwnAgentCatalogue = z.infer<typeof ownAgentCatalogueSchema>;

export const ownAgentLimitsSchema = z.object({
  limits: z.object({ perCall: z.string(), perSession: z.string(), perPeriod: z.string(), period: z.literal('month') }).nullable(),
  agentCap: z.string().nullable(),
  effectivePerSession: z.string().nullable(),
  overageGrace: z.string().nullable(),
  assetId: assetIdSchema,
});
export type OwnAgentLimits = z.infer<typeof ownAgentLimitsSchema>;

export const ownAgentSessionSchema = z.object({ sessionId: z.string().uuid(), agentId: z.string(), version: z.number().int().positive() });
export type OwnAgentSession = z.infer<typeof ownAgentSessionSchema>;

export const ownAgentRunResultSchema = z.object({
  text: z.string(),
  cost: z.string(),
  assetId: assetIdSchema,
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
});
export type OwnAgentRunResult = z.infer<typeof ownAgentRunResultSchema>;

const ownAgentRunRowBase = {
  sessionId: z.string().uuid(),
  task: z.string().nullable(),
  refusalCode: z.string().nullable(),
  cost: z.string(),
  assetId: assetIdSchema,
  occurredAt: z.string(),
  messageParams: z.record(z.string(), z.union([z.string(), z.number()])),
};
export const ownAgentRunRowSchema = z.union([
  z.object({
    ...ownAgentRunRowBase,
    sequence: z.number().int(),
    status: z.enum(['executed', 'refused', 'failed']),
    tool: z.null(),
    requestId: z.null(),
  }),
  z.object({
    ...ownAgentRunRowBase,
    sequence: z.null(),
    status: z.literal('waiting'),
    tool: z.string(),
    requestId: z.string().uuid(),
  }),
]);
export type OwnAgentRunRow = z.infer<typeof ownAgentRunRowSchema>;

const walletAddressSchema = z.string().regex(/^0x[0-9a-f]{40}$/);
export const ownAgentPaymentMethodSchema = z.object({
  method: z.object({ kind: z.literal('wallet'), address: walletAddressSchema, chosenAt: z.string() }).nullable(),
  linked: z.discriminatedUnion('state', [
    z.object({ state: z.literal('usable'), wallets: z.array(z.object({ address: walletAddressSchema, linkedAt: z.string() })) }),
    z.object({ state: z.literal('account_inactive') }),
    z.object({ state: z.literal('unread') }),
  ]),
});
export type OwnAgentPaymentMethod = z.infer<typeof ownAgentPaymentMethodSchema>;
export const ownAgentPaymentMethodInputSchema = z.object({
  id: z.string().min(1).max(64),
  address: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/)
    .nullable(),
});
export type OwnAgentPaymentMethodInput = z.infer<typeof ownAgentPaymentMethodInputSchema>;

export const ownAgentSessionClosedSchema = z.object({ sessionId: z.string().uuid(), status: z.literal('closed'), closedAt: z.string() });
export type OwnAgentSessionClosed = z.infer<typeof ownAgentSessionClosedSchema>;

export const ownAgentUsageWindowSchema = z.object({
  sessionId: z.string().uuid(),
  windowId: z.string(),
  state: z.enum(['open', 'unpaid', 'settled']),
  amount: z.string().nullable(),
  chargeKey: z.string().nullable(),
  assetId: assetIdSchema,
  openedAt: z.string(),
});
export type OwnAgentUsageWindow = z.infer<typeof ownAgentUsageWindowSchema>;

export const ownAgentUsageDaySchema = z.object({
  agentId: z.string().uuid(),
  agentName: z.string(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  task: z.string(),
  amount: z.string(),
  windows: z.number().int().positive(),
  assetId: assetIdSchema,
});
export type OwnAgentUsageDay = z.infer<typeof ownAgentUsageDaySchema>;

export const ownAgentRuleSchema = z.object({
  id: z.string().uuid(),
  tool: z.string(),
  choice: z.enum(OWN_AGENT_RULE_CHOICES),
  updatedAt: z.string(),
});
export type OwnAgentRule = z.infer<typeof ownAgentRuleSchema>;

export const OWN_AGENT_POLICY_EFFECTS = ['allow', 'deny'] as const;
export type OwnAgentPolicyEffect = (typeof OWN_AGENT_POLICY_EFFECTS)[number];
export const OWN_AGENT_POLICY_ACTIONS = ['place_order', 'cancel_order', 'amend_order'] as const;
export type OwnAgentPolicyAction = (typeof OWN_AGENT_POLICY_ACTIONS)[number];
export const OWN_AGENT_POLICY_SCOPES = ['all', 'main'] as const;
export type OwnAgentPolicyScope = (typeof OWN_AGENT_POLICY_SCOPES)[number];
export const OWN_AGENT_POLICY_OUTCOMES = ['denied', 'allowed', 'no_match_refused', 'no_rule'] as const;
export type OwnAgentPolicyOutcome = (typeof OWN_AGENT_POLICY_OUTCOMES)[number];

export const ownAgentPolicyRuleSchema = z.object({
  id: z.string().uuid(),
  effect: z.enum(OWN_AGENT_POLICY_EFFECTS),
  action: z.enum(OWN_AGENT_POLICY_ACTIONS),
  scope: z.enum(OWN_AGENT_POLICY_SCOPES),
  createdAt: z.string(),
});
export type OwnAgentPolicyRule = z.infer<typeof ownAgentPolicyRuleSchema>;

export const OWN_AGENT_SUB_ACCOUNT_PREFIX = 'sub:' as const;
export const ownAgentPolicyAccountSchema = z.union([z.literal('main'), z.string().regex(/^sub:0x[0-9a-f]{40}$/)]);
export type OwnAgentPolicyAccount = z.infer<typeof ownAgentPolicyAccountSchema>;

export const ownAgentPolicyDecisionSchema = z.object({
  action: z.enum(OWN_AGENT_POLICY_ACTIONS),
  account: ownAgentPolicyAccountSchema,
  outcome: z.enum(OWN_AGENT_POLICY_OUTCOMES),
  ruleId: z.string().uuid().nullable(),
});
export type OwnAgentPolicyDecision = z.infer<typeof ownAgentPolicyDecisionSchema>;

export const ownAgentOrderDraftSchema = z.object({
  side: z.enum(['buy', 'sell']),
  base: z.string().regex(/^[A-Z0-9]{2,16}$/),
  size: z.string().regex(/^[0-9]+(\.[0-9]+)?$/),
  type: z.enum(['market', 'limit']),
  price: z
    .string()
    .regex(/^[0-9]+(\.[0-9]+)?$/)
    .nullable(),
  label: z.literal('TEST'),
});
export type OwnAgentOrderDraft = z.infer<typeof ownAgentOrderDraftSchema>;

export const ownAgentPolicySchema = z.object({
  rulesRequired: z.boolean(),
  rules: z.array(ownAgentPolicyRuleSchema),
  decisions: z.array(ownAgentPolicyDecisionSchema),
});
export type OwnAgentPolicy = z.infer<typeof ownAgentPolicySchema>;

export const OWN_AGENT_ACCESS_MAX_DAYS = 365;
export const ownAgentAccountAccessSchema = z.object({
  id: z.string().uuid(),
  venueId: z.string().min(1),
  owner: z.string().regex(/^0x[0-9a-f]{40}$/),
  subAccount: z.string().regex(/^0x[0-9a-f]{40}$/),
  name: z.string(),
  grantedAt: z.string(),
  endsAt: z.string(),
});
export type OwnAgentAccountAccess = z.infer<typeof ownAgentAccountAccessSchema>;
export const ownAgentAccessSchema = z.object({ grants: z.array(ownAgentAccountAccessSchema) });
export type OwnAgentAccess = z.infer<typeof ownAgentAccessSchema>;

export const ownAgentConsentSchema = z.object({
  dataClass: z.enum(OWN_AGENT_DATA_CLASSES),
  state: z.enum(['granted', 'withdrawn']),
  grantedAt: z.string(),
  revokedAt: z.string().nullable(),
});
export type OwnAgentConsent = z.infer<typeof ownAgentConsentSchema>;

export const OWN_AGENT_APPROVAL_STATUSES = ['waiting', 'approved', 'rejected', 'expired', 'replaced', 'failed'] as const;
export type OwnAgentApprovalStatus = (typeof OWN_AGENT_APPROVAL_STATUSES)[number];

export const ownAgentApprovalRequestSchema = z.object({
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  tool: z.string(),
  input: z.record(z.string(), z.string()),
  status: z.enum(OWN_AGENT_APPROVAL_STATUSES),
  refusalCode: z
    .enum(['agents.approval.rejected', 'agents.approval.expired', 'agents.approval.replaced', 'agents.approval.failed'])
    .nullable(),
  failureCode: z.string().nullable(),
  ruleId: z.string().uuid().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
  decidedAt: z.string().nullable(),
  decidedBy: z.enum(['person', 'reviewer']).nullable(),
  replacedBy: z.string().uuid().nullable(),
  result: jsonValueSchema.nullable(),
  ranAt: z.string().nullable(),
});
export type OwnAgentApprovalRequest = z.infer<typeof ownAgentApprovalRequestSchema>;

export const ownAgentInboxRowSchema = ownAgentApprovalRequestSchema.extend({
  agentId: z.string().uuid(),
  agentName: z.string(),
});
export type OwnAgentInboxRow = z.infer<typeof ownAgentInboxRowSchema>;

export const ownAgentToolCallSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('ran'), tool: z.string(), dataClass: z.enum(OWN_AGENT_DATA_CLASSES), result: jsonValueSchema }),
  z.object({
    outcome: z.literal('waiting'),
    tool: z.string(),
    dataClass: z.enum(OWN_AGENT_DATA_CLASSES),
    request: ownAgentApprovalRequestSchema,
  }),
]);
export type OwnAgentToolCall = z.infer<typeof ownAgentToolCallSchema>;

export const ownAgentApprovalApprovedSchema = z.object({ request: ownAgentApprovalRequestSchema, repeated: z.boolean() });
export type OwnAgentApprovalApproved = z.infer<typeof ownAgentApprovalApprovedSchema>;

export const ownAgentApprovalEditedSchema = z.object({ replaced: ownAgentApprovalRequestSchema, request: ownAgentApprovalRequestSchema });
export type OwnAgentApprovalEdited = z.infer<typeof ownAgentApprovalEditedSchema>;

export const OWN_AGENT_EVAL_LIMITS = { cases: 20, repeats: 10, text: 2000 } as const;

export const ownAgentEvalCaseSchema = z.object({ input: z.string(), expected: z.string() });
export type OwnAgentEvalCase = z.infer<typeof ownAgentEvalCaseSchema>;

export const ownAgentEvalResultSchema = z.object({
  caseIndex: z.number().int().nonnegative(),
  repeat: z.number().int().positive(),
  input: z.string(),
  expected: z.string(),
  reply: z.string(),
  passed: z.boolean(),
  label: z.literal('TEST'),
});
export type OwnAgentEvalResult = z.infer<typeof ownAgentEvalResultSchema>;

export const ownAgentEvalRunSchema = z.object({
  id: z.string().uuid(),
  requestId: z.string(),
  cases: z.array(ownAgentEvalCaseSchema),
  repeats: z.number().int().positive(),
  threshold: z.string(),
  passed: z.number().int().nonnegative(),
  total: z.number().int().positive(),
  score: z.string(),
  verdict: z.enum(['pass', 'fail']),
  label: z.literal('TEST'),
  results: z.array(ownAgentEvalResultSchema),
  createdAt: z.string(),
});
export type OwnAgentEvalRun = z.infer<typeof ownAgentEvalRunSchema>;

export const ownAgentEvalRunSummarySchema = ownAgentEvalRunSchema.omit({ cases: true, results: true }).extend({
  cases: z.number().int().positive(),
});
export type OwnAgentEvalRunSummary = z.infer<typeof ownAgentEvalRunSummarySchema>;

export const ownAgentEvalsSchema = z.object({
  testSet: z.array(ownAgentEvalCaseSchema),
  latest: ownAgentEvalRunSchema.nullable(),
  runs: z.array(ownAgentEvalRunSummarySchema),
});
export type OwnAgentEvals = z.infer<typeof ownAgentEvalsSchema>;

export const ownAgentEvalStartSchema = z.object({
  id: z.string().min(1).max(64),
  requestId: z.string().min(8).max(200),
  // Loose on purpose: a blank case, a long one or one case too many reaches the service, which refuses it by name.
  cases: z.array(z.object({ input: z.string().max(20_000), expected: z.string().max(20_000) })).max(100),
  repeats: z.string().max(16),
  threshold: z.string().max(16),
});
export type OwnAgentEvalStart = z.infer<typeof ownAgentEvalStartSchema>;

export const OWN_AGENT_DRY_RUN_CHECKS = [
  'caps_set',
  'tool_declared',
  'moves_no_value',
  'consent',
  'baseline',
  'rule',
  'door_wired',
] as const;
export type OwnAgentDryRunCheckName = (typeof OWN_AGENT_DRY_RUN_CHECKS)[number];

export const ownAgentDryRunCheckSchema = z.object({
  check: z.enum(OWN_AGENT_DRY_RUN_CHECKS),
  passed: z.boolean(),
  code: z.string().nullable(),
});
export type OwnAgentDryRunCheck = z.infer<typeof ownAgentDryRunCheckSchema>;

export const ownAgentDryRunEffectSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('run'),
    tool: z.string(),
    module: z.string(),
    dataClass: z.enum(OWN_AGENT_DATA_CLASSES),
    input: z.record(z.string(), z.string()),
  }),
  z.object({
    kind: z.literal('ask'),
    tool: z.string(),
    module: z.string(),
    dataClass: z.enum(OWN_AGENT_DATA_CLASSES),
    input: z.record(z.string(), z.string()),
  }),
  z.object({ kind: z.literal('refused'), tool: z.string(), code: z.string() }),
  z.object({ kind: z.literal('would_move'), tool: z.string(), module: z.string(), input: z.record(z.string(), z.string()) }),
]);
export type OwnAgentDryRunEffect = z.infer<typeof ownAgentDryRunEffectSchema>;

export const OWN_AGENT_LIVE_ENGINES = ['sandbox', 'live', 'unknown'] as const;
export type OwnAgentLiveEngine = (typeof OWN_AGENT_LIVE_ENGINES)[number];

export const ownAgentTestLogRowSchema = z.object({
  step: z.enum(['asked', 'answered', 'blocked', 'decided', 'remembered', 'not_remembered', 'billed']),
  text: z.string(),
  label: z.literal('TEST'),
});
export type OwnAgentTestLogRow = z.infer<typeof ownAgentTestLogRowSchema>;

export const ownAgentValuePayloadSchema = z.object({
  amount: z.string().regex(/^[0-9]+(\.[0-9]+)?$/),
  assetId: assetIdSchema.min(1).max(12),
  destination: z.string().min(1).max(120),
});
export type OwnAgentValuePayload = z.infer<typeof ownAgentValuePayloadSchema>;

export const OWN_AGENT_TEST_OUTCOMES = ['answered', 'blocked', 'awaiting_approval', 'approved', 'payload_refused'] as const;
export const ownAgentTestGuardSchema = z.object({
  content: z.object({ trust: z.literal('untrusted') }).nullable(),
  outcome: z.enum(OWN_AGENT_TEST_OUTCOMES),
  code: z.string().nullable(),
  approval: ownAgentValuePayloadSchema.nullable(),
});
export type OwnAgentTestGuard = z.infer<typeof ownAgentTestGuardSchema>;

export const OWN_AGENT_MEMORY_OUTCOMES = ['remembered', 'off', 'refused'] as const;
export const ownAgentRunMemorySchema = z.object({
  outcome: z.enum(OWN_AGENT_MEMORY_OUTCOMES),
  itemId: z.string().uuid().nullable(),
  text: z.string().nullable(),
  code: z.string().nullable(),
});
export type OwnAgentRunMemory = z.infer<typeof ownAgentRunMemorySchema>;

export const ownAgentMemoryItemSchema = z.object({
  id: z.string().uuid(),
  text: z.string(),
  sourceRunId: z.string().uuid(),
  createdAt: z.string(),
});
export type OwnAgentMemoryItem = z.infer<typeof ownAgentMemoryItemSchema>;

export const ownAgentMemorySchema = z.object({
  enabled: z.boolean(),
  items: z.array(ownAgentMemoryItemSchema),
});
export type OwnAgentMemory = z.infer<typeof ownAgentMemorySchema>;

export const ownAgentMemoryClearSchema = z.object({ id: z.string().min(1).max(64), itemId: z.string().uuid() });
export const ownAgentMemorySetEnabledSchema = z.object({ id: z.string().min(1).max(64), enabled: z.boolean() });

export const OWN_AGENT_RETENTION_KINDS = ['action_log', 'memory', 'transcripts', 'approvals', 'usage'] as const;
export type OwnAgentRetentionKind = (typeof OWN_AGENT_RETENTION_KINDS)[number];
export const ownAgentPrivacySchema = z.object({
  periods: z.array(z.object({ kind: z.enum(OWN_AGENT_RETENTION_KINDS), days: z.number().int().positive().nullable() })),
  keepTranscripts: z.boolean(),
  memoryEnabled: z.boolean(),
});
export type OwnAgentPrivacy = z.infer<typeof ownAgentPrivacySchema>;
export const ownAgentKeepTranscriptsSchema = z.object({ id: z.string().min(1).max(64), keep: z.boolean() });

export const OWN_AGENT_SHARE_EXPOSURES = ['transcripts', 'memory'] as const;
export const ownAgentShareCheckInputSchema = z.object({
  id: z.string().min(1).max(64),
  includeTranscripts: z.boolean(),
  includeMemory: z.boolean(),
});
export const ownAgentShareCheckSchema = z.object({
  exposes: z.array(z.enum(OWN_AGENT_SHARE_EXPOSURES)),
  coOwners: z.number().int().nonnegative(),
});
export type OwnAgentShareCheck = z.infer<typeof ownAgentShareCheckSchema>;
export const ownAgentShareSetSchema = ownAgentShareCheckInputSchema.extend({ confirmed: z.boolean() });
export const ownAgentShareSchema = z.object({
  shared: z.boolean(),
  includeTranscripts: z.boolean(),
  includeMemory: z.boolean(),
  sharedAt: z.string().nullable(),
});
export type OwnAgentShare = z.infer<typeof ownAgentShareSchema>;

const testRunBase = {
  id: z.string().uuid(),
  requestId: z.string(),
  mode: z.literal('test'),
  cost: z.literal('0'),
  assetId: assetIdSchema,
  label: z.literal('TEST'),
  createdAt: z.string(),
};

export const ownAgentTestRunSchema = z.discriminatedUnion('kind', [
  z.object({
    ...testRunBase,
    kind: z.literal('dry_run'),
    tool: z.string(),
    input: z.record(z.string(), z.string()),
    checks: z.array(ownAgentDryRunCheckSchema),
    effect: ownAgentDryRunEffectSchema,
  }),
  z.object({
    ...testRunBase,
    kind: z.literal('tool_test'),
    tool: z.string(),
    input: z.record(z.string(), z.string()),
    checks: z.array(ownAgentDryRunCheckSchema),
    effect: ownAgentDryRunEffectSchema,
  }),
  z.object({
    ...testRunBase,
    kind: z.literal('engine_run'),
    ask: z.string(),
    reply: z.string(),
    engine: z.literal('test'),
    liveEngine: z.enum(OWN_AGENT_LIVE_ENGINES),
    log: z.array(ownAgentTestLogRowSchema),
    content: z.string().nullable(),
    outputSchema: z.string().nullable(),
    guard: ownAgentTestGuardSchema,
    memory: ownAgentRunMemorySchema.nullable(),
  }),
]);
export type OwnAgentTestRun = z.infer<typeof ownAgentTestRunSchema>;

export const ownAgentTestRunStartSchema = z.object({
  id: z.string().min(1).max(64),
  requestId: z.string().min(8).max(200),
  ask: z.string().max(4000),
  content: z.string().max(8000).optional(),
  outputSchema: z.string().max(4000).optional(),
});
export type OwnAgentTestRunStart = z.infer<typeof ownAgentTestRunStartSchema>;

export const ownAgentTestApproveSchema = z.object({
  id: z.string().min(1).max(64),
  runId: z.string().uuid(),
  payload: ownAgentValuePayloadSchema,
});
export type OwnAgentTestApprove = z.infer<typeof ownAgentTestApproveSchema>;

export const ownAgentToolTestStartSchema = z.object({
  id: z.string().min(1).max(64),
  requestId: z.string().min(8).max(200),
  tool: z.string().min(1).max(120),
});
export type OwnAgentToolTestStart = z.infer<typeof ownAgentToolTestStartSchema>;

export const ownAgentDryRunStartSchema = z.object({
  id: z.string().min(1).max(64),
  requestId: z.string().min(8).max(200),
  tool: z.string().min(1).max(120),
  input: z.record(z.string().max(64), z.string().max(4000)).refine((args) => Object.keys(args).length <= 8),
});
export type OwnAgentDryRunStart = z.infer<typeof ownAgentDryRunStartSchema>;

export const ownAgentHoldsSchema = z.object({
  sessions: z.number().int().nonnegative(),
  reservations: z.number().int().nonnegative(),
  intents: z.number().int().nonnegative(),
});
export type OwnAgentHolds = z.infer<typeof ownAgentHoldsSchema>;

export const ownAgentAnalyticsSchema = z.object({
  includeTest: z.boolean(),
  runs: z.number().int().nonnegative(),
  liveRuns: z.number().int().nonnegative(),
  executed: z.number().int().nonnegative(),
  refused: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  testRuns: z.number().int().nonnegative().nullable(),
  cost: z.string(),
  assetId: assetIdSchema,
});
export type OwnAgentAnalytics = z.infer<typeof ownAgentAnalyticsSchema>;

export const OWN_AGENT_SURFACES = ['my_agents', 'chat', 'public_catalogue'] as const;
export type OwnAgentSurface = (typeof OWN_AGENT_SURFACES)[number];

export const ownAgentVersionSchema = z.object({
  version: z.number().int().positive(),
  name: z.string(),
  instructions: z.string(),
  tools: z.array(z.string()),
  perSessionCap: z.string().nullable(),
  publishedAt: z.string(),
});
export type OwnAgentVersion = z.infer<typeof ownAgentVersionSchema>;

export const ownAgentSurfaceSchema = z.object({
  surface: z.enum(OWN_AGENT_SURFACES),
  allowed: z.boolean(),
  forbiddenCode: z.string().nullable(),
  version: z.number().int().positive().nullable(),
});
export type OwnAgentSurfaceState = z.infer<typeof ownAgentSurfaceSchema>;

export const ownAgentPublicationSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  state: z.enum(OWN_AGENT_STATES),
  versions: z.array(ownAgentVersionSchema),
  surfaces: z.array(ownAgentSurfaceSchema),
  openSessions: z.array(z.object({ sessionId: z.string().uuid(), version: z.number().int().positive() })),
});
export type OwnAgentPublication = z.infer<typeof ownAgentPublicationSchema>;

export const ownAgentPublishSchema = z.object({
  id: z.string().min(1).max(64),
  surfaces: z.array(z.string().min(1).max(64)).min(1).max(OWN_AGENT_SURFACES.length),
});

export const ownAgentCoOwnerSchema = z.object({ userId: z.string(), addedAt: z.string() });
export type OwnAgentCoOwner = z.infer<typeof ownAgentCoOwnerSchema>;

export const ownAgentSharedSchema = z.object({
  id: z.string().uuid(),
  ownerId: z.string(),
  name: z.string(),
  version: z.number().int().positive(),
  state: z.enum(OWN_AGENT_STATES),
});
export type OwnAgentShared = z.infer<typeof ownAgentSharedSchema>;

export const OWN_AGENT_DELETE_CONFIRMATION = 'delete for good' as const;
export const ownAgentDeleteSchema = z.object({ id: z.string().min(1).max(64), confirm: z.string().max(64) });
export const ownAgentDeletedSchema = z.object({ id: z.string().uuid(), deleted: z.literal(true) });

export const OWN_AGENT_TOKEN_STATES = ['active', 'revoked', 'expired'] as const;
export const ownAgentTokenSchema = z.object({
  agentId: z.string().uuid(),
  ownerId: z.string(),
  scopes: z.array(z.string()),
  issuedAt: z.string(),
  expiresAt: z.string(),
  revokedAt: z.string().nullable(),
  state: z.enum(OWN_AGENT_TOKEN_STATES),
});
export type OwnAgentToken = z.infer<typeof ownAgentTokenSchema>;

export const ownAgentIdentitySchema = z.object({ token: ownAgentTokenSchema.nullable() });
export type OwnAgentIdentity = z.infer<typeof ownAgentIdentitySchema>;

export const ownAgentIssuedTokenSchema = z.object({ token: ownAgentTokenSchema, secret: z.string() });
export type OwnAgentIssuedToken = z.infer<typeof ownAgentIssuedTokenSchema>;

export const ownAgentTokenCallSchema = z.object({ token: z.string().min(1).max(200) });
export const ownAgentTokenCallerSchema = z.object({
  agentId: z.string().uuid(),
  ownerId: z.string(),
  scopes: z.array(z.string()),
  expiresAt: z.string(),
});
export type OwnAgentTokenCaller = z.infer<typeof ownAgentTokenCallerSchema>;

export const OWN_AGENT_ASSISTANT_ENGINES = ['test', 'live'] as const;
export const ownAgentAssistantSchema = z.object({
  engine: z.enum(OWN_AGENT_ASSISTANT_ENGINES).nullable(),
});
export type OwnAgentAssistant = z.infer<typeof ownAgentAssistantSchema>;

export const ownAgentDraftRequestSchema = z.object({ description: z.string().min(1).max(4000) });
export const ownAgentProposalSchema = z.object({
  name: z.string(),
  instructions: z.string(),
  tools: z.array(z.string()),
  leftOut: z.array(z.object({ tool: z.string(), code: z.string() })),
  engine: z.enum(OWN_AGENT_ASSISTANT_ENGINES),
});
export type OwnAgentProposal = z.infer<typeof ownAgentProposalSchema>;

export const ownAgentAcceptSchema = z.object({
  name: z.string().max(200),
  instructions: z.string().max(20_000),
  tools: z.array(z.string().max(120)).max(50),
  acceptKey: z.string().min(8).max(128),
});

export const OWN_AGENT_REVIEW_DECISIONS = ['proceed', 'needs_person', 'refuse'] as const;
export type OwnAgentReviewDecision = (typeof OWN_AGENT_REVIEW_DECISIONS)[number];
export const ownAgentNoValueReviewSchema = z.object({
  valueTool: z.literal(false),
  decision: z.enum(OWN_AGENT_REVIEW_DECISIONS),
  reasonCode: z.string().regex(/^(agents\.review\.[a-z_]+|owner\.decision)$/),
});
export const ownAgentValueReviewSchema = z.object({
  valueTool: z.literal(true),
  decision: z.enum(['needs_person', 'refuse']),
  reasonCode: z.string().regex(/^(agents\.review\.[a-z_]+|owner\.decision)$/),
});
export const ownAgentReviewSchema = z.discriminatedUnion('valueTool', [ownAgentNoValueReviewSchema, ownAgentValueReviewSchema]);
export type OwnAgentReview = z.infer<typeof ownAgentReviewSchema>;

export const ownAgentReviewerSchema = z.object({
  on: z.boolean(),
  engine: z.enum(OWN_AGENT_ASSISTANT_ENGINES).nullable(),
  updatedAt: z.string().nullable(),
});
export type OwnAgentReviewer = z.infer<typeof ownAgentReviewerSchema>;

export const ownAgentReviewRowSchema = z.object({
  id: z.string().uuid(),
  sessionId: z.string().uuid(),
  requestId: z.string(),
  tool: z.string(),
  decision: z.enum(OWN_AGENT_REVIEW_DECISIONS),
  reasonCode: z.string(),
  inputDigest: z.string(),
  approvalRequestId: z.string().uuid().nullable(),
  engine: z.enum(OWN_AGENT_ASSISTANT_ENGINES).nullable(),
  createdAt: z.string(),
});
export type OwnAgentReviewRow = z.infer<typeof ownAgentReviewRowSchema>;

export const ownAgentReviewCheckSchema = z.object({
  tool: z.string(),
  review: ownAgentReviewSchema,
  engine: z.enum(OWN_AGENT_ASSISTANT_ENGINES).nullable(),
});
export type OwnAgentReviewCheck = z.infer<typeof ownAgentReviewCheckSchema>;

export const OWN_AGENT_SCHEDULE_REPEATS = ['once', 'repeat'] as const;
export const OWN_AGENT_SCHEDULE_STATES = ['active', 'completed', 'cancelled'] as const;
export const OWN_AGENT_AUTO_RUN_STATES = ['claimed', 'ran', 'skipped', 'refused', 'failed'] as const;
export const OWN_AGENT_TRIGGER_SUBJECTS = ['trade.fill.settled'] as const;
export const OWN_AGENT_TRIGGER_STATES = ['active', 'cancelled'] as const;
export const OWN_AGENT_AUTOMATION_LIMITS = { ask: 2000, list: 50 } as const;

export const ownAgentAutoRunSchema = z.object({
  id: z.string().uuid(),
  runKey: z.string(),
  ordinal: z.number().int().nullable(),
  eventId: z.string().nullable(),
  dueAt: z.string(),
  state: z.enum(OWN_AGENT_AUTO_RUN_STATES),
  code: z.string().nullable(),
  reasonCode: z.string().nullable(),
  sessionId: z.string().uuid().nullable(),
  runs: z.number().int().min(0),
  wakes: z.number().int().min(1),
  cost: z.string().nullable(),
  assetId: assetIdSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OwnAgentAutoRun = z.infer<typeof ownAgentAutoRunSchema>;

export const ownAgentScheduleSchema = z.object({
  id: z.string().uuid(),
  agentId: z.string().uuid(),
  repeat: z.enum(OWN_AGENT_SCHEDULE_REPEATS),
  intervalMinutes: z.number().int().nullable(),
  perRunCap: z.string().nullable(),
  ask: z.string(),
  state: z.enum(OWN_AGENT_SCHEDULE_STATES),
  nextDueAt: z.string().nullable(),
  createdAt: z.string(),
  recent: z.array(ownAgentAutoRunSchema),
});
export type OwnAgentSchedule = z.infer<typeof ownAgentScheduleSchema>;

export const ownAgentCadenceSchema = z.object({
  minIntervalMinutes: z.number().int().nullable(),
  dailyLimit: z.number().int().nullable(),
});
export type OwnAgentCadence = z.infer<typeof ownAgentCadenceSchema>;

export const ownAgentSchedulesSchema = z.object({
  cadence: ownAgentCadenceSchema,
  schedules: z.array(ownAgentScheduleSchema),
});
export type OwnAgentSchedules = z.infer<typeof ownAgentSchedulesSchema>;

export const ownAgentScheduleCreateSchema = z.object({
  id: z.string().min(1).max(64),
  createKey: z.string().min(8).max(200),
  repeat: z.enum(OWN_AGENT_SCHEDULE_REPEATS),
  intervalMinutes: z.string().max(16),
  perRunCap: z.string().max(64),
  ask: z.string().max(OWN_AGENT_AUTOMATION_LIMITS.ask),
});

export const ownAgentTriggerDeliverySchema = z.object({
  eventId: z.string(),
  envelopeId: z.string(),
  redelivered: z.boolean(),
  receivedAt: z.string(),
});
export type OwnAgentTriggerDelivery = z.infer<typeof ownAgentTriggerDeliverySchema>;

export const ownAgentTriggerSchema = z.object({
  id: z.string().uuid(),
  agentId: z.string().uuid(),
  subject: z.enum(OWN_AGENT_TRIGGER_SUBJECTS),
  perRunCap: z.string().nullable(),
  ask: z.string(),
  state: z.enum(OWN_AGENT_TRIGGER_STATES),
  createdAt: z.string(),
  runs: z.array(ownAgentAutoRunSchema),
  deliveries: z.array(ownAgentTriggerDeliverySchema),
});
export type OwnAgentTrigger = z.infer<typeof ownAgentTriggerSchema>;

export const ownAgentTriggerCreateSchema = z.object({
  id: z.string().min(1).max(64),
  createKey: z.string().min(8).max(200),
  subject: z.string().max(200),
  perRunCap: z.string().max(64),
  ask: z.string().max(OWN_AGENT_AUTOMATION_LIMITS.ask),
});
