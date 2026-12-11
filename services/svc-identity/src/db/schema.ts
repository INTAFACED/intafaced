import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { citext, createdAt, tstz, updatedAt } from '@intafaced/db';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export const identity = pgSchema('identity');

export const userStatusEnum = identity.enum('user_status', ['active', 'frozen', 'closed']);
export const kycTierEnum = identity.enum('kyc_tier', ['none', 'basic', 'full', 'institutional']);
export const kycStatusEnum = identity.enum('kyc_status', ['pending', 'approved', 'rejected', 'expired']);

export const users = identity.table(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    handle: citext('handle').notNull(),
    email: citext('email').notNull(),
    emailVerifiedAt: tstz('email_verified_at'),
    passwordHash: text('password_hash').notNull(),
    totpSecret: text('totp_secret'),
    totpEnrolledAt: tstz('totp_enrolled_at'),
    totpLastStep: bigint('totp_last_step', { mode: 'bigint' }),
    recoveryCodeHashes: jsonb('recovery_code_hashes').notNull().default([]),

    webauthnCreds: jsonb('webauthn_creds').notNull().default([]),
    passkeySecondStep: boolean('passkey_second_step').notNull().default(false),
    emailCodeSignin: boolean('email_code_signin').notNull().default(true),
    status: userStatusEnum('status').notNull().default('active'),
    identityControlVersion: bigint('identity_control_version', { mode: 'bigint' }).notNull().default(0n),
    closedReason: text('closed_reason'),
    closedFromFrozen: boolean('closed_from_frozen').notNull().default(false),
    closeGraceUntil: timestamp('close_grace_until', { withTimezone: true }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    archiveReason: text('archive_reason'),
    idleSignoutSeconds: integer('idle_signout_seconds'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('users_handle_idx').on(t.handle), uniqueIndex('users_email_idx').on(t.email)],
);

export const profiles = identity.table('profiles', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  displayName: text('display_name'),
  avatarUrl: text('avatar_url'),
  modes: text('modes').array().notNull().default([]),
  locale: text('locale').notNull().default('en'),
  region: text('region'),
  version: integer('version').notNull().default(0),
  blueprintId: uuid('blueprint_id'),
  blueprintEventAt: tstz('blueprint_event_at'),
  updatedAt: updatedAt(),
});

export const blueprintLifecycle = identity.table(
  'blueprint_lifecycle',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    blueprintId: uuid('blueprint_id').notNull(),
    createdAt: tstz('created_at'),
    deletedAt: tstz('deleted_at'),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.blueprintId] }), index('blueprint_lifecycle_user_idx').on(t.userId)],
);

export const kycRecords = identity.table(
  'kyc_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tier: kycTierEnum('tier').notNull(),
    providerRef: text('provider_ref'),
    jurisdiction: text('jurisdiction').notNull(),
    status: kycStatusEnum('status').notNull().default('pending'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: tstz('reviewed_at'),
    expiresAt: tstz('expires_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('kyc_user_idx').on(t.userId, t.status),
    index('kyc_pending_idx').on(t.status, t.createdAt),
    check(
      'kyc_reviewed_by_ck',
      sql`${t.status} = 'pending' OR (${t.reviewedAt} IS NOT NULL AND ${t.reviewedBy} IS NOT NULL AND btrim(${t.reviewedBy}) <> '')`,
    ),
  ],
);

export const kycDocuments = identity.table(
  'kyc_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    contentType: text('content_type').notNull(),
    byteLength: integer('byte_length').notNull(),
    ciphertext: bytea('ciphertext').notNull(),
    nonce: bytea('nonce').notNull(),
    keyId: text('key_id').notNull().default('v1'),
    storedBy: text('stored_by'),
    createdAt: createdAt(),
  },
  (t) => [index('kyc_documents_user_idx').on(t.userId, t.createdAt)],
);

