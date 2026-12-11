import { desc, sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { amount, createdAt, tstz, updatedAt } from '@intafaced/db';

export const pay = pgSchema('pay');

export const merchantModeEnum = pay.enum('merchant_mode', ['gateway', 'psp', 'payfac']);

export const kybStatusEnum = pay.enum('kyb_status', ['none', 'pending', 'approved', 'rejected']);

export const merchantStatusEnum = pay.enum('merchant_status', ['pending', 'active', 'suspended', 'closed']);

export const paymentStatusEnum = pay.enum('payment_status', [
  'created',
  'authorized',
  'captured',
  'settled',
  'refunded',
  'disputed',
  'failed',
]);

export const settlementStatusEnum = pay.enum('settlement_status', ['pending', 'posted', 'paid_out', 'failed']);

export const merchants = pay.table(
  'merchants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull(),
    kybStatus: kybStatusEnum('kyb_status').notNull().default('none'),
    tier: integer('tier').notNull().default(0),
    mode: merchantModeEnum('mode').notNull().default('gateway'),
    pricing: jsonb('pricing').notNull().default({}),
    settlementPrefs: jsonb('settlement_prefs').notNull().default({}),
    status: merchantStatusEnum('status').notNull().default('pending'),
    operationsControlVersion: bigint('operations_control_version', { mode: 'bigint' }).notNull().default(0n),
    operationsRestricted: boolean('operations_restricted').notNull().default(false),
    operationsRestoreStatus: merchantStatusEnum('operations_restore_status'),
    kybRef: text('kyb_ref'),
    parentMerchantId: uuid('parent_merchant_id'),
    settlingParty: text('settling_party').notNull().default('self'),
    displayName: text('display_name'),
    legalName: text('legal_name'),
    requireMfa: boolean('require_mfa'),
    requireMfaRevision: integer('require_mfa_revision').notNull().default(0),
    requireMfaChangedBy: uuid('require_mfa_changed_by'),
    requireMfaChangedAt: tstz('require_mfa_changed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('merchants_user_idx').on(t.userId),
    index('merchants_status_idx').on(t.status),
    index('merchants_parent_idx').on(t.parentMerchantId),
  ],
);

/**
 * WHO MAY ACT ON WHOSE BEHALF INSIDE ONE PAYFAC TREE (§6.1).
 *
 * An APPEND-ONLY JOURNAL, not a mutable grant table: the effective permission is
 * the latest row for a `(grantee, subject, area)` triple, and a revoke is a new
 * row. The same rule `payment_events` and `merchant_status_events` follow, and
 * for the same reason — "who could refund this sub-merchant's payments on the
 * 3rd" is argued from in a dispute, and an editable answer is not evidence.
 *
 * `area` is text rather than a pg enum on purpose. The tracker title claims
 * "14 permission areas" and nobody ever wrote them down (see `submerchants.ts`);
 * an enum would freeze an unsettled list into a migration against a live table.
 */
export const merchantPermissionEvents = pay.table(
  'merchant_permission_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    granteeMerchantId: uuid('grantee_merchant_id')
      .notNull()
      .references(() => merchants.id),
    subjectMerchantId: uuid('subject_merchant_id')
      .notNull()
      .references(() => merchants.id),
    area: text('area').notNull(),
    action: text('action').notNull(),
    reason: text('reason').notNull(),
    actorId: text('actor_id').notNull(),
    actorMerchantId: uuid('actor_merchant_id')
      .notNull()
      .references(() => merchants.id),
    actorScope: text('actor_scope').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('merchant_permission_events_seq_idx').on(t.seq),
    index('merchant_permission_events_triple_idx').on(t.granteeMerchantId, t.subjectMerchantId, t.area, t.seq),
    index('merchant_permission_events_subject_idx').on(t.subjectMerchantId, t.seq),
  ],
);

export const paymentProfiles = pay.table(
  'payment_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    checkoutConfig: jsonb('checkout_config').notNull().default({}),
    feeRouting: jsonb('fee_routing').notNull().default({}),
    domains: text('domains').array().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index('payment_profiles_merchant_idx').on(t.merchantId)],
);

