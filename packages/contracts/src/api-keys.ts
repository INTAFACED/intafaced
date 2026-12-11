import { z } from 'zod';

export const API_KEY_NAME_MAX = 64;
export const API_KEY_LIST_MAX = 64;

export const API_KEY_CREATE_REFUSALS = [
  'auth.step_up_required',
  'auth.step_up_expired',
  'auth.scope_empty',
  'auth.scope_unknown',
  'auth.scope_interactive_only',
  'auth.scope_not_held',
  'auth.ip_invalid',
  'identity.key_name_invalid',
  'identity.key_name_taken',
  'identity.key_expiry_invalid',
  'identity.key_cap_unset',
  'identity.key_cap_reached',
  'identity.key_request_conflict',
  'identity.key_signing_unset',
  'identity.key_lead_not_approved',
  'identity.key_lead_check_unavailable',
  'identity.key_account_required',
  'identity.key_account_denied',
  'identity.key_org_denied',
  'identity.portfolio_key_cap_unset',
  'identity.portfolio_key_cap_reached',
  'auth.agent_scope_forbidden',
  'identity.rate_limits_unset',
] as const;
export type ApiKeyCreateRefusal = (typeof API_KEY_CREATE_REFUSALS)[number];

export const API_KEY_KINDS = ['personal', 'agent'] as const;
export type ApiKeyKind = (typeof API_KEY_KINDS)[number];

export const AGENT_KEY_FORBIDDEN_SCOPES = [
  'pay:refund',
  'pay:payout',
  'trade:withdraw',
  'bank:write',
  'identity:write',
  'pay:write',
] as const;

export function isExactInstant(value: string): boolean {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}
const isoInstant = z.string().refine(isExactInstant, 'ISO instant');
const isoInstantShape = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

export const apiKeyRequestIdSchema = z
  .string()
  .min(8)
  .max(200)
  .regex(/^[A-Za-z0-9:._-]+$/);

export const apiKeyCreateInputSchema = z
  .object({
    requestId: apiKeyRequestIdSchema,
    name: z.string().max(API_KEY_NAME_MAX * 4),
    scopes: z.array(z.string().max(64)).max(API_KEY_LIST_MAX),
    ips: z.array(z.string().max(64)).max(API_KEY_LIST_MAX).optional(),
    expiresAt: isoInstant.optional(),
    accountId: z.string().guid().optional(),
    orgId: z.string().guid().optional(),
    kind: z.enum(API_KEY_KINDS).optional(),
  })
  .strict();
export type ApiKeyCreateInput = z.infer<typeof apiKeyCreateInputSchema>;

export const API_KEY_REVOKED_BY = ['owner', 'delegate', 'account_freeze', 'operator', 'account_closed', 'support', 'system'] as const;
export type ApiKeyRevokedBy = (typeof API_KEY_REVOKED_BY)[number];
export const API_KEY_REVOKE_REASON_MAX = 200;

/** External: A string of at most `max` code points: an emoji counts once, as Postgres `char_length` counts it. */
export const codePointsAtMost = (max: number) => z.string().refine((value) => [...value].length <= max, `at most ${max} characters`);

export const apiKeyRecordShape = z
  .object({
    id: z.string().guid(),
    name: z.string(),
    prefix: z.string(),
    mode: z.enum(['live', 'sandbox']),
    scopes: z.array(z.string()),
    ipAllowlist: z.array(z.string()),
    requireSignature: z.boolean(),
    createdAt: isoInstantShape,
    expiresAt: isoInstantShape.nullable(),
    lastUsedAt: isoInstantShape.nullable(),
    revoked: z.boolean(),
    revokedAt: isoInstantShape.nullable(),
    revokedBy: z.enum(API_KEY_REVOKED_BY).nullable(),
    revokeReason: z.string().nullable(),
    accountId: z.string().guid().nullable(),
    kind: z.enum(API_KEY_KINDS),
  })
  .strict();
export type ApiKeyRecord = z.infer<typeof apiKeyRecordShape>;

