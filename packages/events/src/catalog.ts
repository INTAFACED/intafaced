import { z } from 'zod';
import type { ModuleId } from '@intafaced/config';
import { subject, type Verb } from './subject.js';

export interface EventDef<TSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  readonly subject: string;
  readonly service: ModuleId;
  readonly entity: string;
  readonly verb: Verb;
  readonly version: number;
  readonly schema: TSchema;
  readonly description: string;
}

function defineEvent<TSchema extends z.ZodTypeAny>(
  service: ModuleId,
  entity: string,
  verb: Verb,
  version: number,
  schema: TSchema,
  description: string,
): EventDef<TSchema> {
  return { subject: subject(service, entity, verb), service, entity, verb, version, schema, description };
}

export const amountSchema = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amount must be a decimal string (max 18dp)');
export const signedAmountSchema = z.string().regex(/^-?\d+(\.\d{1,18})?$/, 'signed amount must be a decimal string (max 18dp)');
export const assetIdSchema = z.string().min(1).max(16);
export const userIdSchema = z.string().guid();
export const engineFillIdSchema = z.string().guid();

export const engineOrderIdSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(:(tp|sl))?$/, {
    message: 'must be an order uuid, optionally suffixed :tp or :sl',
  });

export const xpEarned = defineEvent(
  'identity',
  'xp',
  'earned',
  1,
  z.object({
    userId: userIdSchema,
    sourceModule: z.string(),
    action: z.string(),
    xpDelta: z.number().int(),
    meta: z.record(z.string(), z.unknown()).optional(),
  }),
  'A module awarded XP. svc-identity is the only consumer that writes rank_state.',
);

export const rankUpdated = defineEvent(
  'identity',
  'rank',
  'updated',
  1,
  z.object({
    userId: userIdSchema,
    rank: z.number().int().min(0),
    previousRank: z.number().int().min(0),
    xp: z.string(),
  }),
  'Rank recalculated. Consumers invalidate their cached perks.',
);

export const userCreated = defineEvent(
  'identity',
  'user',
  'created',
  1,
  z.object({ userId: userIdSchema, handle: z.string(), region: z.string().length(2).optional() }),
  'A sovereign account exists.',
);

export const referralCreated = defineEvent(
  'identity',
  'referral',
  'created',
  1,
  z.object({ userId: userIdSchema, referrerId: userIdSchema, attachedAt: z.string().datetime({ offset: true }) }).strict(),
  'A referral edge was recorded: the invitee, their referrer and when. Consumers dedupe on userId.',
);

export const kycApproved = defineEvent(
  'identity',
  'kyc',
  'approved',
  1,
  z.object({
    userId: userIdSchema,
    tier: z.enum(['basic', 'full', 'institutional']),
    jurisdiction: z.string().length(2),
  }),
  'Verification tier granted — limits and module access change on this signal.',
);

const kycCaseIdSchema = z.string().guid();

export const kycSubmitted = defineEvent(
  'identity',
  'kyc',
  'submitted',
  1,
  z.object({
    userId: userIdSchema,
    caseId: kycCaseIdSchema,
    version: z.number().int().min(1),
    previousCaseId: kycCaseIdSchema.nullable(),
    submittedAt: z.string().datetime({ offset: true }),
  }),
  'A KYC case was opened for review. A resubmission after a reject opens a new case linked to the old one.',
);

export const kycRejected = defineEvent(
  'identity',
  'kyc',
  'rejected',
  1,
  z.object({
    userId: userIdSchema,
    caseId: kycCaseIdSchema,
    version: z.number().int().min(1),
    reasonCode: z.string().min(1).max(64),
    rejectedAt: z.string().datetime({ offset: true }),
  }),
  'A KYC case was rejected with a listed reason code. svc-notify sends the reason and a resubmit link (flow kyc_resubmit) where vendor.email is configured.',
);

export const SECURITY_FACTOR_CHANGES = [
  'totp_added',
  'totp_removed',
  'totp_replaced',
  'recovery_codes_renewed',
  'passkey_added',
  'passkey_removed',
  'password_changed',
  'new_device',
  'api_key_revoked',
  'wallet_recovery_started',
  'wallet_recovery_stopped',
  'wallet_recovery_done',
] as const;

export const securityFactorChanged = defineEvent(
  'identity',
  'security_factor',
  'updated',
  1,
  z.object({
    userId: userIdSchema,
    change: z.enum(SECURITY_FACTOR_CHANGES),
    changedAt: z.string().datetime({ offset: true }),
    noticeKey: z.string().min(1).max(128),
  }),
  'A sign-in factor of an account changed. svc-notify writes the security inbox notice (I-signin-sessions-08); svc-identity already mailed the proved address.',
);

const deathNoticePayload = z.object({ userId: userIdSchema, noticeId: z.string().guid(), at: z.string().datetime({ offset: true }) });

export const deathNoticeCreated = defineEvent(
  'identity',
  'death_notice',
  'created',
  1,
  deathNoticePayload,
  'Staff recorded a death notice for an account (RC-identity-02). The account is unchanged until a second person confirms it.',
);

export const deathNoticeConfirmed = defineEvent(
  'identity',
  'death_notice',
  'confirmed',
  1,
  deathNoticePayload,
  'A second person confirmed a death notice (RC-identity-02): the account is frozen and its sessions and API keys revoked. Its balances move only by the recovery keys the owner set (RC-identity-08).',
);

export const selfFreezeApplied = defineEvent(
  'identity',
  'self_freeze',
  'frozen',
  1,
  z.object({
    userId: userIdSchema,
    freezeId: z.string().guid(),
    since: z.string().datetime({ offset: true }),
  }),
  'The owner froze their own account: every agent permission kept for them is revoked and their scheduled agent orders stop (J-wallet-13).',
);

export const supportAccountFrozen = defineEvent(
  'identity',
  'support_account_freeze',
  'frozen',
  1,
  z.object({
    userId: userIdSchema,
    freezeId: z.string().guid(),
    since: z.string().datetime({ offset: true }),
  }),
  "Support froze a customer's account from their request: every agent permission kept for them is revoked and their scheduled agent orders stop (J-support-public-20 #7).",
);

export const staffAccountFrozen = defineEvent(
  'identity',
  'staff_account_freeze',
  'frozen',
  1,
  z.object({
    userId: userIdSchema,
    freezeId: z.string().guid(),
    since: z.string().datetime({ offset: true }),
  }),
  "Staff froze a customer's account on the console: every agent permission kept for them is revoked and their scheduled agent orders stop (J-ops-console-04 #1).",
);

export const ledgerTxPosted = defineEvent(
  'ledger',
  'tx',
  'posted',
  1,
  z.object({
    txId: z.string().guid(),
    module: z.string(),
    reason: z.string(),
    hash: z.string(),
    previousHash: z.string().nullable(),
    entries: z
      .array(
        z.object({
          accountId: z.string().guid(),
          assetId: assetIdSchema,
          direction: z.enum(['debit', 'credit']),
          amount: amountSchema,
        }),
      )
      .min(2),
    postedAt: z.string().datetime({ offset: true }),
  }),
  'A double-entry transaction was committed. THE money event — every value movement in the OS emits exactly one.',
);

export const ledgerReconciliationFailed = defineEvent(
  'ledger',
  'reconciliation',
  'failed',
  1,
  z.object({
    accountId: z.string().guid(),
    assetId: assetIdSchema,
    snapshotBalance: signedAmountSchema,
    replayBalance: signedAmountSchema,
    drift: signedAmountSchema,
    module: z.string(),
  }),
  'Snapshot and entry replay disagree. Pages the operator and freezes the diverging module (§4.2).',
);

export const ledgerReconciliationRunFailed = defineEvent(
  'ledger',
  'reconciliation_run',
  'failed',
  1,
  z.object({
    errorCode: z.string().min(1).max(64),
    phase: z.enum(['start', 'tip', 'proof', 'snapshot', 'tick']),
    consecutiveIncomplete: z.number().int().min(1),
    runId: z.string().nullable(),
  }),
  'A reconciliation run could not finish. Alerts on every incomplete run; posting stays open until a mismatch or N consecutive incompletes.',
);

export const ledgerFreezeUpdated = defineEvent(
  'ledger',
  'freeze',
  'updated',
  1,
  z
    .object({
      frozen: z.boolean(),
      reason: z.string().min(1).nullable(),
      actor: z.string().min(1),
      changedAt: z.string().datetime({ offset: true }),
    })
    .refine((p) => !p.frozen || p.reason !== null, {
      message: 'unexplained freeze is unactionable',
      path: ['reason'],
    }),
  'Ledger posting was frozen or thawed. Durable state, not a process signal — every replica reads the same row (§4.2).',
);