export const payments = pay.table(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    profileId: uuid('profile_id').references(() => paymentProfiles.id),
    amount: amount('amount').notNull(),
    currency: text('currency').notNull(),
    method: text('method').notNull(),
    railAdapter: text('rail_adapter').notNull(),
    railRef: text('rail_ref'),
    status: paymentStatusEnum('status').notNull().default('created'),
    riskScore: integer('risk_score'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('payments_merchant_status_idx').on(t.merchantId, t.status),
    uniqueIndex('payments_rail_ref_idx').on(t.railAdapter, t.railRef),
    index('payments_merchant_created_idx').on(t.merchantId, t.createdAt),
    index('payments_merchant_list_idx').on(t.merchantId, desc(t.createdAt), desc(t.id)),
  ],
);

export const paymentEvents = pay.table(
  'payment_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    event: text('event').notNull(),
    payload: jsonb('payload').notNull().default({}),
    railEventId: text('rail_event_id'),
    ts: tstz('ts').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payment_events_seq_idx').on(t.seq),
    index('payment_events_payment_idx').on(t.paymentId, t.seq),
    index('payment_events_kind_idx').on(t.paymentId, t.event),
    index('payment_events_settlement_included_idx')
      .on(sql`(payload->>'settlementId')`)
      .where(sql`${t.event} = 'settlement.included'`),
  ],
);

/**
 * A settlement window (§6.1).
 *
 * `asset_id` is not in §6.1's sketch, and it must be: `gross`, `fees` and `net`
 * are meaningless without saying what they are denominated in, and a merchant
 * taking USDT and BTC on the same day has two settlements, not one.
 *
 * There is no `ledger_tx_id` column on purpose — the link to the ledger is the
 * business key `settlement:<merchant>:<window>:<asset>`, derivable from this
 * row, so the two can never drift apart by one being updated and not the other.
 */
export const settlements = pay.table(
  'settlements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    window: text('window').notNull(),
    assetId: text('asset_id').notNull(),
    gross: amount('gross').notNull(),
    fees: amount('fees').notNull(),
    net: amount('net').notNull(),
    payoutMethod: text('payout_method'),
    payoutRef: text('payout_ref'),
    payoutAttempts: integer('payout_attempts').notNull().default(0),
    status: settlementStatusEnum('status').notNull().default('pending'),
    sentAt: tstz('sent_at'),
    settledAt: tstz('settled_at'),
    failedAt: tstz('failed_at'),
    failureCode: text('failure_code'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('settlements_window_idx').on(t.merchantId, t.window, t.assetId),
    index('settlements_status_idx').on(t.status),
    index('settlements_merchant_list_idx').on(t.merchantId, desc(t.createdAt), desc(t.id)),
  ],
);

export const depositStatusEnum = pay.enum('deposit_status', ['pending', 'credited']);

export const deposits = pay.table(
  'deposits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull(),
    assetId: text('asset_id').notNull(),
    amount: amount('amount').notNull(),
    rail: text('rail').notNull(),
    railRef: text('rail_ref').notNull(),
    creditedBy: text('credited_by').notNull(),
    status: depositStatusEnum('status').notNull().default('pending'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('deposits_rail_ref_idx').on(t.rail, t.railRef),
    index('deposits_user_idx').on(t.userId, t.createdAt),
    index('deposits_status_idx').on(t.status),
  ],
);

export const withdrawalStatusEnum = pay.enum('withdrawal_status', ['pending', 'held', 'sent', 'failed']);

export const withdrawals = pay.table(
  'withdrawals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull(),
    assetId: text('asset_id').notNull(),
    amount: amount('amount').notNull(),
    rail: text('rail').notNull(),
    destination: jsonb('destination').notNull(),
    clientRef: text('client_ref').notNull(),
    railRef: text('rail_ref'),
    attempts: integer('attempts').notNull().default(0),
    failureCode: text('failure_code'),
    status: withdrawalStatusEnum('status').notNull().default('pending'),
    dispatchJournaled: boolean('dispatch_journaled'),
    holdAttemptedAt: tstz('hold_attempted_at'),
    networkId: text('network_id'),
    quoteRef: text('quote_ref'),
    fee: amount('fee'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('withdrawals_client_ref_idx').on(t.userId, t.clientRef),
    index('withdrawals_user_idx').on(t.userId, t.createdAt),
    index('withdrawals_status_idx').on(t.status),
  ],
);

