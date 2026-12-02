import { z } from 'zod';
import type { ModuleId } from '@intafaced/config';
import { subject, type Verb } from './subject.js';

/**
 * THE EVENT CATALOG.
 *
 * Every subject the OS publishes is declared here with its zod payload schema
 * and version. Nothing publishes a subject that is not in this file — that is
 * what makes the bus a contract rather than a rumour mill.
 *
 * Adding an event may land in the same PR as the services of the one journey
 * that needs it (AGENTS.md, "The owner's decisions", owner decision 2026-11-06).
 */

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

// ── Shared primitives ────────────────────────────────────────────────────────

/** Unsigned money. Decimal string, never a JS number — 18 decimals matter. No leading minus. */
export const amountSchema = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amount must be a decimal string (max 18dp)');
/**
 * Signed money: drift, pnl, and funding (received is negative).
 * Same decimal string; the leading minus is the sign.
 */
export const signedAmountSchema = z.string().regex(/^-?\d+(\.\d{1,18})?$/, 'signed amount must be a decimal string (max 18dp)');
export const assetIdSchema = z.string().min(1).max(16);
export const userIdSchema = z.string().guid();
/**
 * Engine fill identity. UUID, required wherever a fill is named on the bus.
 *
 * Not a book sequence, not `market:sequence`, not a JS number, not a ledger
 * amount. `orderFilled.sequence` orders the book; `fillSettled.fillId` names
 * the fill. A second interpretation of the same money fact is refused here.
 */
export const engineFillIdSchema = z.string().guid();

/**
 * An order id as the matching engine names it on the bus: a trade order uuid, or one leg of a linked OCO,
 * `<uuid>:tp` / `<uuid>:sl`. svc-trade settles a leg against its parent order (one hold, two legs); every
 * other consumer treats the id as opaque.
 */
export const engineOrderIdSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(:(tp|sl))?$/, {
    message: 'must be an order uuid, optionally suffixed :tp or :sl',
  });

// ── identity (§4.1) ──────────────────────────────────────────────────────────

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

/**
 * A referral attached (CM-referral-01, CM-referral-02): `userId` was brought by `referrerId`, once and for good (a second
 * attach is refused before this is sent). Published by svc-identity after the edge commits, business key
 * `identity.referral.created:<userId>`; svc-campaigns keeps the invitee once by `userId` and tracks their progress under
 * the referral programme live at `attachedAt`. No personal detail rides on the bus.
 */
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

/**
 * I-kyc-compliance-01. The KYC case lifecycle beside kycApproved. Published by svc-identity from an
 * outbox row after the transition commits, business key identity.kyc.<verb>:<caseId>:<version>. No
 * document, image or personal detail rides on the bus: consumers re-read the case through contracts.
 */
const kycCaseIdSchema = z.string().guid();

export const kycSubmitted = defineEvent(
  'identity',
  'kyc',
  'submitted',
  1,
  z.object({
    userId: userIdSchema,
    caseId: kycCaseIdSchema,
    /** The case version after the transition; part of the business key. */
    version: z.number().int().min(1),
    /** The rejected case this resubmission follows, or null for a first submission. */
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
    /** A code from the owner reason list; the reason and fix-guidance text live with the list, not on the bus. */
    reasonCode: z.string().min(1).max(64),
    rejectedAt: z.string().datetime({ offset: true }),
  }),
  'A KYC case was rejected with a listed reason code. svc-notify sends the reason and a resubmit link (flow kyc_resubmit) where vendor.email is configured.',
);

export const kycInfoRequested = defineEvent(
  'identity',
  'kyc_info',
  'requested',
  1,
  z.object({
    userId: userIdSchema,
    caseId: kycCaseIdSchema,
    version: z.number().int().min(1),
    reasonCode: z.string().min(1).max(64),
    requestedAt: z.string().datetime({ offset: true }),
  }),
  'Compliance asked for more information on a KYC case. The case waits for the customer; nothing is approved or rejected.',
);

/**
 * I-signin-sessions-08 (J-identity-05 #6, J-identity-03 #6). One change to a sign-in factor: the authenticator app turned
 * on, off or replaced, a passkey added or removed, the password changed or reset, or a new device approved and signed in
 * (`new_device`, J-identity-06 #7). svc-identity publishes it from an
 * outbox row written in the same transaction as the change (at least once). No secret, code, credential id or address
 * rides on it.
 */
export const SECURITY_FACTOR_CHANGES = [
  'totp_added',
  'totp_removed',
  'totp_replaced',
  'passkey_added',
  'passkey_removed',
  'password_changed',
  'new_device',
  // An API key revoked by an operator because a leaked copy was reported (DV-keys-05, J-developer-07 #6).
  'api_key_revoked',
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
    /** The business key `factor-changed:<userId>:<n>`, n counted per account; a consumer dedupes on it. */
    noticeKey: z.string().min(1).max(128),
  }),
  'A sign-in factor of an account changed. svc-notify writes the security inbox notice (I-signin-sessions-08); svc-identity already mailed the proved address.',
);

/**
 * A death notice for an account (RC-identity-02, J-identity-05 #7). `created`: staff recorded one; the account is not
 * changed by it (a false report must never lock a living person). `confirmed`: a second person approved it, and in the
 * same transaction the account was frozen and its sessions and API keys revoked. Both are published from an outbox row,
 * at least once, with the business key `identity.death_notice.<created|confirmed>:<noticeId>`. Who reported and the
 * evidence never ride on the bus.
 */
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

/**
 * The owner's own freeze (W-security-accounts-03, J-wallet-13 #1). Published by svc-identity from the freeze's own row
 * after the freeze commits, at least once, with the business key `identity.self_freeze.frozen:<freezeId>`. The freeze
 * itself ended every session and API key in its transaction; each service that keeps a permission for an agent to act
 * for the person revokes it on this event and stops that person's scheduled agent orders. A revoked permission stays
 * revoked after the lift: the person signs a new one. Consumers are idempotent by `freezeId`, and every service that acts
 * for the person still reads the freeze itself (`GET /internal/self-freeze/:userId`) before it acts, so a late or lost
 * event never lets an action through. Moves no money.
 */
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

/**
 * A support agent froze a customer's account from their request (J-support-public-20 #7, RC-support-public-07).
 * Published by svc-identity from the freeze's own audit row after it commits, at least once, with the business key
 * `identity.support_account_freeze.frozen:<freezeId>`. The freeze itself set the account's trading restriction in its
 * transaction, so every fresh svc-trade operation already refuses; each service that keeps a permission for an agent to
 * act for the customer revokes it on this event and stops their scheduled agent orders, as on the owner's own freeze.
 * A revoked permission stays revoked after staff lift the restriction: the customer grants it again. Consumers are
 * idempotent by `freezeId`. Moves no money.
 */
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

/**
 * A founder froze a customer's account on the console's Account controls (J-ops-console-04 #1, OPS-accounts-desk-02).
 * Published by svc-identity from the freeze's own row (`staff_account_freezes`, keyed by the control's audit id) after
 * the freeze commits, at least once, with the business key `identity.staff_account_freeze.frozen:<freezeId>`. The
 * freeze itself ended every session and API key in its transaction; each service that keeps a permission for an agent
 * to act for the customer revokes it on this event and stops their scheduled agent orders, as on the owner's own freeze.
 * A revoked permission stays revoked after the four-eyes lift: the customer grants it again. Consumers are idempotent by
 * `freezeId`. Moves no money: the customer's own wallet and venue funds are never touched.
 */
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

/**
 * A staff record changed (OPS-admin-access-03). `created`: an invite one person was approved for; `updated`: status,
 * roles or permissions changed; `deleted`: the staff record was removed. svc-identity publishes it from an outbox row
 * in the same transaction as the change, at least once, with the business key
 * `identity.staff.<verb>:<staffId>:<version>` (a role redefine's key is below).
 *
 * `cause` says what made the change:
 *   - `approval`: a four-eyes change. `actorId` made it and `approvalId` names the approval a second person gave and
 *     this change consumed. Invite, disable, remove, assign, unassign and role define are all this.
 *   - `invite_accepted` (`updated` only): the invited person accepted and became active. There is no approval to name,
 *     so `approvalId` is absent (a value is refused); `actorId` is the person themselves.
 *
 * A role define changes what every current holder can do without touching their records, so identity publishes one
 * `updated` (cause `approval`) per current holder of the role, with `changedFields` exactly `['permissions']`. The
 * holder's record version does not move, so that update also carries `roleId` and `roleVersion` (the role's version
 * after the define) and its business key is `identity.staff.updated:<staffId>:<version>:role:<roleId>:<roleVersion>`.
 * `roleId` and `roleVersion` are required on such an update and refused on every other payload.
 *
 * Only the NAMES of the changed fields ride on the bus: no value, email, password, secret or token. A consumer re-reads
 * the record through contracts.
 */
export const STAFF_CHANGED_FIELDS = ['status', 'roleIds', 'displayName', 'email', 'permissions'] as const;
export const STAFF_CHANGE_CAUSES = ['approval', 'invite_accepted'] as const;

const staffChangeCommon = {
  staffId: z.string().min(1).max(128),
  /** The staff member who made the change (on `invite_accepted`, the person who accepted). */
  actorId: z.string().min(1).max(128),
  changedFields: z
    .array(z.enum(STAFF_CHANGED_FIELDS))
    .max(STAFF_CHANGED_FIELDS.length)
    .refine((fields) => new Set(fields).size === fields.length, 'a field is named twice'),
  /** The staff record's version after the change; part of the business key. */
  version: z.string().regex(/^(?:0|[1-9]\d*)$/),
  at: z.string().datetime({ offset: true }),
  /** Permissions-only update from a role redefine: the role redefined and its version after it. Absent otherwise. */
  roleId: z.string().min(1).max(128).optional(),
  roleVersion: z
    .string()
    .regex(/^(?:0|[1-9]\d*)$/)
    .optional(),
};

type StaffChangeShape = {
  readonly cause: string;
  readonly changedFields: readonly string[];
  readonly roleId?: string;
  readonly roleVersion?: string;
};

/**
 * `roleId` and `roleVersion` go together, exactly on a permissions-only update (`changedFields` is `['permissions']`)
 * of a four-eyes change; `created`, `deleted` and an accepted invite never are one.
 */
function staffRoleRedefineRule(redefineAllowed: boolean) {
  return (payload: StaffChangeShape, ctx: z.RefinementCtx): void => {
    const permissionsOnly = payload.changedFields.length === 1 && payload.changedFields[0] === 'permissions';
    const hasRole = payload.roleId !== undefined || payload.roleVersion !== undefined;
    if (permissionsOnly && !(redefineAllowed && payload.cause === 'approval')) {
      ctx.addIssue({ code: 'custom', path: ['changedFields'], message: 'a permissions-only change is a role redefine update' });
    } else if (permissionsOnly && (payload.roleId === undefined || payload.roleVersion === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['roleId'], message: 'a permissions-only update names the role and its version' });
    } else if (!permissionsOnly && hasRole) {
      ctx.addIssue({ code: 'custom', path: ['roleId'], message: 'roleId and roleVersion are only on a permissions-only update' });
    }
  };
}

const staffChangeByApproval = z.object({
  ...staffChangeCommon,
  cause: z.literal('approval'),
  /** The identity action approval a second person gave and this change consumed. */
  approvalId: z.string().min(1).max(128),
});

const staffChangeByInviteAccepted = z.object({
  ...staffChangeCommon,
  cause: z.literal('invite_accepted'),
  /** No approval is spent when a person accepts their own invite. Present at all is refused. */
  approvalId: z.undefined().optional(),
});

export const staffCreated = defineEvent(
  'identity',
  'staff',
  'created',
  1,
  staffChangeByApproval.superRefine(staffRoleRedefineRule(false)),
  'A named person was invited as staff under a four-eyes approval (OPS-admin-access-03). They hold no access until they accept.',
);

export const staffUpdated = defineEvent(
  'identity',
  'staff',
  'updated',
  1,
  z.discriminatedUnion('cause', [staffChangeByApproval, staffChangeByInviteAccepted]).superRefine(staffRoleRedefineRule(true)),
  "A staff member's status, roles or permissions changed (OPS-admin-access-03): accepted an invite, or under a four-eyes approval was disabled, given or lost a role, or had a role of theirs redefined.",
);