export const webauthnChallenges = identity.table(
  'webauthn_challenges',
  {
    challenge: text('challenge').primaryKey(),
    kind: text('kind').notNull(),
    userId: uuid('user_id'),
    expiresAt: tstz('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('webauthn_challenges_expires_idx').on(t.expiresAt)],
);

export const totpPendingEnrolments = identity.table(
  'totp_pending_enrolments',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    secretHash: text('secret_hash').notNull(),
    recoveryCodeHashes: jsonb('recovery_code_hashes').notNull().default([]),
    expiresAt: tstz('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('totp_pending_enrolments_expires_idx').on(t.expiresAt)],
);

export const rankState = identity.table('rank_state', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  rank: integer('rank').notNull().default(0),
  xp: bigint('xp', { mode: 'bigint' }).notNull().default(0n),
  seasonXp: bigint('season_xp', { mode: 'bigint' }).notNull().default(0n),
  updatedAt: updatedAt(),
});

export const xpEvents = identity.table(
  'xp_events',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sourceModule: text('source_module').notNull(),
    action: text('action').notNull(),
    xpDelta: bigint('xp_delta', { mode: 'bigint' }).notNull(),
    meta: jsonb('meta').notNull().default({}),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('xp_events_idempotency_idx').on(t.idempotencyKey), index('xp_events_user_idx').on(t.userId, t.id)],
);

export const rankThresholds = identity.table('rank_thresholds', {
  rank: integer('rank').primaryKey(),
  xpRequired: bigint('xp_required', { mode: 'bigint' }).notNull(),
  title: text('title').notNull(),
  perks: jsonb('perks').notNull(),
});

export const sessions = identity.table(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    refreshHash: text('refresh_hash').notNull(),
    device: text('device'),
    ip: text('ip'),
    familyId: uuid('family_id').notNull().defaultRandom(),
    userAgent: text('user_agent'),
    country: text('country'),
    mfa: boolean('mfa').notNull().default(false),
    expiresAt: tstz('expires_at').notNull(),
    revoked: boolean('revoked').notNull().default(false),
    reuseDetectedAt: tstz('reuse_detected_at'),
    rotatedAt: tstz('rotated_at'),
    successorId: uuid('successor_id'),
    successorRefresh: text('successor_refresh'),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('sessions_refresh_idx').on(t.refreshHash), index('sessions_user_idx').on(t.userId, t.revoked)],
);

export const authFlows = identity.table(
  'auth_flows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').notNull(),
    subjectHash: text('subject_hash').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash'),
    status: text('status').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: tstz('expires_at').notNull(),
    consumedAt: tstz('consumed_at'),
    createdAt: createdAt(),
  },
  (t) => [index('auth_flows_subject_idx').on(t.subjectHash, t.kind, t.createdAt), index('auth_flows_user_open_idx').on(t.userId)],
);

export const mailOutbox = identity.table(
  'mail_outbox',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    flowId: uuid('flow_id').references(() => authFlows.id, { onDelete: 'cascade' }),
    purpose: text('purpose').notNull(),
    recipient: text('recipient').notNull(),
    code: text('code'),
    handle: text('handle'),
    expiresAt: tstz('expires_at').notNull(),
    status: text('status').notNull(),
    createdAt: createdAt(),
    sentAt: tstz('sent_at'),
    userId: uuid('user_id'),
    dedupeKey: text('dedupe_key'),
    bodyHash: text('body_hash'),
    detail: text('detail'),
    failedSends: integer('failed_sends').notNull().default(0),
    nextAttemptAt: tstz('next_attempt_at'),
  },
  (t) => [
    index('mail_outbox_pending_idx').on(t.createdAt),
    uniqueIndex('mail_outbox_dedupe_key_uq').on(t.dedupeKey),
  ],
);

export const passwordResetProofs = identity.table(
  'password_reset_proofs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    expiresAt: tstz('expires_at').notNull(),
    consumedAt: tstz('consumed_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('password_reset_proofs_code_hash_idx').on(t.codeHash), index('password_reset_proofs_user_open_idx').on(t.userId)],
);

export const emailConfirmationProofs = identity.table(
  'email_confirmation_proofs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    emailHash: text('email_hash').notNull(),
    expiresAt: tstz('expires_at').notNull(),
    consumedAt: tstz('consumed_at'),
    createdAt: createdAt(),
    pinHash: text('pin_hash'),
    pinAttempts: integer('pin_attempts').notNull().default(0),
  },
  (t) => [
    uniqueIndex('email_confirmation_proofs_code_hash_idx').on(t.codeHash),
    index('email_confirmation_proofs_user_open_idx').on(t.userId),
  ],
);

export const emailConfirmationAttempts = identity.table(
  'email_confirmation_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('email_confirmation_attempts_user_created_idx').on(t.userId, t.createdAt)],
);

export const mailSourceAttempts = identity.table(
  'mail_source_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    door: text('door').notNull(),
    sourceHash: text('source_hash').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('mail_source_attempts_door_source_created_idx').on(t.door, t.sourceHash, t.createdAt)],
);