export const buybackExecuted = defineEvent(
  'token',
  'buyback',
  'completed',
  1,
  z.object({
    runId: z.string().guid(),
    tokensBought: amountSchema,
    tokensBurned: amountSchema,
    tokensToRewards: amountSchema,
    revenueWindow: z.object({ from: z.string(), to: z.string() }),
  }),
  'Structural buyback & burn ran. One flywheel across both planes (§17.3).',
);

export const supportTicketResolved = defineEvent(
  'support',
  'ticket',
  'resolved',
  1,
  z.object({
    ticketId: z.string().guid(),
    userId: userIdSchema,
    resolvedAt: z.string().datetime({ offset: true }),
  }),
  'A support request was resolved. The owner can now rate it; svc-notify turns this into the rating request.',
);

export const quantOrderFilled = defineEvent(
  'quant',
  'order',
  'filled',
  1,
  z.object({
    eventId: z.string().min(1).max(300),
    userId: userIdSchema,
    strategyId: z.string().min(1).max(128),
    strategyVersion: z.number().int().positive(),
    runId: z.string().min(1).max(128),
    alertId: z.string().min(1).max(128),
    mode: z.literal('paper'),
    symbol: z.string().min(1).max(64),
    side: z.enum(['buy', 'sell']),
    qty: amountSchema,
    price: amountSchema,
    filledAt: z.string().datetime({ offset: true }),
    message: z.string().min(1).max(600),
    channels: z.array(z.enum(['email', 'sms', 'push'])).max(3),
  }),
  'A paper strategy run filled an order under a fill alert. svc-notify writes one inbox notice per event id.',
);

export const orderFilled = defineEvent(
  'matching',
  'order',
  'filled',
  1,
  z.object({
    marketId: z.string(),
    makerOrderId: engineOrderIdSchema,
    takerOrderId: engineOrderIdSchema,
    price: amountSchema,
    qty: amountSchema,
    sequence: z.number().int(),
    ts: z.string().datetime({ offset: true }),
    makerAccountId: z.string().min(1).optional(),
    takerAccountId: z.string().min(1).optional(),
  }),
  'A match occurred. svc-trade turns this into a tradeFill ledger recipe.',
);

export const orderUpdated = defineEvent(
  'trade',
  'order',
  'updated',
  1,
  z.object({
    orderId: z.string().guid(),
    userId: z.string().guid(),
    marketId: z.string(),
    status: z.enum(['pending', 'open', 'filled', 'cancelled', 'rejected', 'expired']),
    side: z.enum(['buy', 'sell']),
    type: z.enum(['limit', 'market']),
    qty: amountSchema,
    filledQty: amountSchema,
    price: amountSchema.nullable(),
    clientOrderId: z.string().nullable(),
    ts: z.string().datetime({ offset: true }),
  }),
  'svc-trade order row changed — private WS fans this to the owning principal only.',
);

export const fillSettled = defineEvent(
  'trade',
  'fill',
  'settled',
  1,
  z.object({
    fillId: engineFillIdSchema,
    orderId: z.string().guid(),
    userId: z.string().guid(),
    marketId: z.string(),
    side: z.enum(['buy', 'sell']),
    liquidity: z.enum(['maker', 'taker']),
    price: amountSchema,
    qty: amountSchema,
    quoteAmount: amountSchema,
    feeAsset: z.string(),
    feeAmount: amountSchema,
    feeBps: z.number().int(),
    sequence: z.number().int(),
    ts: z.string().datetime({ offset: true }),
  }),
  'svc-trade settled a fill for a user — private WS only.',
);

export const positionUpdated = defineEvent(
  'trade',
  'position',
  'updated',
  1,
  z.object({
    positionId: z.string().guid(),
    userId: userIdSchema,
    marketId: z.string().min(1),
    symbol: z.string().min(1),
    status: z.enum(['open', 'closing', 'closed', 'liquidated']),
    side: z.enum(['long', 'short']),
    contracts: amountSchema,
    entryPrice: amountSchema,
    markPrice: amountSchema.nullable(),
    notional: amountSchema,
    leverage: amountSchema.nullable(),
    collateral: amountSchema.nullable(),
    unrealizedPnl: signedAmountSchema.nullable(),
    realizedPnl: signedAmountSchema.nullable(),
    liquidationPrice: amountSchema.nullable(),
    marginMode: z.enum(['cross', 'isolated']).nullable(),
    fundingPaid: signedAmountSchema,
    closingReason: z.string().nullable().optional(),
    ts: z.string().datetime({ offset: true }),
  }),
  'svc-trade futures position changed — private WS fans this to the owning principal only.',
);

export const venueBalanceChanged = defineEvent(
  'trade',
  'venue_balance',
  'updated',
  1,
  z.object({
    changeId: z.string().min(1).max(400),
    userId: userIdSchema,
    venueId: z.string().min(1),
    owner: z.string().regex(/^0x[0-9a-f]{40}$/),
    subAccount: z.string().nullable(),
    asset: z.string().min(1),
    source: z.enum(['deposit', 'transfer_in', 'trade', 'other']),
    sourceId: z.string().nullable(),
    change: signedAmountSchema,
    total: amountSchema,
    ts: z.string().datetime({ offset: true }),
  }),
  "A person's own venue balance changed — private WS fans this to the owning principal only.",
);

const evmAddressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'must be a 20-byte hex address');
const bytes32Schema = z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'must be 32 bytes of hex');
const weiSchema = z.string().regex(/^\d+$/, 'wei must be a non-negative integer string');

export const protocolAccountCreated = defineEvent(
  'protocol',
  'account',
  'created',
  1,
  z.object({
    chainId: z.number().int().positive(),
    account: evmAddressSchema,
    owner: evmAddressSchema,
    userSalt: bytes32Schema,
    txHash: bytes32Schema,
    userId: userIdSchema.optional(),
  }),
  'A self-custody smart account was deployed. The platform holds no key to it (§17.4).',
);

export const protocolSessionKeyCreated = defineEvent(
  'protocol',
  'session_key',
  'created',
  1,
  z.object({
    chainId: z.number().int().positive(),
    account: evmAddressSchema,
    sessionKey: evmAddressSchema,
    specHash: bytes32Schema,
    validAfter: z.number().int().min(0),
    validUntil: z.number().int().positive(),
    spendLimitWei: weiSchema,
    targets: z.array(evmAddressSchema).min(1),
    selectors: z.array(z.string().regex(/^0x[0-9a-fA-F]{8}$/)).min(1),
    txHash: bytes32Schema,
  }),
  'The account owner granted a scoped, expiring session key. Never carries transfer power (§16.10).',
);

export const protocolSessionKeyCancelled = defineEvent(
  'protocol',
  'session_key',
  'cancelled',
  1,
  z.object({
    chainId: z.number().int().positive(),
    account: evmAddressSchema,
    sessionKey: evmAddressSchema,
    revokedBy: evmAddressSchema,
    txHash: bytes32Schema,
  }),
  'A session key was revoked on chain. Consumers stop routing agent execution through it.',
);

export const PROTECTED_ACCOUNT_WARNINGS = [
  'payment_asked',
  'leave_asked',
  'change_asked',
  'daily_changed',
  'owner_named',
  'owner_overruled',
  'claim_stopped',
  'owner_changed',
  'heir_waits',
  'silence',
  'unfollowed',
  'left_out',
  'own_account',
] as const;

export const protocolProtectedAccountWarned = defineEvent(
  'protocol',
  'protected_account',
  'triggered',
  1,
  z.object({
    userId: userIdSchema,
    chainId: z.number().int().positive(),
    account: evmAddressSchema,
    warning: z.enum(PROTECTED_ACCOUNT_WARNINGS),
    /** They showed the very key that owns it. Absent: it is one they help with or inherit, or nobody could say. */
    own: z.literal(true).optional(),
    /** From when it can happen. Null: it has happened. */
    from: z.string().datetime({ offset: true }).nullable(),
    warningKey: z.string().min(1).max(256),
  }),
  'Something is under way on a protected account that this person follows. Read from the chain: nothing here can cause or stop it. Consumers dedupe on (warningKey).',
);