export const staffDeleted = defineEvent(
  'identity',
  'staff',
  'deleted',
  1,
  staffChangeByApproval.superRefine(staffRoleRedefineRule(false)),
  'A staff record was removed under a four-eyes approval (OPS-admin-access-03). The customer account, if any, is untouched.',
);

// ── ledger (§4.2) ────────────────────────────────────────────────────────────

export const ledgerTxPosted = defineEvent(
  'ledger',
  'tx',
  'posted',
  1,
  z.object({
    txId: z.string().guid(),
    module: z.string(),
    reason: z.string(),
    /** Hash chain link — consumers can verify the book independently. */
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

/**
 * An incomplete reconciliation run: Postgres or the connection failed before a
 * verdict. Emitted on every such run, including the one that freezes posting
 * after N consecutive failures (`reconcile_unproven`, D-128). Not a drift.
 * svc-ops stores each one as a platform incident (OPS-reconciliation-04); the freeze itself does not depend on it.
 */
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

/**
 * ONE subject for both directions, deliberately.
 *
 * `VERBS` is a closed list and holds no honest past tense for un-freezing, so
 * the alternative was either widening the event vocabulary or publishing a
 * thaw on a subject named `.frozen` — a subject that lies about its payload.
 *
 * The better reason is the consumer's: an alerting consumer subscribed to a
 * freeze-only subject would raise the alarm and never learn it was cleared.
 * One subject carrying the state means nothing can subscribe to half of it.
 */
export const ledgerFreezeUpdated = defineEvent(
  'ledger',
  'freeze',
  'updated',
  1,
  z
    .object({
      frozen: z.boolean(),
      /** Null only when `frozen` is false — an unexplained freeze is unactionable. */
      reason: z.string().min(1).nullable(),
      /**
       * WHO. An operator's principal id, `reconciliation` for the automatic
       * self-freeze, or `env:LEDGER_POSTING_ENABLED` for a boot-time freeze.
       * Never anonymous: the most consequential switch in the OS must always
       * name the thing that threw it.
       */
      actor: z.string().min(1),
      changedAt: z.string().datetime({ offset: true }),
    })
    .refine((p) => !p.frozen || p.reason !== null, {
      message: 'unexplained freeze is unactionable',
      path: ['reason'],
    }),
  'Ledger posting was frozen or thawed. Durable state, not a process signal — every replica reads the same row (§4.2).',
);

// ── token (§4.3) ─────────────────────────────────────────────────────────────

export const stakeCreated = defineEvent(
  'token',
  'stake',
  'created',
  1,
  z.object({
    stakeId: z.string().guid(),
    userId: userIdSchema,
    amount: amountSchema,
    tier: z.enum(['flex', 'm3', 'm12']),
    unlocksAt: z.string().datetime({ offset: true }).nullable(),
  }),
  'Stake opened — gates launchpad allocations, OTC access, premium lobbies, vendor slots.',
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

// ── bank (§8.1) ──────────────────────────────────────────────────────────────

/**
 * A margin call was raised on a collateralised loan.
 *
 * This subject exists so that RAISING a call and TELLING the borrower stay two
 * separable facts. svc-bank writes the call durably — a `loan_margin_calls` row
 * whose grace clock gates liquidation — and publishes this. Whether the borrower
 * was actually reached is svc-notify's answer, recorded per channel, and it is
 * allowed to be "no". A borrower disputing a liquidation is owed both halves of
 * that story, and a single subject meaning "borrower notified" would have
 * destroyed the second half.
 *
 * `sequence` is the per-loan call number and the business key: a redelivered
 * call 3 of loan X must not notify twice. It sits on the payload rather than
 * only in the producer's idempotency key because the CONSUMER needs to dedupe
 * on it too, and a consumer cannot see a header it was not given.
 *
 * NOT a money event — nothing moved. `cureCollateralAmount` is what the borrower
 * would have to ADD to clear the call: a decimal string, like every other amount
 * on this bus.
 */
export const bankMarginCalled = defineEvent(
  'bank',
  'margin_call',
  'created',
  1,
  z.object({
    loanId: z.string().guid(),
    userId: userIdSchema,
    /** Per-loan call number, from 1. The business key for at-least-once delivery. */
    sequence: z.number().int().min(1),
    ltvBps: z.number().int().min(0),
    /** Collateral to ADD to return to target LTV. Not a balance, not a movement. */
    cureCollateralAmount: amountSchema,
    collateralAssetId: assetIdSchema,
    calledAt: z.string().datetime({ offset: true }),
    /** When grace ends and the liquidation ladder may act. */
    graceExpiresAt: z.string().datetime({ offset: true }),
  }),
  'A loan crossed the margin-call threshold. The call is durable at the producer whether or not anyone was reached (§8.1).',
);

/**
 * A support request was resolved. The business key for at-least-once delivery is the ticket: a request
 * asks for its rating once (`rating-request:<ticketId>`), however many times this is delivered.
 *
 * Carries no money and no request text, only who to ask and when it was solved.
 */
export const supportTicketResolved = defineEvent(
  'support',
  'ticket',
  'resolved',
  1,
  z.object({
    ticketId: z.string().guid(),
    /** The person who raised the request, i.e. whom to ask for a rating. */
    userId: userIdSchema,
    resolvedAt: z.string().datetime({ offset: true }),
  }),
  'A support request was resolved. The owner can now rate it; svc-notify turns this into the rating request.',
);

/**
 * A paper strategy run filled an order that a fill alert watches (AL-live-06, AL-alerts-01). svc-quant derives a paper
 * run's fills from the exchange's own closed candles; its alert sweep publishes one of these per fill and alert, keyed
 * `quant.fill:<alertId>:<runId>:<n>`, so a crash between publish and mark publishes the same `eventId` again and
 * svc-notify, which turns it into one inbox notice, writes it once.
 *
 * `mode` is always `paper`: nothing here is a real order, and no notice may read as one. Carries ids, decimal strings and
 * the message the person's own template rendered from the allow-listed fields; never source code, keys or a balance.
 * `channels` are the out-of-app channels the person chose for this strategy; the in-app notice is written regardless.
 */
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

// ── blueprint (§7.1) ─────────────────────────────────────────────────────────
//
// Doctrine §0.7 governs these payloads as much as any UI string: nothing here
// names the intelligence behind a profile. §10 governs their contents — no
// payload on this bus carries profile axes, birth data, or anything else
// derived from what a user told the session. Consumers that need the profile
// read it through packages/contracts under the user's own authority.

const crewRoleSchema = z.enum(['anchor', 'scout', 'builder', 'catalyst']);

export const blueprintCreated = defineEvent(
  'blueprint',
  'blueprint',
  'created',
  1,
  z.object({
    blueprintId: z.string().guid(),
    userId: userIdSchema,
    /** Which engine build produced it. Profiles are comparable only within a version. */
    engineVersion: z.string().min(1),
    visibility: z.enum(['private', 'crew', 'public']),
  }),
  "An Identity Blueprint exists. svc-identity sets profiles.blueprint_id on this signal — svc-blueprint never writes another service's tables (§2).",
);

export const blueprintDeleted = defineEvent(
  'blueprint',
  'blueprint',
  'deleted',
  1,
  z.object({
    blueprintId: z.string().guid(),
    userId: userIdSchema,
    erasedAt: z.string().datetime({ offset: true }),
  }),
  'Hard delete (§7.2 "deletion truly cascades"). svc-identity clears profiles.blueprint_id; every consumer drops cached profile data. Idempotent on user id.',
);

export const crewMemberCreated = defineEvent(
  'blueprint',
  'crew_member',
  'created',
  1,
  z.object({
    crewId: z.string().guid(),
    userId: userIdSchema,
    role: crewRoleSchema,
    crewSize: z.number().int().min(1),
    matchRunId: z.string().guid(),
  }),
  'Crew placement. svc-academy routes the lobby, svc-agents opens the crew channel.',
);

// ── matching (§5.1) ──────────────────────────────────────────────────────────

export const orderAccepted = defineEvent(
  'matching',
  'order',
  'accepted',
  1,
  z.object({ orderId: engineOrderIdSchema, marketId: z.string(), sequence: z.number().int() }),
  'Engine admitted an order to the book.',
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
    /**
     * Engine book sequence — public-tape uniqueness / ordering, not fill identity.
     * Fill identity is `fillSettled.fillId` (`engineFillIdSchema`).
     */
    sequence: z.number().int(),
    ts: z.string().datetime({ offset: true }),
    /**
     * Matching STP account ids (users: userId; house MM: `house:market-maker`).
     * Optional for catalog roll-forward with older producers; svc-trade recovery
     * needs makerAccountId for house MM seed makers (no trade.orders row).
     */
    makerAccountId: z.string().min(1).optional(),
    takerAccountId: z.string().min(1).optional(),
  }),
  'A match occurred. svc-trade turns this into a tradeFill ledger recipe.',
);

export const orderCancelled = defineEvent(
  'matching',
  'order',
  'cancelled',
  1,
  z.object({
    orderId: engineOrderIdSchema,
    marketId: z.string(),
    remainingQty: amountSchema,
    sequence: z.number().int(),
    // Why it left: the engine's cancel reason (`expired` for a GTD/GTT at its expiry). Absent from older producers;
    // a consumer reads absent as a plain cancel.
    reason: z.string().min(1).optional(),
  }),
  'Order left the book — svc-trade releases the ledger hold.',
);

/**
 * A stop order's trigger fired (J-cex-spot-06 #6). The price that reached the stop is `referencePrice`, read from
 * `triggerBy` (the last trade, or the mark or index price). What the activated order then did follows as its own
 * `orderFilled` / `orderCancelled` events at later sequences; a trigger whose order could not go on is followed by a
 * cancel with reason `trigger_rejected`. Evidence for "why did my stop fire, and at what price": moves no money.
 *
 * Idempotency key: `matching.order.triggered:<marketId>:<sequence>`.
 */
export const orderTriggered = defineEvent(
  'matching',
  'order',
  'triggered',
  1,
  z.object({
    orderId: engineOrderIdSchema,
    marketId: z.string(),
    /** The activation's book sequence: the order's fills and cancels from this trigger come after it. */
    sequence: z.number().int(),
    triggerBy: z.enum(['last', 'mark', 'index']),
    stopPrice: amountSchema,
    /** The reference price that reached the stop when it fired. */
    referencePrice: amountSchema,
    ts: z.string().datetime({ offset: true }),
  }),
  'A stop order fired. svc-trade records when and at what price, so the order says why it went to the book.',
);

/**
 * A spread order matched (CB-otc-16). One event per spread fill, carrying every
 * leg, so svc-trade posts one hold release and one fill for the whole spread and
 * never a partial leg. A spread fill is NOT an `orderFilled`: the spread price
 * may be zero or negative, and the legs only mean something together.
 *
 * Idempotency key: `matching.spread.filled:<spreadId>:<sequence>`.
 */
export const spreadFilled = defineEvent(
  'matching',
  'spread',
  'filled',
  1,
  z.object({
    spreadId: z.string().min(1),
    makerOrderId: engineOrderIdSchema,
    takerOrderId: engineOrderIdSchema,
    makerAccountId: z.string().min(1),
    takerAccountId: z.string().min(1),
    takerSide: z.enum(['buy', 'sell']),
    /** Spread price: Σ side × ratio × leg price from the buyer's view. May be zero or negative. */
    price: signedAmountSchema,
    qty: amountSchema,
    /** Engine book sequence of the spread's own book. */
    sequence: z.number().int(),
    ts: z.string().datetime({ offset: true }),
    /** Every leg, filled in full at the listed ratio. Legs sum to the spread price exactly. */
    legs: z
      .array(
        z.object({
          symbol: z.string().min(1),
          takerSide: z.enum(['buy', 'sell']),
          qty: amountSchema,
          price: amountSchema,
        }),
      )
      .min(2),
  }),
  'A spread order matched with every leg filled at its ratio. svc-trade turns it into one hold release and one fill per side.',
);

/**
 * User-visible order lifecycle (svc-trade).
 *
 * Matching's `orderFilled` / `orderCancelled` are engine facts without a user
 * id. Private order streams and mobile clients need a trade-owned signal that
 * names the owner. This is that signal — not a money path, not a balance.
 */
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

/**
 * User-visible fill (svc-trade). Private streams fan this to the fill owner only.
 * Distinct from matching.order.filled (engine fact, no user id on the wire).
 *
 * `fillId` is the engine fill identity (UUID, required). `sequence` is the
 * book counter for that market — it must not be reused as a second fill id.
 */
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
    /** Book sequence for the market. Not fill identity. */
    sequence: z.number().int(),
    ts: z.string().datetime({ offset: true }),
  }),
  'svc-trade settled a fill for a user — private WS only.',
);