export const paymentLinks = pay.table(
  'payment_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    profileId: uuid('profile_id').references(() => paymentProfiles.id),
    tokenHash: text('token_hash').notNull(),
    tokenPrefix: text('token_prefix').notNull(),
    checkoutToken: text('checkout_token'),
    label: text('label').notNull(),
    amount: amount('amount'),
    currency: text('currency'),
    active: boolean('active').notNull().default(true),
    maxUses: integer('max_uses'),
    /**
     * Completed payments against this link.
     *
     * Advisory under concurrency, on purpose. It is checked at session open,
     * where nothing has moved yet; it is NEVER allowed to refuse the booking of
     * money that has already arrived, which is the same rule that stops a
     * deposit being refused at the boundary.
     */
    uses: integer('uses').notNull().default(0),
    expiresAt: tstz('expires_at'),
    inactiveMessage: text('inactive_message'),
    confirmationMessage: text('confirmation_message'),
    confirmationUrl: text('confirmation_url'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('payment_links_token_hash_idx').on(t.tokenHash),
    uniqueIndex('payment_links_checkout_token_uq')
      .on(t.checkoutToken)
      .where(sql`${t.checkoutToken} IS NOT NULL`),
    index('payment_links_merchant_idx').on(t.merchantId),
  ],
);

export const paymentLinkCreateIdempotency = pay.table(
  'payment_link_create_idempotency',
  {
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    idempotencyKey: text('idempotency_key').notNull(),
    requestFingerprint: text('request_fingerprint').notNull(),
    linkId: uuid('link_id').references(() => paymentLinks.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ name: 'payment_link_create_idempotency_pkey', columns: [t.merchantId, t.idempotencyKey] })],
);

export const checkoutSessionStatusEnum = pay.enum('checkout_session_status', ['open', 'completed', 'expired', 'cancelled']);

export const checkoutSessions = pay.table(
  'checkout_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    linkId: uuid('link_id')
      .notNull()
      .references(() => paymentLinks.id),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    paymentId: uuid('payment_id').references(() => payments.id),
    tokenHash: text('token_hash').notNull(),
    tokenPrefix: text('token_prefix').notNull(),
    amount: amount('amount').notNull(),
    currency: text('currency').notNull(),
    railAdapter: text('rail_adapter').notNull(),
    instruction: jsonb('instruction').notNull().default({}),
    status: checkoutSessionStatusEnum('status').notNull().default('open'),
    expiresAt: tstz('expires_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('checkout_sessions_token_hash_idx').on(t.tokenHash),
    uniqueIndex('checkout_sessions_payment_idx').on(t.paymentId),
    index('checkout_sessions_link_status_idx').on(t.linkId, t.status),
    index('checkout_sessions_expiry_idx').on(t.status, t.expiresAt),
  ],
);