export const agentActionCompleted = defineEvent(
  'agents',
  'action',
  'completed',
  1,
  z.object({
    sessionId: z.string().guid(),
    userId: userIdSchema,
    agentId: z.string(),
    sequence: z.number().int().min(0),
    kind: z.enum(['session_open', 'session_close', 'completion', 'embedding', 'tool_call', 'usage_settlement']),
    task: z.string().nullable(),
    tool: z.string().nullable(),
    inputTokens: z.number().int().min(0),
    outputTokens: z.number().int().min(0),
  }),
  'An agent did something on a user’s behalf. The public half of the Agentic Law (§8.2).',
);

export const agentActionRejected = defineEvent(
  'agents',
  'action',
  'rejected',
  1,
  z.object({
    sessionId: z.string().guid(),
    userId: userIdSchema,
    agentId: z.string(),
    sequence: z.number().int().min(0),
    refusalCode: z.string(),
    tool: z.string().nullable(),
    task: z.string().nullable(),
  }),
  'A guardrail refused an action before it ran. Compliance consumes this; so does the user’s own log.',
);

export const agentUsageSettled = defineEvent(
  'agents',
  'usage',
  'settled',
  1,
  z.object({
    sessionId: z.string().guid(),
    userId: userIdSchema,
    windowId: z.string(),
    amount: amountSchema,
    assetId: assetIdSchema,
    chargeKey: z.string(),
  }),
  'A metered usage window was billed through the ledger (§8.2 premium agent tiers).',
);

export const agentUsageAlertCrossed = defineEvent(
  'agents',
  'usage_alert',
  'crossed',
  1,
  z.object({
    alertKey: z.string().min(1).max(200),
    userId: userIdSchema,
    agentId: z.string().guid(),
    month: z.string().regex(/^\d{4}-\d{2}$/),
    alertAt: amountSchema,
    spent: amountSchema,
    assetId: assetIdSchema,
    email: z.boolean(),
  }),
  'An own agent’s spend this month reached the alert its owner set. Published once per agent and month, so the owner is told once.',
);

export const agentAlertFired = defineEvent(
  'agents',
  'alert',
  'triggered',
  1,
  z.object({
    alertKey: z.string().min(1).max(200),
    alertId: z.string().guid(),
    userId: userIdSchema,
    ruleName: z.string().min(1).max(80),
    measure: z.enum(['refusal_rate', 'failure_rate', 'cost']),
    value: z.string().regex(/^\d{1,20}(\.\d{1,18})?$/),
    threshold: z.string().regex(/^\d{1,20}(\.\d{1,18})?$/),
    windowStart: z.string().datetime({ offset: true }),
    windowEnd: z.string().datetime({ offset: true }),
  }),
  'An operator’s agent alert rule went above its threshold in one window (AG-analytics-02). Published once per rule and window while alert notifications are on.',
);

export const agentApprovalRequested = defineEvent(
  'agents',
  'approval',
  'requested',
  1,
  z.object({
    requestId: z.string().guid(),
    userId: userIdSchema,
    agentId: z.string().guid(),
    sessionId: z.string().guid(),
    tool: z.string().min(1).max(120),
    expiresAt: z.string().datetime(),
  }),
  'An own agent’s tool call waits for its owner’s approval. Published once per request, so the owner is told once.',
);

export const agentRunCompleted = defineEvent(
  'agents',
  'run',
  'completed',
  1,
  z.object({
    runId: z.string().guid(),
    userId: userIdSchema,
    sessionId: z.string().guid(),
    agentId: z.string().min(1).max(120),
    notice: z.enum(['inapp', 'email', 'sms', 'push']),
    finishedAt: z.string().datetime(),
  }),
  'A background run of an agent session finished. Published once per run, so the person is told once.',
);

export const followLookCompleted = defineEvent(
  'follow',
  'look',
  'completed',
  1,
  z.object({
    lookId: z.string().guid(),
    userId: userIdSchema,
    /** `failed`: their past could not be read. That nobody can say what it would have left is an answer. */
    outcome: z.enum(['answered', 'failed']),
    askedAt: z.string().datetime(),
  }),
  'What following a trader would have left is worked out, or could not be read, and the person who asked wasn’t looking. Published once per look. At whom they looked is their own matter and stands nowhere in it.',
);

export const p2pOfferCreated = defineEvent(
  'p2p',
  'offer',
  'created',
  1,
  z.object({
    offerId: z.string().guid(),
    makerId: userIdSchema,
    side: z.enum(['buy', 'sell']),
    asset: assetIdSchema,
    fiatCurrency: z.string().length(3),
    priceType: z.enum(['fixed', 'float']),
    price: amountSchema,
    minAmount: amountSchema,
    maxAmount: amountSchema,
  }),
  'A P2P offer is live and takeable.',
);

export const p2pEscrowLocked = defineEvent(
  'p2p',
  'escrow',
  'locked',
  1,
  z.object({
    tradeId: z.string().guid(),
    offerId: z.string().guid(),
    sellerId: userIdSchema,
    buyerId: userIdSchema,
    asset: assetIdSchema,
    amount: amountSchema,
    fiatCurrency: z.string().length(3),
    fiatAmount: amountSchema,
    paymentDeadline: z.string().datetime({ offset: true }),
  }),
  'Seller crypto is in escrow. The clock on this trade is now running.',
);

export const p2pEscrowReleased = defineEvent(
  'p2p',
  'escrow',
  'released',
  1,
  z.object({
    tradeId: z.string().guid(),
    sellerId: userIdSchema,
    buyerId: userIdSchema,
    asset: assetIdSchema,
    amount: amountSchema,
    fee: amountSchema,
    resolvedBy: z.enum(['seller', 'moderator']),
    releaseSeconds: z.number().int().nonnegative(),
  }),
  'Escrow released to the buyer — the trade completed.',
);

export const p2pEscrowRefunded = defineEvent(
  'p2p',
  'escrow',
  'refunded',
  1,
  z.object({
    tradeId: z.string().guid(),
    sellerId: userIdSchema,
    buyerId: userIdSchema,
    asset: assetIdSchema,
    amount: amountSchema,
    resolvedBy: z.enum(['buyer', 'seller', 'moderator', 'timeout']),
    reason: z.string(),
  }),
  'Escrow returned to the seller — cancelled, timed out, or resolved in their favour.',
);

export const p2pTradeDisputed = defineEvent(
  'p2p',
  'trade',
  'disputed',
  2,
  z.object({
    tradeId: z.string().guid(),
    disputeId: z.string().guid(),
    openedBy: userIdSchema,
    buyerId: userIdSchema.optional(),
    sellerId: userIdSchema.optional(),
    reason: z.string(),
    moderatorDeadline: z.string().datetime({ offset: true }),
  }),
  'A trade is contested. Escrow stays locked until a moderator rules.',
);

export const p2pDisputeResolved = defineEvent(
  'p2p',
  'dispute',
  'resolved',
  2,
  z.object({
    disputeId: z.string().guid(),
    tradeId: z.string().guid(),
    buyerId: userIdSchema.optional(),
    sellerId: userIdSchema.optional(),
    moderatorId: z.string().min(1),
    resolution: z.enum(['release', 'refund']),
    automatic: z.boolean(),
    notes: z.string().optional(),
  }),
  'A moderator ruled. The decision is recorded before the ledger post, so the trail always explains the movement.',
);

export const p2pTradeExpired = defineEvent(
  'p2p',
  'trade',
  'expired',
  2,
  z.object({
    tradeId: z.string().guid(),
    buyerId: userIdSchema.optional(),
    sellerId: userIdSchema.optional(),
    from: z.string(),
    outcome: z.enum(['released', 'refunded', 'voided', 'disputed']),
  }),
  'A deadline passed and the timeout path acted. Every live state has a clock, and every clock acts.',
);

export const p2pTradeFiatSent = defineEvent(
  'p2p',
  'trade_fiat',
  'sent',
  1,
  z.object({
    tradeId: z.string().guid(),
    buyerId: userIdSchema,
    sellerId: userIdSchema,
    markedAt: z.string().datetime({ offset: true }),
  }),
  'The buyer marked the fiat payment as sent. The seller must check and release. A trade is marked paid once, so consumers dedupe on tradeId.',
);

export const p2pTradeReminderSent = defineEvent(
  'p2p',
  'trade_reminder',
  'sent',
  1,
  z.object({
    tradeId: z.string().guid(),
    n: z.number().int().positive(),
    buyerId: userIdSchema,
    sellerId: userIdSchema,
    remindedAt: z.string().datetime({ offset: true }),
  }),
  'The buyer reminded the seller to check the payment and release. A reminder is sent once per (tradeId, n).',
);