/**
 * User-visible futures position (svc-trade). Private WS fans this to the owner.
 *
 * Published by svc-trade's futures engine: `position-service` on every position
 * transition and `tick-stores` on liquidation. `/private/stream` fans it to the
 * owner, and `ws-private-orders-positions` is a live durable consumer.
 *
 * THIS DOCSTRING USED TO SAY THE OPPOSITE — "until that engine exists nothing
 * emits this event". The engine does exist and two call sites had been emitting
 * for some time. The gate below cannot catch that: `positionUpdated` is wired at
 * both ends, so `event-wiring` passes and always would have. Only prose can be
 * wrong in this direction, which is exactly why it was worth correcting — a
 * catalog read as the map of what is wired is worth nothing if an entry
 * volunteers that it is dark while it is running.
 */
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
    /** Absolute contract size — decimal string, never a JS number. */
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
    /** Cumulative funding paid (positive) or received (negative) as decimal string. */
    fundingPaid: signedAmountSchema,
    /** Set when status=closing — futures-namespaced refuse code; null otherwise. */
    closingReason: z.string().nullable().optional(),
    ts: z.string().datetime({ offset: true }),
  }),
  'svc-trade futures position changed — private WS fans this to the owning principal only.',
);

/**
 * One change in the balance of one asset on a person's own venue account, as the venue reports it (J-cex-spot-15 #9).
 * Published by svc-trade's venue balance watch; `/private/stream?channel=balances` fans it to the owner only.
 *
 * Not a money path: INTAFACED holds none of it and the ledger posts nothing. The venue is the record of the balance;
 * `total` is the venue's own new total for the asset. `changeId` is a business key: the venue's own id for the record
 * that changed the balance (a deposit's reference, a fill's trade id) with the account and the asset, so the same
 * change always carries the same id and a consumer ignores a repeat. `source` names what changed it; `other` is a
 * change the venue reported no record for, keyed by the account's own count of changes for that asset.
 */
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
    /** The venue's own id for the record behind the change; null for `other`. */
    sourceId: z.string().nullable(),
    /** The change, signed. */
    change: signedAmountSchema,
    /** The venue's new total for the asset after this change. */
    total: amountSchema,
    ts: z.string().datetime({ offset: true }),
  }),
  "A person's own venue balance changed — private WS fans this to the owning principal only.",
);

// ── protocol (§17.4 · Protocol Plane, non-custodial) ─────────────────────────
//
// Every event below is an OBSERVATION of chain state, not a record of something
// the platform did. Note what none of them carry: no balance, no key material,
// no amount that moved. The Protocol Plane holds nothing, so there is nothing
// of the user's for these payloads to describe (§16.9, §22).

const evmAddressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'must be a 20-byte hex address');
const bytes32Schema = z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'must be 32 bytes of hex');
/** Wei — an integer decimal string. Never a number; 2^53 wei is 0.009 ETH. */
const weiSchema = z.string().regex(/^\d+$/, 'wei must be a non-negative integer string');

export const protocolAccountCreated = defineEvent(
  'protocol',
  'account',
  'created',
  1,
  z.object({
    chainId: z.number().int().positive(),
    account: evmAddressSchema,
    /** The user's key. The only key with power over this account. */
    owner: evmAddressSchema,
    userSalt: bytes32Schema,
    txHash: bytes32Schema,
    /** Absent for an account never linked to an INTAFACED profile — which is allowed. */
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
    /** keccak256 of the full scope — the commitment the account stores. */
    specHash: bytes32Schema,
    validAfter: z.number().int().min(0),
    validUntil: z.number().int().positive(),
    /** A CAP on native value, in wei. Not an amount that moved. */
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
    /** The owner, or the session key retiring itself. Nobody else can. */
    revokedBy: evmAddressSchema,
    txHash: bytes32Schema,
  }),
  'A session key was revoked on chain. Consumers stop routing agent execution through it.',
);

// ── agents (§8.2) ────────────────────────────────────────────────────────────

/**
 * Note what these payloads do NOT carry: no prompt, no completion text, no
 * model identifier. Doctrine §0.7 keeps third-party system names out of
 * anything that ships, and §10 keeps user content out of general stores — a
 * durable event stream is both. Consumers get the routing task, the counts and
 * the codes; anything more detailed is a query against `agent_actions` under
 * the caller's own authorisation.
 */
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
    /** Routing task id — configuration, never a product name. */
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
    /** Guardrail code, e.g. 'agents.tool_not_declared'. */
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
    /** The ledger idempotency key — the reconciliation handle. */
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
    /** The business key, one per agent and month: `agents.usage_alert:<agent id>:<YYYY-MM>`. */
    alertKey: z.string().min(1).max(200),
    userId: userIdSchema,
    /** The person's own agent whose spend this month reached the alert. */
    agentId: z.string().guid(),
    /** The UTC month, `YYYY-MM`. */
    month: z.string().regex(/^\d{4}-\d{2}$/),
    /** The alert the person set, and what the agent had spent this month when it was reached. Not a balance. */
    alertAt: amountSchema,
    spent: amountSchema,
    assetId: assetIdSchema,
    /** Whether the person also asked for this alert by email. */
    email: z.boolean(),
  }),
  'An own agent’s spend this month reached the alert its owner set. Published once per agent and month, so the owner is told once.',
);

/**
 * A rule held one of a person's own agent's tool calls for their approval (AG-approvals-01, J-agents-05 #4). The tool
 * has not run. It carries the tool id and the request, never the call's input: what the agent wants to write is the
 * person's content, read in the Approvals inbox under their own authorisation.
 */
export const agentAlertFired = defineEvent(
  'agents',
  'alert',
  'triggered',
  1,
  z.object({
    /** The business key, one per rule and window: `agents.alert:<rule id>:<window start>`. */
    alertKey: z.string().min(1).max(200),
    alertId: z.string().guid(),
    /** The operator who stored the rule: the alert goes to their inbox. */
    userId: userIdSchema,
    ruleName: z.string().min(1).max(80),
    measure: z.enum(['refusal_rate', 'failure_rate', 'cost']),
    /** Decimal strings, never numbers: percent of the window's actions for a rate, the fee asset for cost. */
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
    /** The approval request, and its business key: one notice per request, however often it is sent. */
    requestId: z.string().guid(),
    userId: userIdSchema,
    /** The person's own agent whose call is held. */
    agentId: z.string().guid(),
    sessionId: z.string().guid(),
    /** The held tool's id, e.g. `support.ticket.comment`. */
    tool: z.string().min(1).max(120),
    /** When the request stops waiting and reads expired, ISO 8601. */
    expiresAt: z.string().datetime(),
  }),
  'An own agent’s tool call waits for its owner’s approval. Published once per request, so the owner is told once.',
);

/**
 * A background run of a person's agent session took its last step (AG-sessions-04, J-agents-06 #2). svc-notify writes
 * the inbox row, once per run, linking to the run's page with its result, and tries the out-of-app channel the person
 * asked for, whose delivery is recorded even when no vendor is set. Carries ids and the channel only, never the reply.
 */
export const agentRunCompleted = defineEvent(
  'agents',
  'run',
  'completed',
  1,
  z.object({
    /** The background run, and its business key: one notice per run, however often it is sent. */
    runId: z.string().guid(),
    userId: userIdSchema,
    sessionId: z.string().guid(),
    agentId: z.string().min(1).max(120),
    /** The out-of-app channel the person asked to be told on; `inapp` asks for the inbox row alone. */
    notice: z.enum(['inapp', 'email', 'sms', 'push']),
    finishedAt: z.string().datetime(),
  }),
  'A background run of an agent session finished. Published once per run, so the person is told once.',
);

// ── p2p (§6.2) ───────────────────────────────────────────────────────────────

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
    /** When the buyer must have paid by. Escrow never waits indefinitely. */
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
    /** Seconds from escrow to release — feeds the maker's reputation. */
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
    /**
     * Version 2 (P-trade-orders-23): both parties ride on the payload so svc-notify can tell the
     * counterparty, not only the opener. Optional until svc-p2p fills them (its own PR); a consumer
     * that needs them skips a payload without them rather than guessing a recipient.
     */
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
    /** Version 2 (P-trade-orders-23): both parties get the ruling. Optional until svc-p2p fills them. */
    buyerId: userIdSchema.optional(),
    sellerId: userIdSchema.optional(),
    /**
     * Who ruled. Kept a non-empty string rather than a user id so a ruling by a named
     * principal stays publishable; the former `system:p2p-backstop` timer is gone
     * (svc-p2p `state.ts` header), so in practice this is the moderator's id.
     */
    moderatorId: z.string().min(1),
    resolution: z.enum(['release', 'refund']),
    /** True when the backstop timer ruled rather than a human. */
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
    /** Version 2 (P-trade-orders-23): both parties get the expiry notice. Optional until svc-p2p fills them. */
    buyerId: userIdSchema.optional(),
    sellerId: userIdSchema.optional(),
    from: z.string(),
    outcome: z.enum(['released', 'refunded', 'voided', 'disputed']),
  }),
  'A deadline passed and the timeout path acted. Every live state has a clock, and every clock acts.',
);

/**
 * P-trade-orders-23. The spec names these `p2p.trade.fiat_sent` and `p2p.chat.message`; the subject
 * law is <service>.<entity>.<verb> with a closed verb list, so they are spelled with the verb last
 * (`sent`, added to VERBS with `escalated`). No message text rides on the bus: the chat body stays in
 * svc-p2p, and a notice only says a message is waiting.
 */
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

/**
 * P-trade-orders-15 / J-p2p-02 #2: the buyer reminded the seller to check the payment and release. Numbered from 1 per
 * order (`n`); the owner's wait and count bound how many there are. Consumers dedupe on tradeId and n.
 */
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

/**
 * P-ads-merchant-18 / J-p2p-04 #4: the maker removed the last payment method some active sell ads could be paid with,
 * confirmed, and those ads were paused in the same transaction (reason `method_removed`). One event per removal: an
 * instrument is removed once, so consumers dedupe on instrumentId. The maker re-adds a method and resumes the ads.
 */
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

/**
 * P-ads-merchant-22 / J-p2p-12 #4: a trader posted a new public ad, and this is the notice owed to one person who follows
 * them. One event per (ad, follower): an ad is posted once and an edit sends nothing, so consumers dedupe on offerId and
 * followerId. Only what the follower needs to find the ad rides here; the ad itself stays in svc-p2p.
 */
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

/**
 * P-ads-merchant-19 / J-p2p-04 #5: a party to an order reported a sensitive remark in its payment note, and a case was
 * opened. One case per (order, reporter): consumers dedupe on caseId. The remark itself never travels on the bus; the
 * reported party is told a case was opened about their order, and staff read the case in svc-p2p.
 */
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

export const p2pChatMessageSent = defineEvent(
  'p2p',
  'chat_message',
  'sent',
  1,
  z.object({
    tradeId: z.string().guid(),
    messageId: z.string().guid(),
    senderId: userIdSchema,
    recipientId: userIdSchema,
    sentAt: z.string().datetime({ offset: true }),
  }),
  'A trade chat message was sent. Carries no message text; the recipient reads it in the order chat.',
);

/** Shared with P-order-02. Appeal-status notices go to both parties. */
export const p2pDisputeEscalated = defineEvent(
  'p2p',
  'dispute',
  'escalated',
  1,
  z.object({
    disputeId: z.string().guid(),
    tradeId: z.string().guid(),
    buyerId: userIdSchema,
    sellerId: userIdSchema,
    escalatedBy: z.string().min(1),
    escalatedAt: z.string().datetime({ offset: true }),
  }),
  'A dispute was escalated to the next review level. Escrow stays locked; both parties are told.',
);