export const emailConfirmationAudit = identity.table(
  'email_confirmation_audit',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    reason: text('reason').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [index('email_confirmation_audit_user_idx').on(t.userId, t.createdAt)],
);

export const apiKeys = identity.table(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    keyHash: text('key_hash').notNull(),
    keyPrefix: text('key_prefix').notNull(),
    scopes: text('scopes').array().notNull(),
    domainWhitelist: text('domain_whitelist').array().notNull().default([]),
    ipAllowlist: text('ip_allowlist').array().notNull().default([]),
    accountId: uuid('account_id'),
    productScopes: text('product_scopes').array().notNull().default([]),
    mode: text('mode').notNull().default('live'),
    requireSignature: boolean('require_signature').notNull().default(false),
    requireNonEmptyIpAllowlist: boolean('require_non_empty_ip_allowlist').notNull().default(false),
    requestSigningSecret: text('request_signing_secret'),
    lastUsedAt: tstz('last_used_at'),
    expiresAt: tstz('expires_at'),
    revoked: boolean('revoked').notNull().default(false),
    revokedAt: tstz('revoked_at'),
    revokedCause: text('revoked_cause'),
    revokeReason: text('revoke_reason'),
    rateRefillPerMinuteGranted: integer('rate_refill_per_minute_granted'),
    rotatedFrom: uuid('rotated_from'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('api_keys_hash_idx').on(t.keyHash), index('api_keys_user_idx').on(t.userId, t.revoked)],
);

export const subAccounts = identity.table(
  'sub_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    parentUserId: uuid('parent_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    purpose: text('purpose'),
    revoked: boolean('revoked').notNull().default(false),
    frozen: integer('frozen').notNull().default(0),
    kind: text('kind').notNull().default('standard'),
    nickname: text('nickname'),
    createdAt: createdAt(),
  },
  (t) => [index('sub_accounts_parent_idx').on(t.parentUserId), index('sub_accounts_parent_revoked_idx').on(t.parentUserId, t.revoked)],
);

/**
 * Drop 0 tease waitlist — email capture + FIFO referral queue.
 * Not the affiliate tree (`referral_edges`). No rewards column on purpose.
 */
export const waitlistEntries = identity.table(
  'waitlist_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: citext('email').notNull(),
    referralCode: text('referral_code').notNull(),
    referredBy: text('referred_by'),
    position: bigserial('position', { mode: 'number' }).notNull(),
    referredCount: integer('referred_count').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('waitlist_entries_email_idx').on(t.email),
    uniqueIndex('waitlist_entries_code_idx').on(t.referralCode),
    uniqueIndex('waitlist_entries_position_idx').on(t.position),
    index('waitlist_entries_referred_by_idx').on(t.referredBy),
  ],
);

export const organizations = identity.table(
  'organizations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('organizations_created_by_idx').on(t.createdBy)],
);

export const actionApprovals = identity.table(
  'action_approvals',
  {
    approvalId: text('approval_id').primaryKey(),
    actionType: text('action_type').notNull(),
    targetService: text('target_service').notNull(),
    targetId: text('target_id').notNull(),
    expectedVersion: text('expected_version').notNull(),
    payloadHash: text('payload_hash').notNull(),
    requesterId: text('requester_id').notNull(),
    approverId: text('approver_id'),
    policyVersion: text('policy_version').notNull(),
    operationId: text('operation_id').notNull(),
    status: text('status').notNull(),
    createdAt: tstz('created_at').notNull(),
    expiresAt: tstz('expires_at').notNull(),
    approvedAt: tstz('approved_at'),
    consumedAt: tstz('consumed_at'),
    kind: text('kind').notNull().default('four_eyes'),
    sessionId: text('session_id'),
    consumedByService: text('consumed_by_service'),
    consumedByPrincipal: text('consumed_by_principal'),
    consumedRequestId: text('consumed_request_id'),
    approvalsRequired: integer('approvals_required'),
    approvalsGiven: integer('approvals_given').notNull().default(0),
    policyHash: text('policy_hash'),
  },
  (t) => [
    uniqueIndex('action_approvals_operation_idx').on(t.operationId),
    index('action_approvals_status_exp_idx').on(t.status, t.expiresAt),
  ],
);