export const p2pOfferPaused = defineEvent(
  'p2p',
  'offer',
  'paused',
  1,
  z.object({
    instrumentId: z.string().guid(),
    makerId: userIdSchema,
    methodId: z.string().min(1).max(64),
    offerIds: z.array(z.string().guid()).min(1).max(1000),
    reason: z.literal('method_removed'),
    pausedAt: z.string().datetime({ offset: true }),
  }),
  'Active sell ads were paused because the maker removed the only payment method they could still be paid with. Sent once per removed instrument.',
);

export const p2pTraderPosted = defineEvent(
  'p2p',
  'trader',
  'posted',
  1,
  z.object({
    offerId: z.string().guid(),
    traderId: userIdSchema,
    followerId: userIdSchema,
    side: z.enum(['buy', 'sell']),
    asset: z.string().min(1).max(32),
    fiatCurrency: z.string().min(3).max(8),
    postedAt: z.string().datetime({ offset: true }),
  }),
  'A trader someone follows posted a new public ad. Sent once per (offerId, followerId); an ad edit sends nothing.',
);

export const p2pRemarkCaseOpened = defineEvent(
  'p2p',
  'remark_case',
  'opened',
  1,
  z.object({
    caseId: z.string().guid(),
    tradeId: z.string().guid(),
    reportedId: userIdSchema,
    reporterRole: z.enum(['buyer', 'seller']),
    openedAt: z.string().datetime({ offset: true }),
  }),
  'A party to a P2P order reported a sensitive remark in its payment note; a case was opened. Sent once per case.',
);

const recurringRuleIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9:._-]*$/);

export const recurringBuySuspended = defineEvent(
  'trade',
  'recurring_buy',
  'paused',
  1,
  z.object({
    ruleId: recurringRuleIdSchema,
    userId: userIdSchema,
    slot: z.number().int().min(0),
    asset: z.string().regex(/^[A-Z0-9]{2,20}$/),
    amount: z.string().regex(/^[0-9]+(\.[0-9]+)?$/),
    free: z.string().regex(/^[0-9]+(\.[0-9]+)?$/),
    suspendedAt: z.string().datetime({ offset: true }),
  }),
  'A recurring buy was suspended for insufficient funds at one slot. No funds move; consumers dedupe on (ruleId, slot). The person is told once.',
);

export const venueDelistingScheduled = defineEvent(
  'trade',
  'venue_delisting',
  'created',
  1,
  z.object({
    venueId: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9][a-z0-9._-]*$/),
    symbol: z
      .string()
      .min(1)
      .max(64)
      // External: Hyperliquid names a coin it prices by the thousand with a small k (`kPEPE-PERP`).
      .regex(/^(?:[a-z0-9]{1,15}:)?k?[A-Z0-9][A-Z0-9/._-]*$/),
    delistsAt: z.string().datetime({ offset: true }),
    scheduledAt: z.string().datetime({ offset: true }),
    noticeKey: z.string().min(1).max(256),
  }),
  'Two operators scheduled the date a venue market leaves the routed list. svc-trade writes the listing version and the notice row first and publishes after commit, republishing until it is sent; consumers dedupe on (noticeKey), so customers get one dated notice per market and date.',
);

export const venueRiskAlerted = defineEvent(
  'trade',
  'venue_risk_alert',
  'crossed',
  1,
  z.object({
    alertKey: z.string().min(1).max(256),
    userId: userIdSchema,
    symbol: z.string().min(1).max(64),
    kind: z.enum(['margin', 'margin_call', 'liquidation']),
    asset: z.string().min(1).max(32),
    level: z.string().regex(/^\d{1,40}(\.\d{1,18})?$/),
    marginWithResult: z.string().regex(/^-?\d{1,40}(\.\d{1,18})?$/),
    marginRatio: z
      .string()
      .regex(/^\d{1,40}(\.\d{1,18})?$/)
      .nullable(),
    asked: z
      .string()
      .regex(/^\d{1,40}(\.\d{1,18})?$/)
      .nullable(),
    raisedAt: z.string().datetime({ offset: true }),
  }),
  'One crossing of a margin or liquidation-risk level on a venue position. svc-trade writes the alert row first and publishes after commit, republishing until it is sent; consumers dedupe on (alertKey), so the person gets one alert per crossing.',
);

export const venueMarginUseWarned = defineEvent(
  'trade',
  'venue_margin_use',
  'crossed',
  1,
  z.object({
    alertKey: z.string().min(1).max(256),
    userId: userIdSchema,
    owner: z.string().min(1).max(64),
    subAccount: z.string().min(1).max(64).nullable(),
    level: z.string().regex(/^\d{1,40}(\.\d{1,18})?$/),
    marginUse: z.string().regex(/^\d{1,40}(\.\d{1,18})?$/),
    marginUsed: z.string().regex(/^-?\d{1,40}(\.\d{1,18})?$/),
    accountValue: z.string().regex(/^-?\d{1,40}(\.\d{1,18})?$/),
    asset: z.string().min(1).max(32),
    test: z.boolean(),
    raisedAt: z.string().datetime({ offset: true }),
  }),
  'One crossing of an owner margin-use level on a linked venue account, on by default. svc-trade publishes before it records the crossing, republishing until it is recorded; consumers dedupe on (alertKey), so the person gets one warning per crossing.',
);

export const venueOrderFilled = defineEvent(
  'trade',
  'venue_order',
  'filled',
  1,
  z.object({
    fillKey: z.string().min(1).max(400),
    userId: userIdSchema,
    venueId: z.string().min(1),
    owner: z.string().regex(/^0x[0-9a-f]{40}$/),
    subAccount: z.string().nullable(),
    symbol: z.string().min(1).max(64),
    market: z.enum(['spot', 'perpetual']),
    side: z.enum(['buy', 'sell']),
    /** Exact, also where it is the average of several fills. */
    price: amountSchema,
    /** The step of this market's prices there, for whoever writes the price out for a person. */
    priceStep: amountSchema.optional(),
    amount: amountSchema,
    test: z.boolean(),
    filledAt: z.string().datetime({ offset: true }),
    exit: z.object({ as: z.enum(['stop_loss', 'take_profit', 'liquidation']), trigger: amountSchema.nullable() }).optional(),
    result: signedAmountSchema.optional(),
    fee: signedAmountSchema.optional(),
    asset: z.string().min(1).max(32).optional(),
    stillOpen: amountSchema.optional(),
    orderKey: z.string().min(1).max(400).optional(),
    fills: z
      .array(
        z.object({
          fillId: z.string().min(1).max(256),
          filledAt: z.string().datetime({ offset: true }),
          price: amountSchema,
          amount: amountSchema,
          result: signedAmountSchema.optional(),
          fee: signedAmountSchema.optional(),
          stillOpen: amountSchema.optional(),
        }),
      )
      .min(1)
      .max(100)
      .optional(),
    /** An order over time: these are fills of its pieces. `last`: the last piece is among them. */
    spread: z.object({ total: amountSchema, last: z.boolean() }).optional(),
  }),
  "The new fills of one order of a person on their venue account, spot or perpetual, as far as one reading found them. svc-trade's balance watch publishes the fills it has not seen before it records them, republishing until recorded; consumers dedupe on (fillKey). An order that fills over several readings comes several times: orderKey is the same each time, and a fill can come twice after a stop, so whoever adds up an order goes by the fillId of its fills. An order the venue doesn't name comes fill by fill, without orderKey. The pieces of an order over time are one order here: orderKey is the same for all of them, and spread says what the whole order wants. result, fee and stillOpen come with what made a perpetual position smaller, as the venue states them; one it did not state is left out.",
);

export const venueCopyClosed = defineEvent(
  'trade',
  'venue_copy',
  'closed',
  1,
  z.object({
    copyKey: z.string().min(1).max(256),
    userId: userIdSchema,
    venueId: z.string().min(1),
    owner: z.string().regex(/^0x[0-9a-f]{40}$/),
    subAccount: z.string().nullable(),
    copiedAt: z.string().datetime({ offset: true }),
    leftAt: z.string().datetime({ offset: true }),
  }),
  'A person left the copy of a public account that stood in place of their own play-money account, or put another one there. What was told of it since copiedAt is about an account that is gone. Consumers dedupe on (copyKey).',
);