export const cryptoBroadcasts = pay.table('crypto_broadcasts', {
  idempotencyKey: text('idempotency_key').primaryKey(),
  txHash: text('tx_hash').notNull(),
  signedRaw: text('signed_raw'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const cryptoDepositAddresses = pay.table(
  'crypto_deposit_addresses',
  {
    chainId: integer('chain_id').notNull(),
    paymentId: text('payment_id').notNull(),
    assetId: text('asset_id').notNull(),
    address: text('address'),
    derivationIndex: text('derivation_index'),
    derivationPath: text('derivation_path'),
    status: text('status').notNull(),
    origin: text('origin').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ name: 'crypto_deposit_addresses_pkey', columns: [t.chainId, t.paymentId, t.assetId] })],
);

export const chainWatcherCursors = pay.table('chain_watcher_cursors', {
  watcherId: text('watcher_id').primaryKey(),
  lastBlock: text('last_block').notNull(),
  lastTxHash: text('last_tx_hash').notNull(),
  lastLogIndex: integer('last_log_index').notNull(),
  updatedAt: updatedAt(),
});

export const chainWatcherDeadLetters = pay.table('chain_watcher_dead_letters', {
  deliveryId: text('delivery_id').primaryKey(),
  watcherId: text('watcher_id').notNull(),
  address: text('address').notNull(),
  txHash: text('tx_hash').notNull(),
  logIndex: integer('log_index').notNull(),
  blockNumber: text('block_number').notNull(),
  attempts: integer('attempts').notNull(),
  lastStatus: integer('last_status'),
  lastError: text('last_error'),
  deadLetteredAt: tstz('dead_lettered_at').notNull().defaultNow(),
});

export const restIdempotency = pay.table(
  'rest_idempotency',
  {
    ownerId: text('owner_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestFingerprint: text('request_fingerprint').notNull(),
    statusCode: integer('status_code').notNull().default(0),
    responseBody: jsonb('response_body'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ name: 'rest_idempotency_pkey', columns: [t.ownerId, t.idempotencyKey] })],
);

export const merchantWebhookEndpoints = pay.table(
  'merchant_webhook_endpoints',
  {
    id: uuid('id').primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    url: text('url').notNull(),
    secretHash: text('secret_hash').notNull(),
    signingSecret: text('signing_secret').notNull(),
    status: text('status').notNull().default('active'),
    disabledReason: text('disabled_reason'),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('merchant_webhook_endpoints_merchant_idx').on(t.merchantId)],
);

export const merchantWebhookDeliveries = pay.table(
  'merchant_webhook_deliveries',
  {
    id: uuid('id').primaryKey(),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => merchantWebhookEndpoints.id),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: tstz('next_attempt_at').notNull().defaultNow(),
    lastStatusCode: integer('last_status_code'),
    lastError: text('last_error'),
    createdAt: createdAt(),
    deliveredAt: tstz('delivered_at'),
  },
  (t) => [
    uniqueIndex('merchant_webhook_deliveries_endpoint_event_uq').on(t.endpointId, t.eventId),
    index('merchant_webhook_deliveries_due_idx').on(t.status, t.nextAttemptAt),
    index('merchant_webhook_deliveries_merchant_idx').on(t.merchantId, t.createdAt),
  ],
);

export const subscriptionCadenceEnum = pay.enum('subscription_cadence', ['daily', 'weekly', 'monthly']);
export const mandateStatusEnum = pay.enum('mandate_status', ['active', 'cancelled', 'expired']);
export const subscriptionStatusEnum = pay.enum('subscription_status', ['active', 'paused', 'cancelled', 'completed']);
export const subscriptionExecutionStatusEnum = pay.enum('subscription_execution_status', [
  'pending',
  'settled',
  'rejected',
  'skipped',
  'invoiced',
]);

export const subscriptionMandates = pay.table(
  'subscription_mandates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    customerId: text('customer_id').notNull(),
    assetId: text('asset_id').notNull(),
    amount: amount('amount').notNull(),
    ceiling: amount('ceiling'),
    cadence: subscriptionCadenceEnum('cadence').notNull(),
    startsAt: tstz('starts_at').notNull(),
    endsAt: tstz('ends_at'),
    railAdapter: text('rail_adapter'),
    railMandateRef: text('rail_mandate_ref'),
    status: mandateStatusEnum('status').notNull().default('active'),
    cancelledAt: tstz('cancelled_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('subscription_mandates_merchant_idx').on(t.merchantId), index('subscription_mandates_customer_idx').on(t.customerId)],
);

export const subscriptions = pay.table(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mandateId: uuid('mandate_id')
      .notNull()
      .references(() => subscriptionMandates.id),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    customerId: text('customer_id').notNull(),
    nextRunAt: tstz('next_run_at').notNull(),
    status: subscriptionStatusEnum('status').notNull().default('active'),
    cancelledAt: tstz('cancelled_at'),
    path: text('path').notNull().default('crypto_invoice'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('subscriptions_due_idx').on(t.status, t.nextRunAt),
    index('subscriptions_merchant_idx').on(t.merchantId),
    index('subscriptions_mandate_idx').on(t.mandateId),
    uniqueIndex('subscriptions_one_open_per_mandate_uq')
      .on(t.mandateId)
      .where(sql`${t.status} in ('active', 'paused')`),
  ],
);

export const subscriptionCreateIdempotency = pay.table(
  'subscription_create_idempotency',
  {
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    idempotencyKey: text('idempotency_key').notNull(),
    requestFingerprint: text('request_fingerprint').notNull(),
    subscriptionId: uuid('subscription_id').references(() => subscriptions.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ name: 'subscription_create_idempotency_pkey', columns: [t.merchantId, t.idempotencyKey] })],
);