export const p2pQuoteExpired = defineEvent(
  'p2p',
  'quote',
  'expired',
  1,
  z.object({
    quoteId: z.string().guid(),
    userId: userIdSchema,
    expiredAt: z.string().datetime({ offset: true }),
  }),
  'A P2P quote passed its firm window unaccepted. Nothing is bound; the requester is told to re-quote.',
);

/**
 * The skip reason ids svc-trade writes on its skip log (CB-copy-11). Ids only: the screen and the notice turn them into
 * words. `refused` is any other typed refusal of the mirror; its words name no raw code.
 */
export const COPY_SKIP_REASON_IDS = [
  'paused',
  'stopped',
  'lead_stopped',
  'platform_paused',
  'risk_control',
  'insufficient_funds',
  'max_copy_total',
  'copy_slippage_exceeded',
  'per_contract_cap',
  'daily_cap',
  'position_closed',
  'refused',
] as const;

/** Why a follow stopped copying. Ids only, never a raw refusal code. */
export const COPY_STOP_REASON_IDS = ['follower', 'lead_stopped', 'risk_control', 'permission_ended'] as const;

/** A lowercase reason id (`order_rejected`), never a sentence or a raw service code. */
const copyReasonIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z][a-z0-9_]*$/);
/** svc-trade's follow id: today a uuid, stored as text, so any id without blanks or separators beyond `: . _ -`. */
const copyFollowIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9:._-]*$/);

export const copySkipped = defineEvent(
  'trade',
  'copy',
  'skipped',
  1,
  z.object({
    followId: copyFollowIdSchema,
    followerId: userIdSchema,
    leaderId: userIdSchema,
    leaderFillId: engineFillIdSchema,
    reason: z.enum(COPY_SKIP_REASON_IDS),
    skippedAt: z.string().datetime({ offset: true }),
  }),
  'A follow did not copy one leader fill. svc-trade writes the skip row first and publishes after commit; there is one per follow and leader fill, so consumers dedupe on (followId, leaderFillId). The follower is told the reason.',
);

export const copyFailed = defineEvent(
  'trade',
  'copy',
  'failed',
  1,
  z.object({
    followId: copyFollowIdSchema,
    followerId: userIdSchema,
    leaderId: userIdSchema,
    leaderFillId: engineFillIdSchema,
    reason: copyReasonIdSchema,
    failedAt: z.string().datetime({ offset: true }),
  }),
  'A copy order was placed for a leader fill and did not complete. No funds move on this event; consumers dedupe on (followId, leaderFillId). The reason is an open id because order refusals grow with the engine; a consumer words the ids it knows and gives a general notice for the rest. The follower is told the reason.',
);

export const copyStopped = defineEvent(
  'trade',
  'copy',
  'stopped',
  1,
  z.object({
    followId: copyFollowIdSchema,
    followerId: userIdSchema,
    leaderId: userIdSchema,
    reason: z.enum(COPY_STOP_REASON_IDS),
    closeOnly: z.boolean(),
    stoppedAt: z.string().datetime({ offset: true }),
  }),
  'A follow stopped copying new leader fills. With closeOnly it still mirrors closes of what it already holds. A stop is one-way (close-only can only become left), so consumers dedupe on (followId, closeOnly). The follower is told the reason.',
);

/**
 * A recurring buy found too little free quote on the person's own venue account for a slot and was suspended
 * (J-copy-bots-otc-16 #6). No funds move: the slot bought nothing. svc-trade publishes once per rule and slot, after the
 * status moved, so consumers dedupe on (ruleId, slot). The person is told once; funds arriving resume the rule.
 */
export const recurringBuySuspended = defineEvent(
  'trade',
  'recurring_buy',
  'paused',
  1,
  z.object({
    ruleId: copyFollowIdSchema,
    userId: userIdSchema,
    slot: z.number().int().min(0),
    asset: z.string().regex(/^[A-Z0-9]{2,20}$/),
    amount: z.string().regex(/^[0-9]+(\.[0-9]+)?$/),
    free: z.string().regex(/^[0-9]+(\.[0-9]+)?$/),
    suspendedAt: z.string().datetime({ offset: true }),
  }),
  'A recurring buy was suspended for insufficient funds at one slot. No funds move; consumers dedupe on (ruleId, slot). The person is told once.',
);

/**
 * A delisting INTAFACED scheduled for a market on an outside venue it routes customers' own orders to (J-cex-spot-16 #8).
 * Our listing record only: the venue's own state is the venue's. No funds move and no order is touched.
 */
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
      // A HIP-3 market keeps its DEX before a colon (`xyz:TSLA-PERP`).
      .regex(/^(?:[a-z0-9]{1,15}:)?[A-Z0-9][A-Z0-9/._-]*$/),
    delistsAt: z.string().datetime({ offset: true }),
    scheduledAt: z.string().datetime({ offset: true }),
    /** The business key the one customer notice is filed under: `venue-delisting:<venueId>:<symbol>:<delistsAt>`. */
    noticeKey: z.string().min(1).max(256),
  }),
  'Two operators scheduled the date a venue market leaves the routed list. svc-trade writes the listing version and the notice row first and publishes after commit, republishing until it is sent; consumers dedupe on (noticeKey), so customers get one dated notice per market and date.',
);

/**
 * A margin or liquidation-risk alert on an isolated position on the person's own venue account (J-derivatives-06 #6):
 * one crossing of a level, with the venue's figures at it. No funds move and nothing is sent to the venue.
 */
export const venueRiskAlerted = defineEvent(
  'trade',
  'venue_risk_alert',
  'crossed',
  1,
  z.object({
    /** The business key the one notice is filed under: `risk:<user>:<venue>:<owner>:<symbol>:<sequence>`. */
    alertKey: z.string().min(1).max(256),
    userId: userIdSchema,
    symbol: z.string().min(1).max(64),
    kind: z.enum(['margin', 'margin_call', 'liquidation']),
    asset: z.string().min(1).max(32),
    /** Decimal strings, never numbers: the margin level, or a ratio in percent for a margin call or the liquidation alert. */
    level: z.string().regex(/^\d{1,40}(\.\d{1,18})?$/),
    marginWithResult: z.string().regex(/^-?\d{1,40}(\.\d{1,18})?$/),
    marginRatio: z
      .string()
      .regex(/^\d{1,40}(\.\d{1,18})?$/)
      .nullable(),
    /** What a margin call asks: the margin to add for the ratio to come back to its level; null for a margin alert. */
    asked: z
      .string()
      .regex(/^\d{1,40}(\.\d{1,18})?$/)
      .nullable(),
    raisedAt: z.string().datetime({ offset: true }),
  }),
  'One crossing of a margin or liquidation-risk level on a venue position. svc-trade writes the alert row first and publishes after commit, republishing until it is sent; consumers dedupe on (alertKey), so the person gets one alert per crossing.',
);

/**
 * A linked venue account's margin use crossed one of the owner's margin-use levels (#12388): the warning that is on for
 * every account a person's own wallet signed for, cross and isolated alike, with nothing to turn on. One crossing, with
 * the venue's figures at it. No funds move and nothing is sent to the venue.
 */
export const venueMarginUseWarned = defineEvent(
  'trade',
  'venue_margin_use',
  'crossed',
  1,
  z.object({
    /** The business key the one notice is filed under: `margin-use:<user>:<venue>:<owner>:<sub-account or ->:<level>:<crossing>`. */
    alertKey: z.string().min(1).max(256),
    userId: userIdSchema,
    owner: z.string().min(1).max(64),
    subAccount: z.string().min(1).max(64).nullable(),
    /** Decimal strings, never numbers: the level in percent, and the venue's margin use in percent at the crossing. */
    level: z.string().regex(/^\d{1,40}(\.\d{1,18})?$/),
    marginUse: z.string().regex(/^\d{1,40}(\.\d{1,18})?$/),
    /** The venue's used margin and the account's value (equity), in `asset`. */
    marginUsed: z.string().regex(/^-?\d{1,40}(\.\d{1,18})?$/),
    accountValue: z.string().regex(/^-?\d{1,40}(\.\d{1,18})?$/),
    asset: z.string().min(1).max(32),
    /** True on a TEST venue: the notice says TEST. */
    test: z.boolean(),
    raisedAt: z.string().datetime({ offset: true }),
  }),
  'One crossing of an owner margin-use level on a linked venue account, on by default. svc-trade publishes before it records the crossing, republishing until it is recorded; consumers dedupe on (alertKey), so the person gets one warning per crossing.',
);

/**
 * The person's weekly Profit lock on their own venue account reached its target (J-wallet-26 #2): the week's realised
 * profit as the venue reports it, the share to lock and the cold wallet it would go to. Nothing moves: the withdrawal is
 * the person's own, signed later in their wallet, or never.
 */
export const venueProfitLockReady = defineEvent(
  'trade',
  'venue_profit_lock',
  'crossed',
  1,
  z.object({
    /** The business key the one message is filed under: `profit-lock:<user>:<venue>:<owner>:<week start>`. */
    offerKey: z.string().min(1).max(256),
    userId: userIdSchema,
    asset: z.string().min(1).max(32),
    /** Decimal strings, never numbers. */
    profit: z.string().regex(/^\d{1,40}(\.\d{1,18})?$/),
    target: z.string().regex(/^\d{1,40}(\.\d{1,18})?$/),
    /** In percent. */
    share: z.string().regex(/^\d{1,3}(\.\d{1,18})?$/),
    amount: z.string().regex(/^\d{1,40}(\.\d{1,18})?$/),
    coldWallet: z.string().regex(/^0x[0-9a-f]{40}$/),
    weekFrom: z.string().datetime({ offset: true }),
    raisedAt: z.string().datetime({ offset: true }),
  }),
  'A weekly Profit lock reached its target. svc-trade writes the offer row first and publishes after commit, republishing until it is sent; consumers dedupe on (offerKey), so the person gets one message per week.',
);

export const projectionUpdated = defineEvent(
  'indexer',
  'projection',
  'updated',
  1,
  z.object({
    marketId: z.string().min(1).max(64),
    sequence: z.number().int(),
    fromSequence: z.number().int(),
    bids: z.array(z.tuple([z.string(), z.string()])),
    asks: z.array(z.tuple([z.string(), z.string()])),
  }),
  'Indexer projection as market-data absolute totals. Empty arrays are empty, not a live $0 book. Venue ABI is not invented here.',
);

export const personalRequestCreated = defineEvent(
  'bank',
  'personal_request',
  'created',
  1,
  z.object({
    requestId: z.string().guid(),
    payerUserId: userIdSchema,
    payeeHandle: z.string().min(1).max(32),
    amount: amountSchema,
    assetId: assetIdSchema,
    note: z.string().max(140).nullable(),
    expiresAt: z.string().datetime({ offset: true }),
    /** 1 when the request is opened. 2 and up are reminds. */
    sequence: z.number().int().min(1),
  }),
  'Someone was asked to pay a personal request. svc-notify writes pay.request_created for the payer.',
);

export const personalRequestSettled = defineEvent(
  'bank',
  'personal_request',
  'settled',
  1,
  z.object({
    requestId: z.string().guid(),
    payeeUserId: userIdSchema,
    payerHandle: z.string().min(1).max(32),
    amount: amountSchema,
    assetId: assetIdSchema,
    ledgerTxId: z.string().min(1).max(128),
  }),
  'A personal request was paid by transfers.toUser. svc-notify writes pay.request_paid for the payee.',
);

/**
 * PP-send-request-18. Receipts. One fact per event: svc-notify writes pay.transfer_sent for the
 * sender and pay.transfer_received for the recipient from the same posted transfer, so neither
 * party can get a receipt the other does not. The in-app notice is always written; email and SMS
 * copies follow each person's orders setting. Published by svc-bank
 * from its outbox: the posted row records the notice as owed in the same UPDATE that marks it
 * `posted`, and stays owed until the bus takes it; a lost consumer ack never changes money.
 */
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
    /** The ledger transaction of a send on the custodial layer; null when the partner bank moved it. */
    ledgerTxId: z.string().min(1).max(128).nullable(),
    /** The partner bank's move of a send it holds the money for (OWNER 226); absent or null on the custodial layer. */
    partnerMoveId: z.string().min(1).max(128).nullable().optional(),
    postedAt: z.string().datetime({ offset: true }),
  }),
  'A personal send posted. svc-notify writes pay.transfer_sent for the sender and pay.transfer_received for the recipient.',
);