export const walletArrivalConfirmed = defineEvent(
  'trade',
  'wallet_arrival',
  'confirmed',
  1,
  z.object({
    transferKey: z.string().min(1).max(256),
    userId: userIdSchema,
    chainId: z.number().int().positive(),
    wallet: z.string().regex(/^0x[0-9a-f]{40}$/),
    asset: z.string().min(1).max(32),
    amount: amountSchema,
    txHash: z.string().regex(/^0x[0-9a-f]{64}$/),
    test: z.boolean(),
    receivedAt: z.string().datetime({ offset: true }),
  }),
  "One token transfer into a person's own wallet (the address that signs for their venue account). svc-trade reads it from the chain and holds none of it; consumers dedupe on (transferKey).",
);

export const venueProfitLockReady = defineEvent(
  'trade',
  'venue_profit_lock',
  'crossed',
  1,
  z.object({
    offerKey: z.string().min(1).max(256),
    userId: userIdSchema,
    asset: z.string().min(1).max(32),
    profit: z.string().regex(/^\d{1,40}(\.\d{1,18})?$/),
    target: z.string().regex(/^\d{1,40}(\.\d{1,18})?$/),
    share: z.string().regex(/^\d{1,3}(\.\d{1,18})?$/),
    amount: z.string().regex(/^\d{1,40}(\.\d{1,18})?$/),
    coldWallet: z.string().regex(/^0x[0-9a-f]{40}$/),
    weekFrom: z.string().datetime({ offset: true }),
    raisedAt: z.string().datetime({ offset: true }),
  }),
  'A weekly Profit lock reached its target. svc-trade writes the offer row first and publishes after commit, republishing until it is sent; consumers dedupe on (offerKey), so the person gets one message per week.',
);

export const venueExitFailed = defineEvent(
  'trade',
  'venue_exit',
  'failed',
  1,
  z.object({
    exitKey: z.string().min(1).max(256),
    userId: userIdSchema,
    symbol: z.string().min(1).max(64),
    kind: z.enum(['take_profit', 'stop_loss']),
    triggerPrice: amountSchema,
    unprotected: amountSchema,
  }),
  'A stop or target typed with a resting entry could not be set, or could not close what filled past its price, or a stop on a coin has not sold all it was set for: some seconds after it fired, and again when it gives up. svc-trade writes the failure first and publishes after, republishing until it is sent; consumers dedupe on (exitKey), so the person is told once per exit.',
);

export const venueAutoTopUpEnded = defineEvent(
  'trade',
  'venue_auto_top_up',
  'closed',
  1,
  z.object({
    endKey: z.string().min(1).max(256),
    userId: userIdSchema,
    symbol: z.string().min(1).max(64),
    /** The exchange never said what became of a transfer that was under way. */
    unanswered: z.boolean(),
    endedAt: z.string().datetime({ offset: true }),
  }),
  'Automatic top-up left the app, and one that was switched on for this trade has ended: nothing goes into it by itself any more. svc-trade publishes before it writes the end down, republishing until it is written; consumers dedupe on (endKey), so the person is told once per trade.',
);

export const strategyRunEnded = defineEvent(
  'trade',
  'strategy_run',
  'closed',
  1,
  z.object({
    endKey: z.string().min(1).max(256),
    userId: userIdSchema,
    runId: z.string().uuid(),
    /** What the person called it. */
    name: z.string().min(1).max(256),
    /** `*`: it follows a trader through every market. */
    symbol: z.string().min(1).max(64),
    reason: z.enum([
      'attempts_exhausted',
      'daily_loss',
      'total_loss',
      'person_daily_loss',
      'unprotected',
      'strategy_failed',
      'day_unread',
      'service_away',
      'trader_over',
      'trader_unread',
      'end_time',
    ]),
    endedAt: z.string().datetime({ offset: true }),
    exposure: z.object({ at: z.string().datetime({ offset: true }), state: z.enum(['closed', 'closing', 'unknown']) }).optional(),
  }),
  'A strategy that traded by itself has ended without its person asking for it. svc-trade publishes before it writes that down, republishing until it is written; consumers dedupe on (endKey), so the person is told once per run.',
);

export const assistantRunObserved = defineEvent(
  'trade',
  'assistant_run',
  'updated',
  1,
  z.object({
    userId: userIdSchema,
    runId: z.uuid(),
    reason: z.enum([...strategyRunEnded.schema.shape.reason.options, 'user_stop', 'liquidated', 'account_frozen']),
    endedAt: z.iso.datetime(),
    exposure: z.object({ at: z.iso.datetime(), state: z.enum(['closed', 'closing', 'unknown']) }),
  }),
  'Current practice account observation for a connected job. Only Identity reads this, without sending another stop notification.',
);

export const strategyPermissionEnds = defineEvent(
  'trade',
  'strategy_permission',
  'triggered',
  1,
  z.object({
    noticeKey: z.string().min(1).max(256),
    userId: userIdSchema,
    runId: z.string().uuid(),
    /** What the person called it. */
    name: z.string().min(1).max(256),
    /** `*`: it follows a trader through every market. */
    symbol: z.string().min(1).max(64),
    /** `soon`: within two weeks. `last_day`: within a day. `over`: it has ended, so the strategy opens and closes nothing. */
    when: z.enum(['soon', 'last_day', 'over']),
    endsAt: z.string().datetime({ offset: true }),
  }),
  'The permission under which a strategy trades by itself ends, and its person can give the next one with one signature. svc-trade publishes before it writes that down, republishing until it is written; consumers dedupe on (noticeKey), so the person is told each of the three once.',
);

export const venueUrgentNotice = defineEvent(
  'trade',
  'venue_urgent_notice',
  'triggered',
  1,
  z.object({
    alertKey: z.string().min(1).max(256),
    userId: userIdSchema,
    owner: z.string().min(1).max(64),
    subAccount: z.string().min(1).max(64).nullable(),
    symbol: z.string().min(1).max(64),
    coin: z.string().min(1).max(32),
    danger: z.enum(['forced_close', 'no_stop', 'part_stop', 'late_stop']),
    side: z.enum(['long', 'short']),
    cost: z.string().max(40).nullable(),
    /** `cost` is the most the trade can take, said as "up to". Absent on a notice from before this field. */
    costIsMost: z.boolean().optional(),
    basis: z.enum(['worst_day', 'ten_pct', 'liquidation', 'unread']),
    /** In percent, for `forced_close` alone. "0": the price is at the liquidation or past it. */
    distancePct: z
      .string()
      .regex(/^\d{1,10}(\.\d{1,6})?$/)
      .nullable(),
    coveredShare: z.string().max(32).nullable(),
    test: z.boolean(),
    /** Told again because a forced close got nearer: 2 under 5%, 3 under 2%. Absent on the first notice of a danger. */
    worse: z.number().int().min(2).max(3).optional(),
    raisedAt: z.string().datetime({ offset: true }),
  }),
  'One urgent risk on an open perpetual position that cannot wait while the app is closed: a trade without a protective exchange stop (missing, partial, or past liquidation) or a forced close that is near (<10% from liquidation, told again under 5% and under 2%). Never a push to trade. svc-trade publishes before disarming its per-trade-and-danger mark, republishing until disarmed; svc-notify dedupes on (userId, sourceSubject, alertKey) and delivers on push only to people who allowed pushes.',
);

export const venueUnwatched = defineEvent(
  'trade',
  'venue_unwatched',
  'triggered',
  1,
  z.object({
    noticeKey: z.string().min(1).max(256),
    userId: userIdSchema,
    /** When the account was last read, and its trades have been unseen since. */
    since: z.string().datetime({ offset: true }),
    minutes: z.number().int().min(1),
    raisedAt: z.string().datetime({ offset: true }),
  }),
  'The exchange hasn’t let svc-trade read an account with an open trade for a while, so none of its dangers would be told. svc-trade publishes once until a read works again; svc-notify dedupes on (noticeKey) and delivers on push only to people who allowed pushes.',
);

export const venueOrderStays = defineEvent(
  'trade',
  'venue_order_stays',
  'triggered',
  1,
  z.object({
    noticeKey: z.string().min(1).max(256),
    userId: userIdSchema,
    symbol: z.string().min(1).max(64),
    side: z.enum(['buy', 'sell']),
    amount: amountSchema,
    price: amountSchema,
    /** How many still stand, this one included. */
    orders: z.number().int().min(1),
    raisedAt: z.string().datetime({ offset: true }),
  }),
  'A person’s own rule (a day’s loss, a pause, “done for now”) lets nothing new open, and a waiting order of theirs that should have been cancelled still stands: svc-trade may not cancel for them, or the exchange didn’t take the cancel. svc-trade publishes once a day for the same orders; svc-notify dedupes on (noticeKey) and delivers on push only to people who allowed pushes.',
);