export const subscriptionExecutions = pay.table(
  'subscription_executions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => subscriptions.id),
    occurrence: integer('occurrence').notNull(),
    amount: amount('amount').notNull(),
    status: subscriptionExecutionStatusEnum('status').notNull().default('pending'),
    paymentId: uuid('payment_id').references(() => payments.id),
    ledgerTxId: text('ledger_tx_id'),
    rejectionCode: text('rejection_code'),
    attemptedAt: tstz('attempted_at').notNull().defaultNow(),
    settledAt: tstz('settled_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('subscription_executions_occurrence_idx').on(t.subscriptionId, t.occurrence),
    index('subscription_executions_status_idx').on(t.status),
  ],
);

export const merchantPayoutDestinations = pay.table(
  'merchant_payout_destinations',
  {
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    railId: text('rail_id').notNull(),
    kind: text('kind').notNull(),
    ref: text('ref').notNull(),
    verified: boolean('verified').notNull().default(false),
    verifiedAt: tstz('verified_at'),
    pendingKind: text('pending_kind'),
    pendingRef: text('pending_ref'),
    pendingActivatesAt: tstz('pending_activates_at'),
    activatesAt: tstz('activates_at'),
    id: uuid('id').notNull().defaultRandom(),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'merchant_payout_destinations_pkey', columns: [t.merchantId, t.railId] }),
    uniqueIndex('merchant_payout_destinations_id_idx').on(t.id),
    uniqueIndex('merchant_payout_destinations_one_default_idx')
      .on(t.merchantId)
      .where(sql`${t.isDefault}`),
  ],
);

const evidenceBytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export const disputeResponseDeadlines = pay.table(
  'dispute_response_deadlines',
  {
    merchantId: uuid('merchant_id').notNull(),
    disputeId: text('dispute_id').notNull(),
    responseDueAt: tstz('response_due_at'),
    railEventId: text('rail_event_id').notNull(),
    recordedAt: tstz('recorded_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'dispute_response_deadlines_pkey', columns: [t.merchantId, t.disputeId] })],
);

export const disputeCases = pay.table(
  'dispute_cases',
  {
    disputeId: text('dispute_id').primaryKey(),
    paymentId: text('payment_id').notNull(),
    merchantId: uuid('merchant_id').notNull(),
    amount: text('amount').notNull(),
    assetId: text('asset_id').notNull(),
    reasonCode: text('reason_code'),
    status: text('status').notNull(),
    openedAt: tstz('opened_at').notNull(),
    updatedAt: tstz('updated_at').notNull(),
    contestedAt: tstz('contested_at'),
    closedAt: tstz('closed_at'),
    paymentMarkedDisputed: boolean('payment_marked_disputed').notNull(),
    ledgerWire: text('ledger_wire').notNull(),
    ledgerTxId: text('ledger_tx_id'),
    ledgerRefuse: jsonb('ledger_refuse'),
  },
  (t) => [index('dispute_cases_merchant_idx').on(t.merchantId, t.openedAt, t.disputeId)],
);

export const disputeCaseRailEvents = pay.table(
  'dispute_case_rail_events',
  {
    railEventId: text('rail_event_id').primaryKey(),
    disputeId: text('dispute_id').notNull(),
    outcome: text('outcome').notNull(),
    appliedAt: tstz('applied_at').notNull().defaultNow(),
  },
  (t) => [index('dispute_case_rail_events_dispute_idx').on(t.disputeId, t.appliedAt)],
);

export const merchantDisputeEvidenceContent = pay.table('merchant_dispute_evidence_content', {
  evidenceId: uuid('evidence_id').primaryKey(),
  merchantId: uuid('merchant_id').notNull(),
  content: evidenceBytea('content').notNull(),
  storedAt: tstz('stored_at').notNull().defaultNow(),
});

export const merchantInvoices = pay.table(
  'merchant_invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id').notNull(),
    status: text('status').notNull(),
    assetId: text('asset_id').notNull(),
    amount: amount('amount').notNull(),
    customerRef: text('customer_ref'),
    customerEmail: text('customer_email'),
    description: text('description'),
    dueAt: tstz('due_at'),
    paymentLinkId: uuid('payment_link_id'),
    paymentId: uuid('payment_id'),
    sentAt: tstz('sent_at'),
    voidedAt: tstz('voided_at'),
    paidAt: tstz('paid_at'),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('merchant_invoices_list_idx').on(t.merchantId, t.createdAt, t.id)],
);