export const personalRefundPosted = defineEvent(
  'bank',
  'personal_refund',
  'posted',
  1,
  z.object({
    refundId: z.string().min(1).max(128),
    /** The transfer being refunded; the refund ledger key is refund:<origTransferId>:<refundId>. */
    origTransferId: z.string().min(1).max(128),
    /** Who sends the money back (the original recipient) and who gets it (the original sender). */
    refunderUserId: userIdSchema,
    refundeeUserId: userIdSchema,
    amount: amountSchema,
    assetId: assetIdSchema,
    ledgerTxId: z.string().min(1).max(128),
    postedAt: z.string().datetime({ offset: true }),
  }),
  'A personal refund posted. svc-notify writes pay.refund_posted for both parties.',
);

export const personalDisputeUpdated = defineEvent(
  'bank',
  'personal_dispute',
  'updated',
  1,
  z.object({
    disputeId: z.string().min(1).max(128),
    activityId: z.string().min(1).max(128),
    userId: userIdSchema,
    /** Null when the counterparty is not a platform user (for example an unclaimed link). */
    counterpartyUserId: userIdSchema.nullable(),
    /** svc-bank's dispute state after the change, as svc-bank names it. Opaque to consumers. */
    status: z.string().min(1).max(32),
    /** Monotonic per dispute; consumers dedupe on (disputeId, sequence) as well as the event id. */
    sequence: z.number().int().min(1),
    changedAt: z.string().datetime({ offset: true }),
  }),
  'A personal Pay dispute changed state. svc-notify writes pay.dispute_changed for the opener and the counterparty.',
);

/**
 * BK-acct-10 (J-bank-06 #6). Standing-order notices (the spec's `bank.scheduled.reminder/failed`, named with the
 * subject law's verbs). svc-bank records each notice as owed in its own outbox
 * (`bank.scheduled_notices`, one row per schedule, occurrence and kind) and publishes it until the bus takes it, so a
 * retried job never tells a person twice and a lost publish is sent again. Neither moves value: the run that failed has
 * already been recorded, and a reminder is about a run that has not happened.
 */
export const bankScheduledReminder = defineEvent(
  'bank',
  'scheduled_reminder',
  'triggered',
  1,
  z.object({
    noticeId: z.string().guid(),
    userId: userIdSchema,
    scheduleId: z.string().guid(),
    /** Periods since the schedule's start; with `scheduleId` it names the one run this reminds of. */
    occurrence: z.number().int().min(0),
    dueAt: z.string().datetime({ offset: true }),
    /** What the order will try to move, as it stands when the reminder is sent. */
    amount: amountSchema,
    assetId: assetIdSchema,
    /** The lead time the person chose, in hours. */
    leadHours: z.number().int().min(1),
  }),
  'A standing order runs within the lead time its owner chose. svc-notify writes bank.scheduled_reminder for that person.',
);

export const bankScheduledFailed = defineEvent(
  'bank',
  'scheduled_run',
  'failed',
  1,
  z.object({
    noticeId: z.string().guid(),
    userId: userIdSchema,
    scheduleId: z.string().guid(),
    occurrence: z.number().int().min(0),
    /** What the run tried to move. Nothing was posted. */
    amount: amountSchema,
    assetId: assetIdSchema,
    /** Why the run was refused, as svc-bank recorded it (for example `ledger.insufficient_funds`). */
    reasonCode: z.string().min(1).max(64),
    failedAt: z.string().datetime({ offset: true }),
  }),
  'A standing order run was refused and posted nothing. svc-notify writes bank.scheduled_failed for its owner.',
);

/**
 * RC-bank-02 (J-bank-13 #7). Cashback earned on one card capture the card partner holds (launch money model, OWNER 226 and
 * 288). INTAFACED holds none of the card's money, so the cashback is never credited to a balance: svc-bank records it
 * once per authorisation (`bank.card_cashback`, `paid_by = 'wallet'`) at the rate of the person's rank card tier, and
 * announces it until the bus takes it. svc-campaigns' earning rules owe it in USDC (`rewardOwe`, our liability) and its
 * payer pays it to the person's own connected wallet. Keyed by the authorisation, so a redelivery owes nothing twice.
 */
export const bankCardCashbackEarned = defineEvent(
  'bank',
  'card_cashback',
  'earned',
  1,
  z
    .object({
      /** The card authorisation whose capture earned it; one cashback per authorisation. */
      authorizationId: z.string().guid(),
      cardId: z.string().guid(),
      userId: userIdSchema,
      /** What the partner captured, in the card's asset. */
      spend: amountSchema,
      /** The cashback earned on it, in the same asset: spend x rate, rounded down. */
      cashback: amountSchema,
      assetId: assetIdSchema,
      /** The rank card tier and its rate in basis points, as svc-bank read them at the capture. */
      tier: z.string().min(1).max(32),
      rateBps: z.number().int().min(1).max(10_000),
      earnedAt: z.string().datetime({ offset: true }),
    })
    .strict(),
  "Cashback was earned on a partner-held card capture. svc-campaigns owes it in USDC and pays it to the person's own wallet.",
);

// ── core-ops: platform alert rules (OPS-alerts-01) ───────────────────────────

const alertRuleIdSchema = z.string().guid();
/** Stable identity of one alert instance: the rule's id and the hash of its label set. */
const alertInstanceSchema = z.string().regex(/^[a-f0-9]{64}$/, 'instance is a sha-256 of the label set');

export const coreOpsAlertRuleUpdated = defineEvent(
  'core-ops',
  'alert_rule',
  'updated',
  1,
  z.object({
    ruleId: alertRuleIdSchema,
    /** The rule's version after this change. Every save keeps a version; a retired rule is restored, never destroyed. */
    version: z.number().int().min(1),
    change: z.enum(['created', 'updated', 'paused', 'resumed', 'retired', 'restored']),
    /** The signed individual operator. Never a shared credential. */
    actor: z.string().min(1),
    changedAt: z.string().datetime({ offset: true }),
  }),
  'A platform alert rule was created, edited, paused, resumed, retired or restored. A new version row exists for it.',
);

export const coreOpsAlertOpened = defineEvent(
  'core-ops',
  'alert',
  'opened',
  1,
  z.object({
    ruleId: alertRuleIdSchema,
    instance: alertInstanceSchema,
    /** The stored evaluation counter of this instance, not a clock, so a restarted evaluator re-derives the same key. */
    epoch: z.number().int().min(0),
    /** `firing` once the pending period has passed; `error` and `no_data` raise an alert about the rule itself. */
    state: z.enum(['firing', 'error', 'no_data']),
    openedAt: z.string().datetime({ offset: true }),
  }),
  'A platform alert instance started firing. Business key ops:alert:opened:<ruleId>:<instance>:<epoch>; consumers are idempotent on it.',
);

export const coreOpsAlertResolved = defineEvent(
  'core-ops',
  'alert',
  'resolved',
  1,
  z.object({
    ruleId: alertRuleIdSchema,
    instance: alertInstanceSchema,
    epoch: z.number().int().min(0),
    resolvedAt: z.string().datetime({ offset: true }),
  }),
  'A platform alert instance returned to normal. Carries the ruleId, instance and epoch of the opened event it closes. Its own business key is ops:alert:resolved:<ruleId>:<instance>:<epoch>, so the bus never drops it as a duplicate of the open.',
);

export const coreOpsAlertPolicyUpdated = defineEvent(
  'core-ops',
  'alert_policy',
  'updated',
  1,
  z.object({
    version: z.number().int().min(1),
    /** The signed individual operator. Never a shared credential. */
    actor: z.string().min(1),
    changedAt: z.string().datetime({ offset: true }),
  }),
  'A platform alert routing tree was saved. Business key ops:alert-policy:<version>. The tree itself is the durable row.',
);

// ── core-ops: on-call alert groups (OPS-oncall-01) ───────────────────────────

/** An alert group id as svc-ops stores it. Acknowledge, resolve and silence are idempotent on ops:alert-group:<group>:<action>:<n>. */
const alertGroupIdSchema = z.string().min(1).max(128);

export const coreOpsAlertGroupOpened = defineEvent(
  'core-ops',
  'alert_group',
  'opened',
  1,
  z.object({
    groupId: alertGroupIdSchema,
    /** The escalation chain that starts for this group; null when none is attached (the group still shows as firing). */
    chainId: z.string().min(1).max(128).nullable(),
    labels: z.array(z.string().min(1).max(128)),
    openedAt: z.string().datetime({ offset: true }),
  }),
  'An on-call alert group started firing. Its escalation chain, if any, starts now.',
);

export const coreOpsAlertGroupUpdated = defineEvent(
  'core-ops',
  'alert_group',
  'updated',
  1,
  z.object({
    groupId: alertGroupIdSchema,
    action: z.enum(['acknowledged', 'silenced', 'unsilenced', 'restarted', 'escalated']),
    /** The per-group action counter n of the business key ops:alert-group:<group>:<action>:<n>. */
    sequence: z.number().int().min(1),
    /** The signed operator, or the chain step id for an escalation. */
    actor: z.string().min(1),
    changedAt: z.string().datetime({ offset: true }),
  }),
  'An on-call alert group was acknowledged, silenced, unsilenced, restarted or escalated a step. An acknowledgement stops the chain.',
);

export const coreOpsAlertGroupResolved = defineEvent(
  'core-ops',
  'alert_group',
  'resolved',
  1,
  z.object({
    groupId: alertGroupIdSchema,
    sequence: z.number().int().min(1),
    /** The signed operator, or `auto` when every alert in the group returned to normal. */
    actor: z.string().min(1),
    resolvedAt: z.string().datetime({ offset: true }),
  }),
  'An on-call alert group was resolved. Its chain stops; a new firing opens a new group.',
);

// ── core-ops: reconciliation alerts (OPS-reconciliation-04) ──────────────────

/**
 * A reconciliation alert as svc-ops stores it: one per control, failing asset and period. Every change carries the
 * alert's change counter, so the business key ops:reconciliation-alert:<alertId>:<sequence> is unique per change and a
 * consumer that receives one twice applies it once. Ids and states only: no amount, account or customer data.
 */
const reconciliationAlertIdSchema = z.string().guid();
const reconciliationAlertSequenceSchema = z.number().int().min(1);
const reconciliationAlertStateSchema = z.enum(['open', 'acknowledged', 'snoozed', 'resolved', 'accepted']);
/** The states an alert can be in after each transition: an unsnooze returns it to open or acknowledged. */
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
      /** The ledger reconciliation control and the run that raised the alert. */
      controlId: z.string().uuid(),
      runId: z.string().guid(),
      /** The failing asset; null when the run failed with no asset to name, or could not finish. */
      assetId: assetIdSchema.nullable(),
      periodStart: z.string().datetime({ offset: true }),
      periodEnd: z.string().datetime({ offset: true }),
      /** `fail`: the books disagree, raised to finance. `error`: the run could not finish, raised to the platform team. */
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
      /** `reopened`: a repeat failure in the same period reopened a resolved alert; the actor is then `auto`. */
      transition: z.enum(['acknowledged', 'snoozed', 'unsnoozed', 'reopened']),
      state: reconciliationAlertStateSchema,
      /** The signed operator, or `auto` for a change the evaluator made. Never a shared credential. */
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
      /** `fixed`: an operator linked the corrective ledger transactions. `auto`: a later run of the same control and period passed. */
      resolution: z.enum(['fixed', 'auto']),
      /** The corrective ledger transaction ids, each checked to exist; empty for `auto`. */
      correctiveTxIds: z.array(z.string().guid()).max(20),
      /** The run that passed, for `auto`; null for `fixed`. */
      passingRunId: z.string().guid().nullable(),
      /** The signed operator, or `auto`. */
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
      /** The operator who asked to accept the discrepancy and the different operator who approved it. */
      requestedBy: z.string().min(1),
      approvedBy: z.string().min(1),
      /** sha-256 of the evidence frozen at acceptance, so a later read can prove it is unchanged. */
      evidenceHash: z.string().regex(/^[a-f0-9]{64}$/, 'evidenceHash is a sha-256'),
      /** sha-256 of the required note: the event proves a note was written without carrying its text. */
      noteHash: z.string().regex(/^[a-f0-9]{64}$/, 'noteHash is a sha-256'),
      acceptedAt: z.string().datetime({ offset: true }),
    })
    .refine((p) => p.requestedBy !== p.approvedBy, { message: 'the approver must be a second operator', path: ['approvedBy'] }),
  'A reconciliation discrepancy was accepted with a note, frozen evidence and a second approver. Never changes a balance. Business key ops:reconciliation-alert:<alertId>:<sequence>.',
);