export const personalTransferPosted = defineEvent(
  'bank',
  'personal_transfer',
  'posted',
  1,
  z.object({
    transferId: z.string().min(1).max(128),
    senderUserId: userIdSchema,
    recipientUserId: userIdSchema,
    amount: amountSchema,
    assetId: assetIdSchema,
    ledgerTxId: z.string().min(1).max(128).nullable(),
    partnerMoveId: z.string().min(1).max(128).nullable().optional(),
    postedAt: z.string().datetime({ offset: true }),
  }),
  'A personal send posted. svc-notify writes pay.transfer_sent for the sender and pay.transfer_received for the recipient.',
);

export const billToNewPayee = defineEvent(
  'bank',
  'new_payee_bill',
  'created',
  1,
  z.object({
    billId: z.string().guid(),
    userId: userIdSchema,
    name: z.string().min(1).max(128),
    amount: amountSchema,
    assetId: assetIdSchema,
    leavesAt: z.string().datetime({ offset: true }),
    /** Sent on to somebody else later, the same bill is set up anew and told of again. */
    setUpAt: z.string().datetime({ offset: true }),
  }),
  'A larger bill was set up for somebody this person never paid before. svc-notify tells the owner at once, while it can still be stopped.',
);

export const otherShopNumber = defineEvent(
  'bank',
  'shop_number',
  'disputed',
  1,
  z.object({
    userId: userIdSchema,
    name: z.string().min(1).max(128),
    /** The national number behind the code that was scanned, and the one of this person's shop. */
    number: z.string().min(1).max(32),
    yours: z.string().min(1).max(32),
  }),
  'Somebody scanned a code with the name of this person’s shop and another number behind it. svc-notify tells the owner to look at the code at their till.',
);

export const billExpired = defineEvent(
  'bank',
  'bill',
  'expired',
  1,
  z.object({
    /** One month of a repeating bill has its own. */
    billId: z.string().guid(),
    userId: userIdSchema,
    /** False: it was asked to go at once. */
    scheduled: z.boolean(),
    dueAt: z.string().datetime({ offset: true }),
    expiredAt: z.string().datetime({ offset: true }),
  }),
  'The time to pay a bill ran out before the bank took it, and it is certain that nothing left. A skip, a stop or a duplicate never sends this. svc-notify tells the owner once per bill.',
);

export const moneyNotice = defineEvent(
  'money',
  'notice',
  'created',
  1,
  z.object({
    /** The same thing always has the same one. */
    noticeKey: z.string().min(1).max(240),
    userId: userIdSchema,
    /**
     * `got`: somebody paid them. `came_back`: something they paid came back. Both only once nobody can take it back. `higher_limit`: a higher one was asked
     * for and holds from `holdsFrom`. `payments_on`: the payments they had stopped go again.
     */
    kind: z.enum(['got', 'came_back', 'higher_limit', 'payments_on']),
    /** What came, or how much may then leave in 24 hours. Null: there is none to say, and it is never written as 0. */
    amount: amountSchema.nullable(),
    holdsFrom: z.string().datetime({ offset: true }).nullable(),
    at: z.string().datetime({ offset: true }),
  }),
  'Money came to somebody’s wallet, or what protects it was loosened. svc-notify writes one line for each noticeKey. Who paid, and for what, stands in the app and not here.',
);

const reconciliationAlertIdSchema = z.string().guid();
const reconciliationAlertSequenceSchema = z.number().int().min(1);
const reconciliationAlertStateSchema = z.enum(['open', 'acknowledged', 'snoozed', 'resolved', 'accepted']);
const UPDATED_STATES: Record<'acknowledged' | 'snoozed' | 'unsnoozed' | 'reopened', readonly string[]> = {
  acknowledged: ['acknowledged'],
  snoozed: ['snoozed'],
  unsnoozed: ['open', 'acknowledged'],
  reopened: ['open'],
};

export const coreOpsReconciliationAlertOpened = defineEvent(
  'core-ops',
  'reconciliation_alert',
  'opened',
  1,
  z
    .object({
      alertId: reconciliationAlertIdSchema,
      sequence: reconciliationAlertSequenceSchema,
      controlId: z.string().uuid(),
      runId: z.string().guid(),
      assetId: assetIdSchema.nullable(),
      periodStart: z.string().datetime({ offset: true }),
      periodEnd: z.string().datetime({ offset: true }),
      cause: z.enum(['fail', 'error']),
      team: z.enum(['finance', 'platform']),
      openedAt: z.string().datetime({ offset: true }),
    })
    .refine((p) => (p.cause === 'fail') === (p.team === 'finance'), {
      message: 'a failing run is raised to finance and a run that could not finish to the platform team',
      path: ['team'],
    })
    .refine((p) => Date.parse(p.periodEnd) >= Date.parse(p.periodStart), {
      message: 'the period ends before it starts',
      path: ['periodEnd'],
    }),
  'svc-ops raised a reconciliation alert from a finished ledger reconciliation run. A failing run goes to finance; a run that could not finish goes to the platform team. Business key ops:reconciliation-alert:<alertId>:<sequence>.',
);

export const coreOpsReconciliationAlertUpdated = defineEvent(
  'core-ops',
  'reconciliation_alert',
  'updated',
  1,
  z
    .object({
      alertId: reconciliationAlertIdSchema,
      sequence: reconciliationAlertSequenceSchema,
      transition: z.enum(['acknowledged', 'snoozed', 'unsnoozed', 'reopened']),
      state: reconciliationAlertStateSchema,
      actor: z.string().min(1),
      changedAt: z.string().datetime({ offset: true }),
    })
    .refine((p) => UPDATED_STATES[p.transition].includes(p.state), {
      message: 'the state does not follow from the transition',
      path: ['state'],
    }),
  'A reconciliation alert was acknowledged, snoozed, unsnoozed or reopened by a repeat failure in its period. Never changes a balance. Business key ops:reconciliation-alert:<alertId>:<sequence>.',
);

export const coreOpsReconciliationAlertResolved = defineEvent(
  'core-ops',
  'reconciliation_alert',
  'resolved',
  1,
  z
    .object({
      alertId: reconciliationAlertIdSchema,
      sequence: reconciliationAlertSequenceSchema,
      resolution: z.enum(['fixed', 'auto']),
      correctiveTxIds: z.array(z.string().guid()).max(20),
      passingRunId: z.string().guid().nullable(),
      actor: z.string().min(1),
      resolvedAt: z.string().datetime({ offset: true }),
    })
    .refine(
      (p) =>
        p.resolution === 'fixed'
          ? p.correctiveTxIds.length > 0 && p.passingRunId === null && p.actor !== 'auto'
          : p.correctiveTxIds.length === 0 && p.passingRunId !== null && p.actor === 'auto',
      { message: 'a fix names its corrective transactions and an operator; an auto resolve names the passing run', path: ['resolution'] },
    ),
  'A reconciliation alert was resolved as fixed (with the corrective ledger transactions it names) or automatically when a later run passed. Resolving never changes a balance. Business key ops:reconciliation-alert:<alertId>:<sequence>.',
);

export const coreOpsReconciliationAlertAccepted = defineEvent(
  'core-ops',
  'reconciliation_alert',
  'accepted',
  1,
  z
    .object({
      alertId: reconciliationAlertIdSchema,
      sequence: reconciliationAlertSequenceSchema,
      requestedBy: z.string().min(1),
      approvedBy: z.string().min(1),
      evidenceHash: z.string().regex(/^[a-f0-9]{64}$/, 'evidenceHash is a sha-256'),
      noteHash: z.string().regex(/^[a-f0-9]{64}$/, 'noteHash is a sha-256'),
      acceptedAt: z.string().datetime({ offset: true }),
    })
    .refine((p) => p.requestedBy !== p.approvedBy, { message: 'the approver must be a second operator', path: ['approvedBy'] }),
  'A reconciliation discrepancy was accepted with a note, frozen evidence and a second approver. Never changes a balance. Business key ops:reconciliation-alert:<alertId>:<sequence>.',
);

export const coreOpsComplianceCaseCreated = defineEvent(
  'core-ops',
  'compliance_case',
  'created',
  1,
  z.object({
    caseId: z.string().min(1).max(128),
    inboxId: z.string().min(1).max(128),
    kind: z.enum(['screening_hit', 'kyc_review', 'network_flag', 'manual']),
    subjectId: z.string().min(1).max(128),
    createdAt: z.string().datetime({ offset: true }),
  }),
  'A compliance case was stored in svc-ops. Business key is the case id; consumers are idempotent on it.',
);