export function apiKeyRecordExact(record: ApiKeyRecord): boolean {
  const instants = [record.createdAt, record.expiresAt, record.lastUsedAt, record.revokedAt];
  return (
    instants.every((at) => at === null || isExactInstant(at)) &&
    (record.revokeReason === null || [...record.revokeReason].length <= API_KEY_REVOKE_REASON_MAX)
  );
}
export const apiKeyRecordSchema = apiKeyRecordShape.refine(apiKeyRecordExact, 'an exact key record');

export const apiKeyCreateOutputSchema = z
  .object({
    record: apiKeyRecordSchema,
    key: z.string().nullable(),
    signingSecret: z.string().nullable(),
    replayed: z.boolean(),
  })
  .strict();
export type ApiKeyCreateOutput = z.infer<typeof apiKeyCreateOutputSchema>;

export const apiKeyCapSchema = z.object({ limit: z.number().int().min(0).nullable(), live: z.number().int().min(0) }).strict();
export type ApiKeyCap = z.infer<typeof apiKeyCapSchema>;

export const apiKeyListInputSchema = z.object({ limit: z.number().int().min(1).max(200) }).strict();
export const apiKeyListOutputSchema = z.object({ keys: z.array(apiKeyRecordShape).max(200), cap: apiKeyCapSchema }).strict();
export const eachKeyOnce = (keys: readonly { id: string }[]): boolean => new Set(keys.map((key) => key.id)).size === keys.length;
export type ApiKeyList = z.infer<typeof apiKeyListOutputSchema>;

export const apiKeyGetInputSchema = z.object({ keyId: z.string().guid() }).strict();

export const apiKeyDetailSchema = z
  .object({
    key: apiKeyRecordShape,
    requireNonEmptyIpAllowlist: z.boolean(),
    idleExpirySeconds: z.number().int().positive().nullable(),
  })
  .strict();
export type ApiKeyDetail = z.infer<typeof apiKeyDetailSchema>;

export const API_KEY_CHANGE_REFUSALS = [
  'auth.step_up_required',
  'auth.step_up_expired',
  'auth.mfa_invalid',
  'auth.webauthn_invalid',
  'auth.delegate_cannot_grant',
  'identity.delegated_refused',
  'identity.key_not_found',
  'identity.key_not_live',
  'identity.key_expiry_invalid',
  'identity.key_revoke_reason_invalid',
] as const;
export type ApiKeyChangeRefusal = (typeof API_KEY_CHANGE_REFUSALS)[number];

export const apiKeyRevokeInputSchema = z
  .object({
    keyId: z.string().guid(),
    reason: codePointsAtMost(API_KEY_REVOKE_REASON_MAX).optional(),
    orgId: z.string().guid().optional(),
  })
  .strict();
export type ApiKeyRevokeInput = z.infer<typeof apiKeyRevokeInputSchema>;
export const apiKeyRevokeOutputSchema = z.object({ record: apiKeyRecordShape, changed: z.boolean() }).strict();
export type ApiKeyRevokeOutput = z.infer<typeof apiKeyRevokeOutputSchema>;

export const apiKeySetExpiryInputSchema = z.object({ keyId: z.string().guid(), expiresAt: isoInstant }).strict();
export type ApiKeySetExpiryInput = z.infer<typeof apiKeySetExpiryInputSchema>;
export const apiKeySetExpiryOutputSchema = z.object({ record: apiKeyRecordSchema }).strict();

export const API_KEY_SCOPE_BLOCKS = ['interactive_only', 'step_up_only', 'operator_only'] as const;
export const apiKeyScopeEntrySchema = z
  .object({
    scope: z.string(),
    access: z.enum(['read', 'write']),
    onKey: z.boolean(),
    blockedBy: z.enum(API_KEY_SCOPE_BLOCKS).nullable(),
  })
  .strict();
export type ApiKeyScopeEntry = z.infer<typeof apiKeyScopeEntrySchema>;
export const apiKeyScopesOutputSchema = z.object({ scopes: z.array(apiKeyScopeEntrySchema).max(200) }).strict();

export const SIGNING_REQUIRED_SCOPE = 'trade:write';

export const REQUEST_SIGN_VERSION = 'INTAFACED-REQ-V1';

export const requestSigningVectorSchema = z
  .object({
    method: z.string(),
    path: z.string(),
    timestamp: z.string(),
    nonce: z.string(),
    body: z.string(),
    bodySha256: z.string(),
    secret: z.string(),
    canonical: z.string(),
    signature: z.string(),
  })
  .strict();