export const merchantInvoiceLines = pay.table(
  'merchant_invoice_lines',
  {
    invoiceId: uuid('invoice_id').notNull(),
    lineNo: integer('line_no').notNull(),
    description: text('description').notNull(),
    quantity: amount('quantity').notNull(),
    unitAmount: amount('unit_amount').notNull(),
    lineAmount: amount('line_amount').notNull(),
    kind: text('kind').notNull().default('charge'),
  },
  (t) => [primaryKey({ name: 'merchant_invoice_lines_pkey', columns: [t.invoiceId, t.lineNo] })],
);

export const fraudReviewCases = pay.table(
  'fraud_review_cases',
  {
    id: text('id').primaryKey(),
    merchantId: text('merchant_id').notNull(),
    paymentRef: text('payment_ref'),
    amount: amount('amount').notNull(),
    assetId: text('asset_id').notNull(),
    status: text('status').notNull(),
    reason: text('reason').notNull(),
    reasons: jsonb('reasons').notNull(),
    source: text('source').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: tstz('created_at').notNull(),
    claimedBy: text('claimed_by'),
    claimedAt: tstz('claimed_at'),
    decidedBy: text('decided_by'),
    decidedAt: tstz('decided_at'),
    resolutionNote: text('resolution_note'),
  },
  (t) => [
    uniqueIndex('fraud_review_cases_source_payment_ref_uidx')
      .on(t.source, t.paymentRef)
      .where(sql`${t.paymentRef} is not null`),
    index('fraud_review_cases_open_idx')
      .on(t.createdAt, t.id)
      .where(sql`${t.status} in ('open', 'claimed')`),
  ],
);

export const fraudReviewDecisions = pay.table('fraud_review_decisions', {
  decisionId: bigserial('decision_id', { mode: 'number' }).primaryKey(),
  caseId: text('case_id').notNull(),
  effect: text('effect').notNull(),
  actorId: text('actor_id').notNull(),
  note: text('note'),
  decidedAt: tstz('decided_at').notNull(),
});

export const screeningCases = pay.table(
  'screening_cases',
  {
    subjectKind: text('subject_kind').notNull(),
    subjectKey: text('subject_key').notNull(),
    status: text('status').notNull(),
    factors: jsonb('factors').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ name: 'screening_cases_pkey', columns: [t.subjectKind, t.subjectKey] })],
);

export const merchantInvoiceActions = pay.table(
  'merchant_invoice_actions',
  {
    merchantId: uuid('merchant_id').notNull(),
    requestId: uuid('request_id').notNull(),
    invoiceId: uuid('invoice_id').notNull(),
    action: text('action').notNull(),
    fingerprint: text('fingerprint').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: 'merchant_invoice_actions_pkey', columns: [t.merchantId, t.requestId] })],
);

export const merchantStatementLeases = pay.table('merchant_statement_leases', {
  merchantId: uuid('merchant_id')
    .primaryKey()
    .references(() => merchants.id, { onDelete: 'cascade' }),
  leaseId: uuid('lease_id').notNull(),
  expiresAt: tstz('expires_at').notNull(),
});

export const schema = {
  merchants,
  merchantPayoutDestinations,
  merchantStatementLeases,
  merchantPermissionEvents,
  paymentProfiles,
  paymentLinks,
  paymentLinkCreateIdempotency,
  checkoutSessions,
  payments,
  paymentEvents,
  settlements,
  deposits,
  withdrawals,
  cryptoBroadcasts,
  restIdempotency,
  merchantWebhookEndpoints,
  merchantWebhookDeliveries,
  subscriptionMandates,
  subscriptions,
  subscriptionCreateIdempotency,
  subscriptionExecutions,
  disputeResponseDeadlines,
  disputeCases,
  disputeCaseRailEvents,
  merchantDisputeEvidenceContent,
  merchantInvoices,
  merchantInvoiceLines,
  merchantInvoiceActions,
  fraudReviewCases,
  fraudReviewDecisions,
  screeningCases,
};