export const coreOpsComplianceInboxUpdated = defineEvent(
  'core-ops',
  'compliance_inbox',
  'updated',
  1,
  z.object({
    inboxId: z.string().min(1).max(128),
    version: z.number().int().min(1),
    change: z.enum(['defined', 'favourited', 'unfavourited']),
    actor: z.string().min(1),
    changedAt: z.string().datetime({ offset: true }),
  }),
  'A compliance inbox was defined or its favourite flag changed.',
);

const restoreBase = {
  restoreNo: z.string().min(1).max(128),
  actor: z.string().min(1),
};

export const coreOpsRestoreStarted = defineEvent(
  'core-ops',
  'restore',
  'started',
  1,
  z.object({ ...restoreBase, cutOff: z.string().datetime({ offset: true }), startedAt: z.string().datetime({ offset: true }) }),
  'A joint restore was begun in svc-ops. Business key ops:restore:started:<restoreNo>.',
);

export const coreOpsRestoreCompleted = defineEvent(
  'core-ops',
  'restore',
  'completed',
  1,
  z.object({ ...restoreBase, approverId: z.string().min(1), completedAt: z.string().datetime({ offset: true }) }),
  'A joint restore was finalised with a second approver after every step existed as a row. Business key ops:restore:completed:<restoreNo>.',
);

export const coreOpsRestoreFailed = defineEvent(
  'core-ops',
  'restore',
  'failed',
  1,
  z.object({
    ...restoreBase,
    step: z.enum(['restore_clean', 'validate', 'preview', 'finalize']),
    code: z.string().min(1).max(128),
    failedAt: z.string().datetime({ offset: true }),
  }),
  'A joint restore step failed or was refused; nothing was finalised. Business key ops:restore:failed:<restoreNo>:<step>.',
);

export const CUSTODY_AUDIT_CATEGORIES = ['withdrawal', 'address_change', 'limit_change', 'freeze', 'policy_change'] as const;
export const custodyAuditCategorySchema = z.enum(CUSTODY_AUDIT_CATEGORIES);
export type CustodyAuditCategory = z.infer<typeof custodyAuditCategorySchema>;

export const custodyAuditEntryPayloadSchema = z
  .object({
    entryKey: z.string().min(1).max(256),
    category: custodyAuditCategorySchema,
    action: z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/, 'action is a lower-case dotted token'),
    actor: z.object({
      type: z.enum(['user', 'operator', 'service', 'system']),
      id: z.string().min(1).max(128),
    }),
    subjectUserId: z.string().min(1).max(128).nullable(),
    clientContext: z.object({
      ip: z.string().min(1).max(64).nullable(),
      userAgent: z.string().min(1).max(512).nullable(),
      apiKeyId: z.string().min(1).max(128).nullable(),
    }),
    requestId: z.string().min(1).max(128).nullable(),
    occurredAt: z.string().datetime({ offset: true }),
  })
  .strict()
  .refine((e) => e.category !== 'withdrawal' || e.requestId !== null, {
    message: 'a withdrawal audit entry names its request id',
    path: ['requestId'],
  });
export type CustodyAuditEntryPayload = z.infer<typeof custodyAuditEntryPayloadSchema>;