export const requestSigningPolicySchema = z
  .object({
    version: z.literal(REQUEST_SIGN_VERSION),
    windowSeconds: z.number().int().min(1).nullable(),
    headers: z.object({ timestamp: z.string(), nonce: z.string(), signature: z.string() }).strict(),
    vector: requestSigningVectorSchema,
  })
  .strict();
export type RequestSigningPolicy = z.infer<typeof requestSigningPolicySchema>;

function digest(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const unit of new TextEncoder().encode(text)) {
    hash ^= BigInt(unit);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

export function apiKeyCreateRequestId(
  userId: string,
  listed: readonly { id: string; revoked: boolean }[],
  input: Omit<ApiKeyCreateInput, 'requestId'>,
): string {
  const seen = [...listed]
    .map((key) => `${key.id}:${key.revoked ? 1 : 0}`)
    .sort()
    .join(',');
  const bound = [input.accountId ?? null, input.orgId ?? null, input.kind === 'agent' ? 'agent' : null];
  const asked = JSON.stringify([
    input.name,
    [...input.scopes].sort(),
    [...(input.ips ?? [])].sort(),
    input.expiresAt ?? null,
    ...(bound.every((part) => part === null) ? [] : bound),
  ]);
  return `api-key-create:${userId.toLowerCase()}:${digest(seen)}:${digest(asked)}`;
}

export const AGENT_HELD_ACTIONS = ['pay.payout', 'pay.refund', 'bank.call'] as const;
export type AgentHeldAction = (typeof AGENT_HELD_ACTIONS)[number];

const bodyHash = z.string().regex(/^sha256:[0-9a-f]{64}$/);

export const agentKeyHoldInputSchema = z
  .object({
    userId: z.string().guid(),
    keyId: z.string().guid(),
    action: z.enum(AGENT_HELD_ACTIONS),
    method: z.string().min(1).max(16),
    path: z.string().min(1).max(512),
    bodyHash,
  })
  .strict();
export type AgentKeyHoldInput = z.infer<typeof agentKeyHoldInputSchema>;

export const agentKeyApprovalSchema = z
  .object({
    id: z.string().guid(),
    keyId: z.string().guid(),
    keyName: z.string(),
    action: z.enum(AGENT_HELD_ACTIONS),
    method: z.string(),
    path: z.string(),
    status: z.literal('waiting'),
    createdAt: z.string(),
  })
  .strict();
export type AgentKeyApproval = z.infer<typeof agentKeyApprovalSchema>;

export const AGENT_KEY_ACTION_REFUSAL = 'auth.scope_denied' as const;

export const agentKeyHoldOutputSchema = z.discriminatedUnion('held', [
  z.object({ held: z.literal(false) }).strict(),
  z.object({ held: z.literal(true), refusal: z.literal(AGENT_KEY_ACTION_REFUSAL) }).strict(),
]);
export type AgentKeyHoldOutput = z.infer<typeof agentKeyHoldOutputSchema>;

export const agentKeyApprovalListInputSchema = z.object({ limit: z.number().int().min(1).max(200) }).strict();
export const agentKeyApprovalListOutputSchema = z.object({ approvals: z.array(agentKeyApprovalSchema) }).strict();
export type AgentKeyApprovalList = z.infer<typeof agentKeyApprovalListOutputSchema>;

export const DEVELOPER_ROLES = ['keys_admin', 'keys_read'] as const;
export type DeveloperRole = (typeof DEVELOPER_ROLES)[number];
export const developerRoleSchema = z.enum(DEVELOPER_ROLES);

export const DEVELOPER_TEAM_REFUSALS = [
  'identity.developer_roles_unset',
  'identity.developer_role_read_only',
  'identity.developer_role_none',
] as const;
export type DeveloperTeamRefusal = (typeof DEVELOPER_TEAM_REFUSALS)[number];

export const developerTeamInputSchema = z.object({ orgId: z.string().guid() }).strict();
export const developerTeamMemberSchema = z
  .object({
    userId: z.string().guid(),
    email: z.string(),
    orgRole: z.string(),
    developerRole: developerRoleSchema.nullable(),
    roleVersion: z.number().int().nonnegative(),
  })
  .strict();
export const developerTeamSchema = z
  .object({
    orgId: z.string().guid(),
    orgName: z.string(),
    rolesPublished: z.array(developerRoleSchema).nullable(),
    myRole: z.enum(['owner', ...DEVELOPER_ROLES]).nullable(),
    manageRefusal: z.enum(DEVELOPER_TEAM_REFUSALS).nullable(),
    members: z.array(developerTeamMemberSchema),
    keys: z.array(apiKeyRecordShape),
  })
  .strict();
export type DeveloperTeam = z.infer<typeof developerTeamSchema>;

export const developerSetRoleInputSchema = z
  .object({
    orgId: z.string().guid(),
    userId: z.string().guid(),
    role: developerRoleSchema.nullable(),
    requestId: z.string().min(8).max(128),
  })
  .strict();
export type DeveloperSetRoleInput = z.infer<typeof developerSetRoleInputSchema>;
export const developerSetRoleOutputSchema = z
  .object({ userId: z.string().guid(), role: developerRoleSchema.nullable(), changed: z.boolean() })
  .strict();

export const API_KEY_CALL_LIMIT_MAX = 200;

const callDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const API_CALL_ERROR_CODE = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;
export const apiCallErrorCodeSchema = z.string().regex(API_CALL_ERROR_CODE);

export const apiKeyCallRecordInputSchema = z
  .object({
    keyHash: z.string().regex(/^[0-9a-f]{64}$/),
    requestId: z.string().min(1).max(128),
    method: z.string().min(1).max(16),
    path: z.string().min(1).max(512),
    status: z.number().int().min(100).max(599),
    errorCode: apiCallErrorCodeSchema.nullable().optional(),
    clientIp: z.string().max(64).nullable(),
    at: isoInstant,
  })
  .strict();
export type ApiKeyCallRecordInput = z.infer<typeof apiKeyCallRecordInputSchema>;
export const apiKeyCallRecordOutputSchema = z.object({ recorded: z.boolean() }).strict();
export type ApiKeyCallRecordOutput = z.infer<typeof apiKeyCallRecordOutputSchema>;

export const apiKeyCallsInputSchema = z
  .object({
    keyId: z.string().guid(),
    limit: z.number().int().min(1).max(API_KEY_CALL_LIMIT_MAX),
    status: z.number().int().min(100).max(599).optional(),
    from: callDay.optional(),
    to: callDay.optional(),
  })
  .strict();
export type ApiKeyCallsInput = z.infer<typeof apiKeyCallsInputSchema>;

export const apiKeyCallSchema = z
  .object({
    requestId: z.string(),
    method: z.string(),
    path: z.string(),
    status: z.number().int(),
    errorCode: z.string().nullable(),
    outsideIpList: z.boolean(),
    at: z.string(),
  })
  .strict();
export type ApiKeyCall = z.infer<typeof apiKeyCallSchema>;

export const apiKeyCallsOutputSchema = z.object({ keyId: z.string().guid(), asOf: z.string(), calls: z.array(apiKeyCallSchema) }).strict();
export type ApiKeyCallsOutput = z.infer<typeof apiKeyCallsOutputSchema>;

export const apiKeyRotateInputSchema = z
  .object({ keyId: z.string().guid(), overlapSeconds: z.number().int().min(0).max(31_536_000) })
  .strict();
export type ApiKeyRotateInput = z.infer<typeof apiKeyRotateInputSchema>;

export const apiKeyRotateOutputSchema = z
  .object({
    record: apiKeyRecordSchema,
    key: z.string().nullable(),
    signingSecret: z.string().nullable(),
    replaced: z.object({ id: z.string().guid(), endsAt: isoInstant }).strict(),
    replayed: z.boolean(),
  })
  .strict();
export type ApiKeyRotateOutput = z.infer<typeof apiKeyRotateOutputSchema>;

export const API_KEY_ROTATE_REFUSALS = [
  'auth.step_up_required',
  'auth.step_up_expired',
  'auth.mfa_invalid',
  'auth.webauthn_invalid',
  'identity.delegated_refused',
  'identity.key_not_found',
  'identity.key_not_live',
  'identity.key_rotate_overlap_unset',
  'identity.key_rotate_overlap_too_long',
  'identity.key_signing_unset',
] as const;