export const actionApprovalVotes = identity.table(
  'action_approval_votes',
  {
    approvalId: text('approval_id')
      .notNull()
      .references(() => actionApprovals.approvalId),
    approverId: text('approver_id').notNull(),
    approvedAt: tstz('approved_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.approvalId, t.approverId] })],
);

export const organizationMembers = identity.table(
  'organization_members',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('organization_members_pk').on(t.orgId, t.userId), index('organization_members_user_idx').on(t.userId)],
);

export const organizationMemberInvites = identity.table(
  'organization_member_invites',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    invitedBy: uuid('invited_by')
      .notNull()
      .references(() => users.id),
    secondApproverId: uuid('second_approver_id').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('organization_member_invites_pk').on(t.orgId, t.userId), index('organization_member_invites_user_idx').on(t.userId)],
);

export const accountTierAssignments = identity.table('account_tier_assignments', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id),
  tierId: text('tier_id').notNull(),
  version: bigint('version', { mode: 'bigint' }).notNull(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
});

export const accountClosures = identity.table('account_closures', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  status: text('status').notNull(),
  requestedAt: tstz('requested_at').notNull(),
  effectiveAt: tstz('effective_at').notNull(),
  finalizedAt: tstz('finalized_at'),
  blockers: jsonb('blockers').notNull(),
  clientRequestId: text('client_request_id').notNull(),
});

export const customerDetails = identity.table('customer_details', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  version: bigint('version', { mode: 'bigint' }).notNull(),
  ciphertext: bytea('ciphertext').notNull(),
  nonce: bytea('nonce').notNull(),
  keyId: text('key_id').notNull().default('v1'),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by').notNull(),
});

export const customerDetailReviews = identity.table('customer_detail_reviews', {
  reviewId: uuid('review_id').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  fields: text('fields').array().notNull(),
  ciphertext: bytea('ciphertext').notNull(),
  nonce: bytea('nonce').notNull(),
  keyId: text('key_id').notNull().default('v1'),
  documentIds: uuid('document_ids').array().notNull(),
  reason: text('reason').notNull(),
  requestedBy: uuid('requested_by').notNull(),
  requestedAt: tstz('requested_at').notNull(),
  decidedBy: uuid('decided_by'),
  decidedAt: tstz('decided_at'),
  decisionNote: text('decision_note'),
});

export const customerDetailEvents = identity.table('customer_detail_events', {
  auditId: uuid('audit_id').primaryKey(),
  requestId: uuid('request_id').notNull(),
  actorId: uuid('actor_id'),
  userId: uuid('user_id').notNull(),
  fingerprint: text('fingerprint').notNull(),
  result: jsonb('result').notNull(),
  stored: boolean('stored').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

/**
 * A customer's temporary override of one rail's limit figures for one asset (J-ops-console-04 #12), one row per rail and
 * asset, replaced on each set. The base limits stay with the service that enforces them; the migration owns the CHECKs.
 */
export const accountLimitOverrides = identity.table(
  'account_limit_overrides',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    rail: text('rail').notNull(),
    assetId: text('asset_id').notNull(),
    version: bigint('version', { mode: 'bigint' }).notNull(),
    perTx: text('per_tx'),
    rolling24h: text('rolling_24h'),
    expiresAt: tstz('expires_at').notNull(),
    setBy: uuid('set_by').notNull(),
    approvedBy: uuid('approved_by'),
    approvalId: text('approval_id'),
    setAt: tstz('set_at').notNull(),
    reason: text('reason').notNull(),
    clearedBy: uuid('cleared_by'),
    clearedAt: tstz('cleared_at'),
  },
  (t) => [primaryKey({ columns: [t.userId, t.rail, t.assetId] })],
);

export const accountLimitEvents = identity.table('account_limit_events', {
  auditId: uuid('audit_id').primaryKey(),
  requestId: uuid('request_id').notNull(),
  actorId: uuid('actor_id'),
  userId: uuid('user_id').notNull(),
  fingerprint: text('fingerprint').notNull(),
  result: jsonb('result').notNull(),
  stored: boolean('stored').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
});

export const schema = {
  users,
  accountLimitOverrides,
  accountLimitEvents,
  accountClosures,
  customerDetails,
  customerDetailReviews,
  customerDetailEvents,
  profiles,
  blueprintLifecycle,
  kycRecords,
  rankState,
  xpEvents,
  rankThresholds,
  sessions,
  passwordResetProofs,
  authFlows,
  mailOutbox,
  emailConfirmationProofs,
  emailConfirmationAttempts,
  emailConfirmationAudit,
  apiKeys,
  subAccounts,
  waitlistEntries,
  organizations,
  organizationMembers,
  organizationMemberInvites,
  actionApprovals,
  actionApprovalVotes,
};