export const payDepositCreditPostedPayloadSchema = z
  .object({
    depositId: z.string().guid(),
    userId: userIdSchema,
    assetId: assetIdSchema,
    networkId: z.string().min(1).max(64),
    amount: amountSchema,
    txHash: z.string().min(1).max(256),
    ledgerTxId: z.string().guid(),
    creditedAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type PayDepositCreditPostedPayload = z.infer<typeof payDepositCreditPostedPayloadSchema>;

export const payDepositCreditPosted = defineEvent(
  'pay',
  'deposit_credit',
  'posted',
  1,
  payDepositCreditPostedPayloadSchema,
  'A crypto deposit was credited to the customer (the ledger deposit post is the credit). For the inbox notice; deduplicated by depositId.',
);

export const WITHDRAWAL_STATUS_VALUES = [
  'requested',
  'pending_review',
  'approved',
  'held',
  'dispatching',
  'broadcast',
  'confirming',
  'settled',
  'rejected',
  'canceled',
  'failed',
  'needs_review',
] as const;
export const withdrawalStatusSchema = z.enum(WITHDRAWAL_STATUS_VALUES);
export type WithdrawalStatusValue = z.infer<typeof withdrawalStatusSchema>;

export const payWithdrawalStatusUpdatedPayloadSchema = z
  .object({
    withdrawalId: z.string().guid(),
    userId: userIdSchema,
    seq: z.number().int().min(1),
    attempt: z.number().int().min(0),
    from: withdrawalStatusSchema.nullable(),
    to: withdrawalStatusSchema,
    failureCode: z
      .string()
      .regex(/^[a-z][a-z0-9_.]{0,63}$/, 'failureCode is a lower-case dotted token')
      .nullable(),
    occurredAt: z.string().datetime({ offset: true }),
  })
  .strict()
  .refine((e) => e.from !== e.to, { message: 'a move changes the status', path: ['to'] })
  .refine((e) => (e.from === null) === (e.seq === 1) && (e.from !== null || e.to === 'requested'), {
    message: 'only the first move (seq 1) has no previous status, and it is requested',
    path: ['from'],
  })
  .refine((e) => !(e.to === 'failed' || e.to === 'rejected') || e.failureCode !== null, {
    message: 'a failed or rejected withdrawal names its failure code',
    path: ['failureCode'],
  });
export type PayWithdrawalStatusUpdatedPayload = z.infer<typeof payWithdrawalStatusUpdatedPayloadSchema>;

export const EVENT_CATALOG = {
  xpEarned,
  rankUpdated,
  userCreated,
  referralCreated,
  kycApproved,
  kycSubmitted,
  kycRejected,
  securityFactorChanged,
  deathNoticeCreated,
  deathNoticeConfirmed,
  selfFreezeApplied,
  supportAccountFrozen,
  staffAccountFrozen,
  ledgerTxPosted,
  ledgerReconciliationFailed,
  ledgerReconciliationRunFailed,
  ledgerFreezeUpdated,
  coreOpsReconciliationAlertOpened,
  coreOpsReconciliationAlertUpdated,
  coreOpsReconciliationAlertResolved,
  coreOpsReconciliationAlertAccepted,
  coreOpsComplianceCaseCreated,
  coreOpsComplianceInboxUpdated,
  coreOpsRestoreStarted,
  coreOpsRestoreCompleted,
  coreOpsRestoreFailed,
  payDepositCreditPosted,
  buybackExecuted,
  supportTicketResolved,
  quantOrderFilled,
  personalTransferPosted,
  billToNewPayee,
  otherShopNumber,
  billExpired,
  moneyNotice,
  orderFilled,
  orderUpdated,
  fillSettled,
  positionUpdated,
  venueBalanceChanged,
  protocolAccountCreated,
  protocolSessionKeyCreated,
  protocolSessionKeyCancelled,
  protocolProtectedAccountWarned,
  agentActionCompleted,
  agentActionRejected,
  agentUsageSettled,
  agentUsageAlertCrossed,
  agentAlertFired,
  agentApprovalRequested,
  agentRunCompleted,
  followLookCompleted,
  p2pOfferCreated,
  p2pEscrowLocked,
  p2pEscrowReleased,
  p2pEscrowRefunded,
  p2pTradeDisputed,
  p2pDisputeResolved,
  p2pTradeExpired,
  p2pTradeFiatSent,
  p2pTradeReminderSent,
  p2pOfferPaused,
  p2pTraderPosted,
  p2pRemarkCaseOpened,
  recurringBuySuspended,
  venueDelistingScheduled,
  venueRiskAlerted,
  venueMarginUseWarned,
  venueOrderFilled,
  venueCopyClosed,
  walletArrivalConfirmed,
  venueProfitLockReady,
  venueExitFailed,
  venueUrgentNotice,
  venueUnwatched,
  venueOrderStays,
  venueAutoTopUpEnded,
  strategyRunEnded,
  assistantRunObserved,
  strategyPermissionEnds,
} as const;

export type EventCatalog = typeof EVENT_CATALOG;
export type EventName = keyof EventCatalog;
export type PayloadOf<K extends EventName> = z.infer<EventCatalog[K]['schema']>;

export const ALL_EVENTS: readonly EventDef[] = Object.values(EVENT_CATALOG);

export type SocketClass = 'A' | 'B' | 'C';

export interface WiringSocket {
  readonly event: EventName;
  readonly missing: 'publisher' | 'subscriber';
  readonly class: SocketClass;
  readonly reason: string;
}

export const WIRING_SOCKETS: readonly WiringSocket[] = [
  {
    event: 'deathNoticeCreated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No subscriber yet (RC-identity-02): the notice is a durable svc-identity row that staff read on the account; nothing else acts on an unconfirmed notice, and no customer is promised a notice of it.',
  },
  {
    event: 'deathNoticeConfirmed',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No subscriber yet (RC-identity-02): the freeze, session and API key revocation happen in the confirming transaction, and the recovery claim (RC-identity-08) asks identity for the confirmed notice when it runs, so nothing waits on the event.',
  },
  {
    event: 'kycSubmitted',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No subscriber yet: the review queue and /verification read the case table; no other service needs the event yet. svc-identity publishes it from the case history row after commit (I-kyc-compliance-01).',
  },
  {
    event: 'kycRejected',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No subscriber yet: svc-notify writes the reject notice with the reason and resubmit link in its own PR, so no mail is promised; the customer reads the reason and the resubmit action on /verification. svc-identity publishes it from the case history row after commit (I-kyc-compliance-01).',
  },
  {
    event: 'buybackExecuted',
    missing: 'publisher',
    class: 'A',
    reason:
      'Publisher waits on a buyback ledger recipe. The token server that would publish it left the code until its turn (project-state decision PR #5314). No existing ledger-client recipe books tokensBought (burn spends fee-funded engine; mintEmission prints supply). Nothing observes a buy that did not happen; the recipe PR owns the publisher.',
  },

  {
    event: 'ledgerTxPosted',
    missing: 'subscriber',
    class: 'A',
    reason:
      'THE money event, published by svc-ledger on every value movement, with no consumer in this repo. §10 asks for it to exist and be replayable, and it is: the stream retains 90 days and carries the hash chain, so an audit or read-model consumer can be built later and replay from the start. Nothing today derives state from it, and nothing claims to.',
  },
  {
    event: 'ledgerReconciliationFailed',
    missing: 'subscriber',
    class: 'A',
    reason:
      'svc-ledger publishes when snapshot and replay disagree, but the freeze it triggers is performed by svc-ledger itself in-process — the event is the external announcement, not the mechanism. It stays unconsumed until the alerting path (§4.2 "pages the operator") is built, and the freeze does not depend on that path existing.',
  },
  {
    event: 'coreOpsComplianceCaseCreated',
    missing: 'publisher',
    class: 'A',
    reason:
      'svc-ops publishes it when the case store lands (OPS-cases-01, next PR). A case is a durable row that the inbox list reads, so nothing depends on the event existing yet.',
  },
  {
    event: 'coreOpsComplianceInboxUpdated',
    missing: 'publisher',
    class: 'A',
    reason:
      'svc-ops publishes it when an inbox is defined or favourited (OPS-cases-01, next PR). The inbox is a durable versioned row that the case list reads.',
  },
  {
    event: 'coreOpsComplianceCaseCreated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No consumer is owed: the case is a durable row and the admin inbox reads it. The subject exists so a later routing or notification consumer can follow without polling.',
  },
  {
    event: 'coreOpsComplianceInboxUpdated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No consumer is owed: the inbox definition is a durable row. The subject exists so the audit trail and a later consumer can follow without polling.',
  },
  {
    event: 'coreOpsRestoreStarted',
    missing: 'publisher',
    class: 'A',
    reason:
      'svc-ops writes the restore step rows first and publishes this event once its bus is wired. The restore record is the durable truth that /restore reads, so nothing depends on the event existing yet.',
  },
  {
    event: 'coreOpsRestoreStarted',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No consumer is owed: the restore record is durable and the admin /restore room reads it. The subject exists so the audit trail and a later notice can follow without polling.',
  },
  {
    event: 'coreOpsRestoreCompleted',
    missing: 'publisher',
    class: 'A',
    reason:
      'svc-ops writes the restore step rows first and publishes this event once its bus is wired. The restore record is the durable truth that /restore reads, so nothing depends on the event existing yet.',
  },
  {
    event: 'coreOpsRestoreCompleted',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No consumer is owed: the restore record is durable and the admin /restore room reads it. The subject exists so the audit trail and a later notice can follow without polling.',
  },
  {
    event: 'coreOpsRestoreFailed',
    missing: 'publisher',
    class: 'A',
    reason:
      'svc-ops writes the restore step rows first and publishes this event once its bus is wired. The restore record is the durable truth that /restore reads, so nothing depends on the event existing yet.',
  },
  {
    event: 'coreOpsRestoreFailed',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No consumer is owed: the restore record is durable and the admin /restore room reads it. The subject exists so the audit trail and a later notice can follow without polling.',
  },
  {
    event: 'buybackExecuted',
    missing: 'subscriber',
    class: 'A',
    reason:
      "No service consumes buybackExecuted. The flywheel it would describe is not a live buy (no buyback ledger recipe exists), so no consumer is load-bearing; the subject exists so the public burn record (§17.3) can be built from the stream rather than from a query against another service's tables.",
  },
  {
    event: 'protocolAccountCreated',
    missing: 'subscriber',
    class: 'A',
    reason:
      "Protocol Plane events are OBSERVATIONS of chain state (§17.4) — the account exists on chain whether or not anything here reads the announcement, and the platform holds no key to it either way. svc-identity links an account through packages/contracts under the user's own authority, not off this stream. Unconsumed by design, not by omission.",
  },
  {
    event: 'protocolSessionKeyCreated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'Same shape as protocolAccountCreated: an observation of a grant that is already enforced by the smart account itself. Nothing here may act on it, because a consumer that cached session-key scope would be a second, weaker copy of an authority that lives on chain (§16.10).',
  },
  {
    event: 'protocolSessionKeyCancelled',
    missing: 'subscriber',
    class: 'A',
    reason:
      'The revocation is effective on chain the moment it is mined; a consumer would only ever be catching up with a fact that is already binding. It stays unconsumed until there is an agent-routing surface that needs to stop sending — and that surface must re-read the chain anyway rather than trust this stream.',
  },
  {
    event: 'agentUsageSettled',
    missing: 'subscriber',
    class: 'A',
    reason:
      'The ledger post has already happened when this is published, and it carries the chargeKey precisely so reconciliation can be done against the ledger rather than by accumulating this stream. A consumer that added up these amounts would be a balance outside packages/ledger-client (§0.6), so the absence here is deliberate.',
  },
  {
    event: 'p2pOfferCreated',
    missing: 'subscriber',
    class: 'A',
    reason:
      "The offer book is served from svc-p2p's own tables through packages/contracts; a consumer would be a second copy of a list its owner already answers for. The subject exists so a future search or feed index can be built from the stream instead of reading svc-p2p's tables directly (§2).",
  },
  {
    event: 'p2pDisputeResolved',
    missing: 'subscriber',
    class: 'A',
    reason:
      "Deliberately NOT fanned out: svc-notify's wiring notes that this payload carries a moderatorId (which may be the system principal `system:p2p-backstop`) and no party ids, so there is no user to notify without inventing one. The escrow movement itself is published separately as p2pEscrowReleased / p2pEscrowRefunded, which do name both sides and ARE consumed.",
  },
  {
    event: 'p2pTradeExpired',
    missing: 'subscriber',
    class: 'A',
    reason:
      "Same reason as p2pDisputeResolved and recorded in svc-notify's wiring comment: the payload names a trade and an outcome, not a user, so nothing can address a notification from it. The outcome it reports is also published on a subject that does carry both parties, so no user-visible fact depends on a consumer here.",
  },
  {
    event: 'p2pTradeReminderSent',
    missing: 'subscriber',
    class: 'A',
    reason:
      "svc-p2p publishes it from its reminder outbox (P-trade-orders-15, J-p2p-02 #2), and the seller sees the reminder on the order itself. svc-notify turns it into the seller's inbox notice in its own PR, idempotent by tradeId and n; until then no inbox notice is promised.",
  },
  {
    event: 'quantOrderFilled',
    missing: 'publisher',
    class: 'A',
    reason:
      'svc-quant left the code under project-state decision PR #5314 / #5610 (tag before-purge-2026-12-25), so nothing publishes paper strategy fill alerts.',
  },
  {
    event: 'quantOrderFilled',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No service consumes quantOrderFilled after svc-quant was retired under project-state decision PR #5314 / #5610 (tag before-purge-2026-12-25).',
  },
];

export function wiringSocketReason(event: EventName, missing: 'publisher' | 'subscriber'): string | null {
  return WIRING_SOCKETS.find((s) => s.event === event && s.missing === missing)?.reason ?? null;
}