// ── core-ops: compliance cases (OPS-cases-01) ────────────────────────────────

export const coreOpsComplianceCaseCreated = defineEvent(
  'core-ops',
  'compliance_case',
  'created',
  1,
  z.object({
    caseId: z.string().min(1).max(128),
    inboxId: z.string().min(1).max(128),
    kind: z.enum(['screening_hit', 'kyc_review', 'network_flag', 'manual']),
    /** Opaque subject id. Never a PII payload. */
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
    /** Definitions are versioned; business key compliance:queue:<name>:<version>. */
    version: z.number().int().min(1),
    change: z.enum(['defined', 'favourited', 'unfavourited']),
    actor: z.string().min(1),
    changedAt: z.string().datetime({ offset: true }),
  }),
  'A compliance inbox was defined or its favourite flag changed.',
);

// ── core-ops: joint restore (OPS-ledger-desk-05) ─────────────────────────────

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

// ── pay: custody audit log (W-security-accounts-05) ─────────────────────────

/** The kinds of wallet and custody action the audit log records. */
export const CUSTODY_AUDIT_CATEGORIES = ['withdrawal', 'address_change', 'limit_change', 'freeze', 'policy_change'] as const;
export const custodyAuditCategorySchema = z.enum(CUSTODY_AUDIT_CATEGORIES);
export type CustodyAuditCategory = z.infer<typeof custodyAuditCategorySchema>;

/**
 * One append-only audit entry. `entryKey` is the producer's business key (for example
 * `pay:withdrawal:requested:<withdrawalId>`): the store keeps one row per key, so the same fact published twice is one
 * entry. A withdrawal entry must name its request id. Client context fields are null when the action had no client
 * (a system job), never guessed. No amount is carried: the ledger is the record of value, this is the record of who did what.
 */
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

export const payCustodyAuditCreated = defineEvent(
  'pay',
  'custody_audit',
  'created',
  1,
  custodyAuditEntryPayloadSchema,
  'A wallet or custody action (withdrawal, address change, limit change, freeze, policy change) was recorded for the append-only audit log behind /custody-ops. Deduplicated by entryKey.',
);

// ── pay: a crypto deposit was credited (W-deposit-05, W-deposit-09) ─────────

/**
 * One crypto deposit the ledger has credited to the customer's available balance. Published by svc-pay after the
 * deposit row turned `credited` (the ledger post is the credit; this only says it happened). svc-pay records that it
 * announced the row and announces again any credited row it has not recorded, so a crash after the credit still reaches
 * the customer. Business key `pay:deposit-credit:posted:<depositId>`; a consumer keys its notice on `depositId`.
 */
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

// ── pay: a customer withdrawal moved to a new status (W-withdraw-06, ENGINE W-1) ─

/**
 * The customer withdrawal status vocabulary (ENGINE W-1). svc-pay's `WITHDRAWAL_STATUSES` is the same twelve words, and
 * its transition table decides which moves are legal; this list only fixes the words on the wire.
 */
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

/**
 * One move of a customer withdrawal, published by svc-pay after the move committed (the row and, for a hold, settle or
 * reverse, the ledger post are the record; this only says it happened). `seq` counts the withdrawal's moves from 1, in
 * the order svc-pay committed them, so a withdrawal that goes back into review or is retried after a proved refusal is
 * a new move, never a repeat of an earlier one. A new withdrawal's first move has `from` null and is `requested`.
 * `attempt` is the rail attempt the move belongs to. `failureCode` is the stored cause when there is one: required on
 * `failed` and `rejected`, and carried on any other status that has one (a `needs_review` after an unknown send). Business
 * key `pay:withdrawal-status:<withdrawalId>:<seq>`: the same move published twice is one fact, and a consumer keys on
 * (withdrawalId, seq). No amount is carried: the ledger is the record of value.
 */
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

export const payWithdrawalStatusUpdated = defineEvent(
  'pay',
  'withdrawal_status',
  'updated',
  1,
  payWithdrawalStatusUpdatedPayloadSchema,
  'A customer withdrawal moved to a new status (requested, held, broadcast, settled, failed and the rest of ENGINE W-1). One event per move; deduplicated by (withdrawalId, seq).',
);

// ── academy: a moderator deleted a learner's discussion posts (AC-rooms-02, J-academy-18) ─

/**
 * A moderator deleted one of a learner's posts in a course discussion, or every post of theirs in one course, with a
 * reason. svc-academy keeps the event row and sends this once the bus is reachable (its outbox); svc-notify tells the
 * author in their notification tray. One event per moderation event: consumers dedupe on eventId. Who reported the post
 * never rides here. No money moves.
 */
export const academyDiscussionPostDeleted = defineEvent(
  'academy',
  'discussion_post',
  'deleted',
  1,
  z.object({
    eventId: z.string().guid(),
    authorId: userIdSchema,
    courseTitle: z.string().min(1).max(200),
    posts: z.number().int().positive(),
    reason: z.string().min(1).max(500),
  }),
  "A moderator deleted a learner's discussion post, or every post of theirs in one course, with a reason. One event per moderation event; deduplicated by eventId.",
);

// ── The registry ─────────────────────────────────────────────────────────────

export const EVENT_CATALOG = {
  xpEarned,
  rankUpdated,
  userCreated,
  referralCreated,
  kycApproved,
  kycSubmitted,
  kycRejected,
  kycInfoRequested,
  securityFactorChanged,
  deathNoticeCreated,
  deathNoticeConfirmed,
  selfFreezeApplied,
  supportAccountFrozen,
  staffAccountFrozen,
  staffCreated,
  staffUpdated,
  staffDeleted,
  ledgerTxPosted,
  ledgerReconciliationFailed,
  ledgerReconciliationRunFailed,
  ledgerFreezeUpdated,
  coreOpsAlertRuleUpdated,
  coreOpsAlertOpened,
  coreOpsAlertResolved,
  coreOpsAlertPolicyUpdated,
  coreOpsAlertGroupOpened,
  coreOpsAlertGroupUpdated,
  coreOpsAlertGroupResolved,
  coreOpsReconciliationAlertOpened,
  coreOpsReconciliationAlertUpdated,
  coreOpsReconciliationAlertResolved,
  coreOpsReconciliationAlertAccepted,
  coreOpsComplianceCaseCreated,
  coreOpsComplianceInboxUpdated,
  coreOpsRestoreStarted,
  coreOpsRestoreCompleted,
  coreOpsRestoreFailed,
  payCustodyAuditCreated,
  payDepositCreditPosted,
  payWithdrawalStatusUpdated,
  stakeCreated,
  buybackExecuted,
  bankMarginCalled,
  supportTicketResolved,
  quantOrderFilled,
  personalRequestCreated,
  personalRequestSettled,
  personalTransferPosted,
  personalRefundPosted,
  personalDisputeUpdated,
  bankScheduledReminder,
  bankScheduledFailed,
  bankCardCashbackEarned,
  blueprintCreated,
  blueprintDeleted,
  crewMemberCreated,
  orderAccepted,
  orderFilled,
  orderCancelled,
  orderTriggered,
  spreadFilled,
  orderUpdated,
  fillSettled,
  positionUpdated,
  venueBalanceChanged,
  protocolAccountCreated,
  protocolSessionKeyCreated,
  protocolSessionKeyCancelled,
  agentActionCompleted,
  agentActionRejected,
  agentUsageSettled,
  agentUsageAlertCrossed,
  agentAlertFired,
  agentApprovalRequested,
  agentRunCompleted,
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
  academyDiscussionPostDeleted,
  p2pRemarkCaseOpened,
  p2pChatMessageSent,
  p2pDisputeEscalated,
  p2pQuoteExpired,
  copySkipped,
  copyFailed,
  copyStopped,
  recurringBuySuspended,
  venueDelistingScheduled,
  venueRiskAlerted,
  venueMarginUseWarned,
  venueProfitLockReady,
  projectionUpdated,
} as const;

export type EventCatalog = typeof EVENT_CATALOG;
export type EventName = keyof EventCatalog;
export type PayloadOf<K extends EventName> = z.infer<EventCatalog[K]['schema']>;

export const ALL_EVENTS: readonly EventDef[] = Object.values(EVENT_CATALOG);

export function eventBySubject(s: string): EventDef | undefined {
  return ALL_EVENTS.find((e) => e.subject === s);
}

// ── Declared wiring sockets ──────────────────────────────────────────────────

/**
 * AN EVENT WITH NO PUBLISHER, OR NO SUBSCRIBER — SAID OUT LOUD.
 *
 * The bus could not tell anyone that a declared subject had no producer, no
 * consumer, or a schema neither side agreed on. Three separate audits arrived
 * at the same shape from three directions, and every one of them found it by
 * accident:
 *
 *   · `bankMarginCalled` was a complete, correct event with a complete, correct
 *     consumer and NOTHING THAT PUBLISHED IT. svc-notify logged a warning about
 *     a consumer it could not attach on every boot since it shipped. CLOSED —
 *     svc-bank owns INTAFACED_BANK and publishes the call.
 *   · `xpEarned` was published by two services and read by none. The tracker
 *     called `p2p.reputation` done on the strength of it "feeding the same XP
 *     graph"; the graph was fed by a direct call and this stream was discarded.
 *     CLOSED — svc-identity subscribes (`subscribeXpEvents`), and the tracker
 *     row is now true rather than nearly true.
 *   · `orderFilled` lost account ids to a stale build, because `z.object()`
 *     strips unknown keys and says nothing.
 *
 * All three are kept here after the fact, because the SHAPE is what this list
 * exists for and every one of them was found by accident rather than on purpose.
 *
 * An unwired event is RECORDED HERE, with a reason a human wrote and a CLASS.
 * No CI check reads the code against this list since the event-wiring gate was
 * removed: svc-notify logs an undeclared consumer at ERROR and counts it on
 * /ready at boot, and a journey that needs the event fails.
 *
 * THE RULES, because a socket list rots into a suppression list otherwise:
 *
 *   1. A reason names WHAT is missing and WHY it is acceptable today. "TODO",
 *      "later" and "not yet" are not reasons; the gate rejects a reason under
 *      40 characters for exactly that.
 *   2. Deleting the event is never how an entry leaves this list. An orphan is
 *      a finding — sometimes a deliberate socket waiting for its publisher, as
 *      `bankMarginCalled` is. Wiring it is how it leaves.
 *   3. `satisfies` below is load-bearing: an entry naming an event that does
 *      not exist is a compile error, so this list cannot outlive its catalog.
 *
 * Recorded here does NOT mean healthy — it means known, attributed, and
 * reviewable in one place. Read it as the bus's list of things it cannot do yet.
 */
/**
 * WHICH KIND OF UNWIRED THIS IS (ADR D-S-13, Accepted 2026-08-04).
 *
 * The eighteen entries below all carried a written reason, and the reasons were
 * candid to the point of shouting. They were also counted identically, so one
 * clean line covered both "the stream is a durable record ahead of its first
 * reader" and "a borrower is never told their loan is being margin-called".
 *
 * A WRITTEN REASON PROVES SOMEBODY THOUGHT ABOUT IT. IT DOES NOT PROVE THE
 * ANSWER WAS YES. The class is where the answer goes.
 *
 * The test is not "is there a consumer". It is: does anyone — user or operator —
 * currently hold a belief that the missing wiring would have to deliver?
 *
 *   A  Record ahead of its reader. Nothing depends on the consumer existing and
 *      nothing claims it does. A true socket, legitimate indefinitely; building
 *      the consumer later is additive.
 *
 *   B  A promise with no delivery. Something a user or operator can already
 *      observe is premised on the missing consumer. NOT a socket — a defect,
 *      accurately described in the register of a design note. `event-wiring`
 *      FAILS on one. It leaves by being wired, or by becoming C.
 *
 *   C  Owned and unbuilt, AND the gap is disclosed wherever a user could
 *      otherwise be misled. The disclosure has to exist IN CODE — a reason
 *      field claiming the gap is disclosed is not a disclosure.
 *
 * Descriptions state what the system is for; sockets state what is not built.
 * NEITHER IS EDITED TO MATCH THE OTHER, and neither is softened to make an
 * entry classify better. A reason that reads as a bug report is doing its job.
 */
export type SocketClass = 'A' | 'B' | 'C';

export interface WiringSocket {
  /** The catalog key. Checked against `EventName` by `satisfies`. */
  readonly event: EventName;
  /** Which end is missing. */
  readonly missing: 'publisher' | 'subscriber';
  /** A, B or C. Not optional — see `SocketClass`. The gate rejects an entry without one. */
  readonly class: SocketClass;
  /** Why that is acceptable today, and what would close it. */
  readonly reason: string;
}

export const WIRING_SOCKETS = [
  {
    event: 'staffCreated',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the OPS-admin-access-03 contracts PR. svc-identity publishes it from an outbox row in the staff change transaction (svc-identity PR, next). The staff record is a durable row the console reads through contracts, so nothing waits on the event.',
  },
  {
    event: 'staffCreated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No subscriber yet (OPS-admin-access-03): the console re-reads the roster through contracts and the audit entry is written in the same transaction, so no one is promised anything off this stream. A record ahead of its reader.',
  },
  {
    event: 'staffUpdated',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the OPS-admin-access-03 contracts PR. svc-identity publishes it from an outbox row in the staff change transaction (svc-identity PR, next). The staff record is a durable row the console reads through contracts, so nothing waits on the event.',
  },
  {
    event: 'staffUpdated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No subscriber yet (OPS-admin-access-03): the console re-reads the roster through contracts and the audit entry is written in the same transaction, so no one is promised anything off this stream. A record ahead of its reader.',
  },
  {
    event: 'staffDeleted',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the OPS-admin-access-03 contracts PR. svc-identity publishes it from an outbox row in the staff change transaction (svc-identity PR, next). The staff record is a durable row the console reads through contracts, so nothing waits on the event.',
  },
  {
    event: 'staffDeleted',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No subscriber yet (OPS-admin-access-03): the console re-reads the roster through contracts and the audit entry is written in the same transaction, so no one is promised anything off this stream. A record ahead of its reader.',
  },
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
    event: 'kycInfoRequested',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the I-kyc-compliance-01 events PR. svc-identity publishes it from an outbox row after the case transition commits (svc-identity PR, next). The case is a durable row that /verification and the compliance queue read.',
  },
  {
    event: 'kycInfoRequested',
    missing: 'subscriber',
    class: 'A',
    reason:
      'No subscriber yet: svc-notify writes the information-request notice in its own PR. No publisher exists yet either, so no customer is promised a notice.',
  },
  {
    event: 'spreadFilled',
    missing: 'subscriber',
    /**
     * CLASS A. svc-trade consumes it with its spread place door and spread holds
     * (CB-otc-16, svc-trade half). Until that door exists nothing can place a
     * spread order, so no spread fill can exist without its consumer.
     */
    class: 'A',
    reason:
      'svc-trade subscribes when it gains the spread place door and spread holds; svc-matching only admits spread orders from svc-trade, so a fill cannot occur before its money consumer exists.',
  },
  // ── no publisher ───────────────────────────────────────────────────────────
  //
  // `bankMarginCalled` was here, and was the reason this section existed: a
  // complete event with a complete svc-notify consumer that parked on a stream
  // no service had ever created. svc-bank now owns `INTAFACED_BANK` and publishes
  // the call — see crates/svc-bank/src/loans/ports.rs. That
  // entry left by being wired, not by being reworded.
  //
  // `buybackExecuted` is the current occupant. The catalog event stays; emitting
  // it from svc-token would claim a buy the ledger never posted.
  {
    event: 'projectionUpdated',
    missing: 'publisher',
    class: 'A',
    reason:
      'Publisher waits on a non-zero INDEXER_VENUE_ADDRESS emitting the existing chain/evm/abi.ts surface (socket.clob-contracts). Zero venue / blank RPC is indexer.stream_unwired on the tRPC stream door — Chain.vue names that refuse. This subject is not a licence to invent a venue ABI. Empty deltas stay empty.',
  },
  {
    event: 'buybackExecuted',
    missing: 'publisher',
    /**
     * CLASS A. Nothing observes a buy that did not happen. svc-token
     * refuse-closes recordBuyback rather than emit; a buyback ledger-client
     * recipe PR owns the publisher. No user or operator surface is premised
     * on this subject firing.
     */
    class: 'A',
    reason:
      'Publisher waits on a buyback ledger recipe. svc-token refuse-closes recordBuyback with token.buyback_tokens_unmoved rather than emit buybackExecuted for a buy that did not happen — no existing ledger-client recipe books tokensBought (burn spends fee-funded engine; mintEmission prints supply). Nothing observes a buy that did not happen; the recipe PR owns the publisher.',
  },

  // ── no subscriber ──────────────────────────────────────────────────────────
  //
  // `xpEarned` was here, and was Class B: PUBLISHED INTO THE VOID by svc-p2p and
  // svc-trade, with the producers' idempotency keys already shaped to match
  // `identity.xp_events.idempotency_key` — a handshake with a consumer that did
  // not exist, while users earned XP that never counted. svc-identity now
  // subscribes (services/svc-identity/src/events.ts, `subscribeXpEvents`). The
  // entry is deleted rather than reworded: an entry leaves this list by being
  // wired, and a socket must not outlive the gap it describes.
  {
    event: 'ledgerTxPosted',
    missing: 'subscriber',
    /**
     * CLASS A. The reason states the test and passes it: "Nothing today derives
     * state from it, and nothing claims to." The hash chain and 90-day retention
     * mean a consumer built later replays from the start — additive, not owed.
     */
    class: 'A',
    reason:
      'THE money event, published by svc-ledger on every value movement, with no consumer in this repo. §10 asks for it to exist and be replayable, and it is: the stream retains 90 days and carries the hash chain, so an audit or read-model consumer can be built later and replay from the start. Nothing today derives state from it, and nothing claims to.',
  },
  {
    event: 'ledgerReconciliationFailed',
    missing: 'subscriber',
    /**
     * CLASS A. The freeze is performed in-process by svc-ledger; the event is the
     * external announcement, not the mechanism. Nothing is protected by the
     * consumer that does not exist.
     */
    class: 'A',
    reason:
      'svc-ledger publishes when snapshot and replay disagree, but the freeze it triggers is performed by svc-ledger itself in-process — the event is the external announcement, not the mechanism. It stays unconsumed until the alerting path (§4.2 "pages the operator") is built, and the freeze does not depend on that path existing.',
  },
  {
    event: 'coreOpsAlertRuleUpdated',
    missing: 'publisher',
    class: 'A',
    reason:
      'svc-ops publishes it once the alert rule store lands (OPS-alerts-01, next PR). Rule state is a durable versioned row, so nothing has to subscribe to stay correct; the audit trail and the admin list read the rows.',
  },
  {
    event: 'coreOpsAlertOpened',
    missing: 'publisher',
    class: 'A',
    reason:
      'svc-ops publishes it from the alert evaluator (OPS-alerts-01, next PR). The state is a durable row; the routing consumer that notifies staff is OPS-alerts-02, so there is no subscriber yet.',
  },
  {
    event: 'coreOpsAlertPolicyUpdated',
    missing: 'publisher',
    class: 'A',
    reason:
      'svc-ops writes it to ops.alert_outbox in the same transaction as the routing tree (OPS-alerts-02), like the other alert events. No relay drains that outbox onto the bus yet; the tree is the durable row the desk reads.',
  },
  {
    event: 'coreOpsAlertPolicyUpdated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'svc-ops writes the routing tree and this outbox row in one transaction (OPS-alerts-02). Nothing subscribes: the desk reads the stored tree. A later notifier can replay ops:alert-policy:<version>.',
  },
  {
    event: 'coreOpsAlertResolved',
    missing: 'publisher',
    class: 'A',
    reason:
      'svc-ops publishes it from the alert evaluator (OPS-alerts-01, next PR), closing the opened event with the same business key. Its routing consumer is OPS-alerts-02.',
  },
  {
    event: 'coreOpsAlertRuleUpdated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'Nothing needs to react to a rule change: the rule store is a durable versioned row and the admin list reads it. The subject exists so the audit trail and a later routing consumer (OPS-alerts-02) can follow without polling.',
  },
  {
    event: 'coreOpsAlertOpened',
    missing: 'subscriber',
    class: 'A',
    reason:
      'The routing consumer that tells staff is OPS-alerts-02 and does not exist yet. The alert is a durable row that /alerts lists, so nothing is promised to anyone by this event today.',
  },
  {
    event: 'coreOpsAlertResolved',
    missing: 'subscriber',
    class: 'A',
    reason:
      'Same as the opened event: the resolving consumer is OPS-alerts-02. The alert row carries the resolved state, which /alerts reads.',
  },
  {
    event: 'coreOpsAlertGroupOpened',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the OPS-oncall-01 events PR. svc-ops publishes it when the alert group store lands (svc-ops PR, next). The group is a durable row that /oncall reads.',
  },
  {
    event: 'coreOpsAlertGroupOpened',
    missing: 'subscriber',
    class: 'A',
    reason:
      'The escalation runner lives inside svc-ops and reads the stored group; no other service needs the event yet. Nothing pages anyone on main today, so no one is promised a page by it.',
  },
  {
    event: 'coreOpsAlertGroupUpdated',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the OPS-oncall-01 events PR. svc-ops publishes it when the alert group store lands (svc-ops PR, next). The group is a durable row that /oncall reads.',
  },
  {
    event: 'coreOpsAlertGroupUpdated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'The escalation runner lives inside svc-ops and reads the stored group; no other service needs the event yet. Nothing pages anyone on main today, so no one is promised a page by it.',
  },
  {
    event: 'coreOpsAlertGroupResolved',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the OPS-oncall-01 events PR. svc-ops publishes it when the alert group store lands (svc-ops PR, next). The group is a durable row that /oncall reads.',
  },
  {
    event: 'coreOpsAlertGroupResolved',
    missing: 'subscriber',
    class: 'A',
    reason:
      'The escalation runner lives inside svc-ops and reads the stored group; no other service needs the event yet. Nothing pages anyone on main today, so no one is promised a page by it.',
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
    event: 'projectionUpdated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'NATS fan-out is unbuilt until a venue emits. svc-ws ingestIndexerStream applies market-data deltas or no-ops indexer.stream_unwired — it does not subscribe this subject. Chain.vue reads tRPC stream and names indexer.stream_unwired. Empty stays empty; no invented book.',
  },
  {
    event: 'buybackExecuted',
    missing: 'subscriber',
    /**
     * CLASS A. Nothing is waiting on the announcement. The publisher itself
     * is a socket (no buyback recipe in ledger-client); no consumer is
     * load-bearing.
     */
    class: 'A',
    reason:
      "No service consumes buybackExecuted. The flywheel it would describe is not a live buy — svc-token refuse-closes until a buyback ledger recipe exists — so no consumer is load-bearing; the subject exists so the public burn record (§17.3) can be built from the stream rather than from a query against another service's tables.",
  },
  {
    event: 'crewMemberCreated',
    missing: 'subscriber',
    /**
     * CLASS B, and the one an agent cannot close. RESTORED — it should never have
     * left, and how it left is why this comment is longer than the entry.
     *
     * This entry was DELETED by e1b95844 on the strength of two new files,
     * `svc-academy/src/crew-events.ts` and `svc-agents/src/crew-events.ts`, each
     * exporting a `subscribeCrewMemberCreated` that calls `bus.subscribe`. The
     * wiring gate scanned for the TEXT of a subscribe call, found two, and agreed
     * the gap had closed. Class B count went to zero and the build went green.
     *
     * NEITHER SUBSCRIBER HAS EVER RUN. Nothing imports either file except its own
     * unit test. `svc-academy/src/index.ts` states in its own header that the
     * service has NO BUS CONNECTION AT ALL, so even mounting the import would not
     * give the handler anything to attach to. `svc-agents/src/index.ts` does
     * connect to NATS and never calls `subscribeCrewMemberCreated`. Both handlers
     * write to a process-local `Map`. The described behaviour — a lobby route, a
     * crew channel — is exactly as absent as before the commit that claimed to
     * deliver it, and for a while the event was neither wired NOR recorded here:
     * invisible to the check built to see it, which is strictly worse than the
     * honest entry it replaced.
     *
     * The generated status board (since removed) never stopped saying this event "has no consumer yet". The
     * docs and the runtime agreed the whole time; only the catalog and the gate
     * disagreed.
     *
     * Not reclassifiable to C by an agent: C requires the gap disclosed in code at
     * every surface a user could be misled by, and ADR D-S-13 puts these two
     * consumers on the owner ("services with their own scope questions"). It stays
     * B until the owner rules. Deliberately not softened — and note that softening
     * is not the only way to lose a finding: this one was lost to code that looked
     * like a fix.
     */
    class: 'B',
    reason:
      'The description above names two consumers — "svc-academy routes the lobby, svc-agents opens the crew channel" — and NEITHER RUNS. Each service now has a crew-events.ts exporting subscribeCrewMemberCreated, and nothing imports either one outside its own unit test: svc-academy builds no bus at all (its index.ts says so in as many words), and svc-agents builds one and never calls the subscriber. A defined handler is not a mounted handler. Recorded rather than reworded: the description is the specification those two services owe, and deleting this entry because a subscribe call exists on disk is how the requirement went missing once already.',
  },
  {
    event: 'orderAccepted',
    missing: 'subscriber',
    /**
     * CLASS A. "Genuinely nothing to do with it today": acceptance moves no money,
     * releases no hold, and svc-trade already knows it submitted the order.
     */
    class: 'A',
    reason:
      "svc-matching announces admission to the book; svc-trade consumes only orderFilled and orderCancelled, because acceptance moves no money and releases no hold, and svc-trade already knows it submitted the order. svc-ws publishes book depth from the engine's own snapshots rather than by replaying acceptances. Genuinely nothing to do with it today.",
  },
  {
    event: 'protocolAccountCreated',
    missing: 'subscriber',
    /**
     * CLASS A — classified here, not by the ADR. Checked: the only Protocol Plane
     * surface in the repo (apps/web protocol-plane.tsx) calls exactly two things,
     * protocol.health and protocol.predictAddress, neither of which is derived
     * from this stream; account linkage is read from protocol.smart_accounts
     * through a scoped procedure. No user or operator holds a belief this would
     * have to deliver.
     */
    class: 'A',
    reason:
      "Protocol Plane events are OBSERVATIONS of chain state (§17.4) — the account exists on chain whether or not anything here reads the announcement, and the platform holds no key to it either way. svc-identity links an account through packages/contracts under the user's own authority, not off this stream. Unconsumed by design, not by omission.",
  },
  {
    event: 'protocolSessionKeyCreated',
    missing: 'subscriber',
    /**
     * CLASS A — classified here, not by the ADR. Nothing may consume it, which is
     * stronger than nothing does: a consumer caching session-key scope would be a
     * second, weaker copy of an authority that lives on chain (§16.10). svc-agents
     * has no session-key concept and no chain client at all.
     */
    class: 'A',
    reason:
      'Same shape as protocolAccountCreated: an observation of a grant that is already enforced by the smart account itself. Nothing here may act on it, because a consumer that cached session-key scope would be a second, weaker copy of an authority that lives on chain (§16.10).',
  },
  {
    event: 'protocolSessionKeyCancelled',
    missing: 'subscriber',
    /**
     * CLASS A — classified here, not by the ADR, and the closest call of the nine.
     *
     * The DESCRIPTION above reads "Consumers stop routing agent execution through
     * it", in the present indicative, which is the shape that makes crewMemberCreated
     * a Class B. The difference is who could believe it. There is no agent-routing
     * surface: svc-agents has no session-key concept, no chain client, and does not
     * own tool execution. And doctrine says the consumer should never exist — the
     * revocation binds on chain the moment it is mined, and any future surface must
     * re-read the chain rather than trust this stream. So it is not an owed spec
     * waiting on a service; it is a sentence that outran its own doctrine.
     *
     * Left EXACTLY as written. Editing a description to make a socket classify
     * better is the one move ADR D-S-13 rules out by name.
     */
    class: 'A',
    reason:
      'The revocation is effective on chain the moment it is mined; a consumer would only ever be catching up with a fact that is already binding. It stays unconsumed until there is an agent-routing surface that needs to stop sending — and that surface must re-read the chain anyway rather than trust this stream.',
  },
  {
    event: 'agentUsageSettled',
    missing: 'subscriber',
    /**
     * CLASS A — classified here, not by the ADR. Spend totals shown to a user come
     * from SUM over agents.usage_records, re-priced with the rates settlement uses,
     * and the ledger post precedes this publish. A consumer accumulating these
     * amounts would be a balance outside packages/ledger-client (§0.6) — so the
     * absence is required, not merely tolerated.
     */
    class: 'A',
    reason:
      'The ledger post has already happened when this is published, and it carries the chargeKey precisely so reconciliation can be done against the ledger rather than by accumulating this stream. A consumer that added up these amounts would be a balance outside packages/ledger-client (§0.6), so the absence here is deliberate.',
  },
  {
    event: 'p2pOfferCreated',
    missing: 'subscriber',
    /**
     * CLASS A — classified here, not by the ADR. Every offer surface reads
     * p2p.offers directly through offers.list/offers.get; there is no index,
     * projection or cache anywhere. The shell states in user-facing copy that it
     * has no live channel and the reader must refresh, so no user is promised a
     * feed this stream would have to feed.
     */
    class: 'A',
    reason:
      "The offer book is served from svc-p2p's own tables through packages/contracts; a consumer would be a second copy of a list its owner already answers for. The subject exists so a future search or feed index can be built from the stream instead of reading svc-p2p's tables directly (§2).",
  },
  {
    event: 'p2pDisputeResolved',
    missing: 'subscriber',
    /**
     * CLASS A — classified here, not by the ADR, and this one needed checking
     * rather than reading. A missing notification is exactly where a promise hides.
     * It is not one: packages/i18n has no notify.p2p.dispute.resolved.* key, notify
     * has no notification-type enum and no per-type preference screen anywhere, and
     * svc-notify's README lists the nine subjects it consumes without claiming this
     * one. The escrow movement is separately published as p2pEscrowReleased /
     * p2pEscrowRefunded, which name both parties and ARE fanned out — so both sides
     * are told what happened to their money.
     */
    class: 'A',
    reason:
      "Deliberately NOT fanned out: svc-notify's wiring notes that this payload carries a moderatorId (which may be the system principal `system:p2p-backstop`) and no party ids, so there is no user to notify without inventing one. The escrow movement itself is published separately as p2pEscrowReleased / p2pEscrowRefunded, which do name both sides and ARE consumed.",
  },
  {
    event: 'p2pTradeExpired',
    missing: 'subscriber',
    /**
     * CLASS A — classified here, not by the ADR. Same check, same answer: no i18n
     * key, no declared notification type, no preference surface, and the outcome is
     * also published on a subject that carries both parties and is consumed. The
     * payload names a trade and an outcome, not a user, so a consumer could not
     * address a notification from it without inventing a recipient.
     */
    class: 'A',
    reason:
      "Same reason as p2pDisputeResolved and recorded in svc-notify's wiring comment: the payload names a trade and an outcome, not a user, so nothing can address a notification from it. The outcome it reports is also published on a subject that does carry both parties, so no user-visible fact depends on a consumer here.",
  },
  {
    event: 'personalRefundPosted',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the PP-send-request-18 events PR. svc-bank publishes it through its outbox in the same transaction as the state change (svc-bank PR, next). Money state never waits on it.',
  },
  {
    event: 'personalRefundPosted',
    missing: 'subscriber',
    class: 'A',
    reason:
      'svc-notify writes the refund notice in the PP-send-request-18 svc-notify PR, idempotent by event id. No publisher exists yet, so no user is promised a receipt by this event today.',
  },
  {
    event: 'personalDisputeUpdated',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the PP-send-request-18 events PR. svc-bank publishes it through its outbox in the same transaction as the state change (svc-bank PR, next). Money state never waits on it.',
  },
  {
    event: 'personalDisputeUpdated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'svc-notify writes the dispute-status notice in the PP-send-request-18 svc-notify PR, idempotent by event id. No publisher exists yet, so no user is promised a receipt by this event today.',
  },
  {
    event: 'p2pChatMessageSent',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the P-trade-orders-23 events PR. svc-p2p publishes it through its outbox in the same transaction as the state change (svc-p2p PR, next). Nothing reads it yet, so nothing is waiting on it.',
  },
  {
    event: 'p2pChatMessageSent',
    missing: 'subscriber',
    class: 'A',
    reason:
      'svc-notify turns it into the chat-waiting notice in the P-trade-orders-23 svc-notify PR, idempotent by event id. Until then no publisher exists either, so no user is promised a notice.',
  },
  {
    event: 'p2pTradeReminderSent',
    missing: 'subscriber',
    class: 'A',
    reason:
      "svc-p2p publishes it from its reminder outbox (P-trade-orders-15, J-p2p-02 #2), and the seller sees the reminder on the order itself. svc-notify turns it into the seller's inbox notice in its own PR, idempotent by tradeId and n; until then no inbox notice is promised.",
  },
  {
    event: 'p2pDisputeEscalated',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the P-trade-orders-23 events PR. svc-p2p publishes it through its outbox in the same transaction as the state change (svc-p2p PR, next). Nothing reads it yet, so nothing is waiting on it.',
  },
  {
    event: 'p2pDisputeEscalated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'svc-notify turns it into the appeal-status notice to both parties in the P-trade-orders-23 svc-notify PR, idempotent by event id. Until then no publisher exists either, so no user is promised a notice.',
  },
  {
    event: 'p2pQuoteExpired',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the P-trade-orders-23 events PR. svc-p2p publishes it through its outbox in the same transaction as the state change (svc-p2p PR, next). Nothing reads it yet, so nothing is waiting on it.',
  },
  {
    event: 'p2pQuoteExpired',
    missing: 'subscriber',
    class: 'A',
    reason:
      'svc-notify turns it into the re-quote notice in the P-trade-orders-23 svc-notify PR, idempotent by event id. Until then no publisher exists either, so no user is promised a notice.',
  },
  {
    event: 'copyFailed',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the J-copy-bots-otc-03 events PR. svc-trade publishes it after the failure row commits (svc-trade PR, next). Nothing reads it yet, so nothing is waiting on it.',
  },
  {
    event: 'copyFailed',
    missing: 'subscriber',
    class: 'A',
    reason:
      'svc-notify turns it into the copy failure notice in the J-copy-bots-otc-03 svc-notify change, idempotent on (followId, leaderFillId). Until then no publisher exists either, so no user is promised a notice.',
  },
  {
    event: 'payCustodyAuditCreated',
    missing: 'publisher',
    class: 'A',
    reason:
      'svc-pay publishes it from its outbox when the audit producers land (W-security-accounts-05, service PR). The entry is a durable row keyed by entryKey, so nothing depends on the event existing yet.',
  },
  {
    event: 'payCustodyAuditCreated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'The append-only audit store that /custody-ops reads subscribes in the service PR for W-security-accounts-05. Producers keep the entry as a durable row first, so an entry published before its consumer exists is replayed, not lost.',
  },
  {
    event: 'payWithdrawalStatusUpdated',
    missing: 'publisher',
    class: 'A',
    reason:
      'Declared by the W-withdraw-06 events PR. svc-pay publishes one per move from its outbox in the W-withdraw-06 service PR, next. The withdrawal row is the record, so nothing depends on the event existing yet.',
  },
  {
    event: 'payWithdrawalStatusUpdated',
    missing: 'subscriber',
    class: 'A',
    reason:
      'The customer notice of a withdrawal move subscribes in a later svc-notify change, idempotent on (withdrawalId, seq). The customer reads the status from svc-pay meanwhile, so nobody is promised a notice.',
  },
] satisfies readonly WiringSocket[];

/** The recorded reason a given end of an event is unwired, or null if none. */
export function wiringSocketReason(event: EventName, missing: 'publisher' | 'subscriber'): string | null {
  return WIRING_SOCKETS.find((s) => s.event === event && s.missing === missing)?.reason ?? null;
}
