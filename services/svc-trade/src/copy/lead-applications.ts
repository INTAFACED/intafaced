/**
 * Applying to lead and the founders' lead desk (CB-copy-12, CB-ops-01, J-copy-bots-otc-10).
 *
 * A customer applies under a display name; one open application per person, so a second submit answers the open one.
 * Founders read the queue oldest first. Approving needs the lead criteria (an owner value; unset refuses
 * `trade.copy_lead_criteria_unset`) and a second founder: the first files identity's action approval
 * `trade.copy_lead_approve`, bound to the application, its display name and the criteria in force, and the second
 * approves it there and confirms here, which consumes it once and lists the applicant through the operator leader
 * directory (a self-reported record, nothing computed). A rejection names its reason, and the applicant may apply again
 * once the owner's wait has passed from the decision (TRADE_COPY_LEAD_REAPPLY_WAIT_SECONDS; unset refuses
 * `trade.copy_lead_reapply_wait_unset`). Suspending a listed lead is the directory's own `setLeaderState`, audited there.
 *
 * Nothing here moves money or imports a ledger write. Criteria are shown to the founders, not enforced: the applicant's
 * own track record is not measured yet, so the desk says so instead of inventing one.
 */
import { randomUUID } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import type { Principal } from '@intafaced/auth';
import {
  TradeOpsError,
  consumeApproval,
  payloadHash,
  requireOperator,
  requireOperatorWrite,
  requireReason,
  writeOperatorAudit,
  type ApprovalBook,
} from '../admin/common.js';
import { compare, formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { CopyError } from './errors.js';
import type { CopyOwnerDay } from './follow-rules.js';
import { LeadTrading, type LeadLimits } from './lead-trading.js';
import type { LeaderDirectory } from './leader-directory.js';

export const COPY_LEAD_APPROVE_ACTION = 'trade.copy_lead_approve' as const;

export type LeadApplicationStatus = 'pending' | 'awaiting_second' | 'approved' | 'rejected';

export interface LeadCriteria {
  readonly minTrackRecordDays: number;
  readonly setBy: string;
  readonly setAt: string;
}

/**
 * What the applicant reads of their own application (CB-copy-12): submitted, under review (a first founder approved
 * and a second must confirm), approved, or disapproved with the founders' reason.
 */
export interface MyLeadApplication {
  readonly applicationId: string;
  readonly state: 'submitted' | 'under_review' | 'approved' | 'disapproved';
  readonly displayName: string;
  readonly submittedAt: string;
  readonly reason: string | null;
  /**
   * When a disapproved applicant may apply again: the decision's time plus the owner's wait. Null on any other state,
   * and on a disapproved one while the owner's wait is unset (applying again then refuses by the unset code).
   */
  readonly reapplyAfter: string | null;
}

export interface LeadApplicationView {
  readonly id: string;
  readonly userId: string;
  readonly displayName: string;
  readonly status: LeadApplicationStatus;
  readonly appliedAt: string;
  readonly approvalId: string | null;
  readonly proposedBy: string | null;
  readonly decidedBy: string | null;
  readonly approverId: string | null;
  readonly reason: string | null;
  readonly leaderRef: string | null;
  readonly decidedAt: string | null;
}

export interface LeadListingView {
  readonly leaderRef: string;
  readonly displayName: string;
  readonly state: 'unlisted' | 'listed' | 'suspended' | 'delisted';
  readonly listedAt: string | null;
  readonly stateChangedAt: string;
}

export interface LeadAuditView {
  readonly id: string;
  readonly at: string;
  readonly action: string;
  readonly operatorId: string;
  readonly subject: string;
  readonly reason: string | null;
  /** A lead decision's business key, `copy.ops.decide:<applicationId>:<decision>` (CB-ops-01); null on other rows. */
  readonly key: string | null;
}

/** The business key of one founder decision on one application (CB-ops-01). Its audit row is written once under it. */
export const leadDecisionKey = (applicationId: string, decision: 'approve' | 'reject'): string =>
  `copy.ops.decide:${applicationId}:${decision}`;

export interface LeadDeskDeps {
  readonly sql: Sql;
  readonly approvals: ApprovalBook;
  readonly directory: LeaderDirectory;
  readonly now: () => Date;
  /**
   * The owner's wait, in seconds, between a rejection and a new application from the same person
   * (TRADE_COPY_LEAD_REAPPLY_WAIT_SECONDS). Null or omitted: unset, and every new application after a rejection refuses
   * `trade.copy_lead_reapply_wait_unset`. Blank never means no wait.
   */
  readonly reapplyWaitSeconds?: number | null;
  /**
   * The least USDC the applicant's own venue account must hold, as the venue reports it
   * (TRADE_COPY_LEAD_MIN_VENUE_USDC). Null or omitted: unset, and every application refuses
   * `trade.copy_lead_balance_threshold_unset`.
   */
  readonly minVenueUsdc?: Amount | null;
  /** The leader this person follows now, or null (svc-trade's own follows and leader directory). */
  readonly following: (userId: string) => Promise<LeadFollowing | null>;
  /** The person's own venue account's USDC, as the venue reports it. Throws when the venue does not answer. */
  readonly venueUsdc: (userId: string) => Promise<LeadVenueRead>;
  /**
   * The owner's new-trader mission minimum: the USDC the applicant's own venue account must hold to complete the
   * funding mission (TRADE_COPY_LEAD_MISSION_MIN_USDC, CB-copy-12). Null or omitted: "Not set by the platform", and the
   * mission never counts as done.
   */
  readonly missionMinUsdc?: Amount | null;
  /** The owner's lead limits (CB-copy-16); omitted: every limit unset. */
  readonly limits?: LeadLimits;
  /** When the owner day starts, for the lead daily buy cap; omitted: unset. */
  readonly ownerDay?: CopyOwnerDay;
}

/** The lead account an approved lead reads (CB-copy-18): its listing ref, state and leading instrument list. */
export interface MyLeadAccount {
  readonly leaderRef: string;
  readonly applicationId: string;
  readonly displayName: string;
  readonly state: string;
  readonly instruments: readonly string[];
}

/** One new-trader mission and how far it has come (CB-copy-12). */
export interface LeadMission {
  readonly id: 'apply' | 'fund' | 'listed';
  readonly done: boolean;
  /** What counts: the owner's minimum and the venue's figure, or "Not set by the platform"; never invented. */
  readonly detail: string;
}

export interface LeadMissionsView {
  readonly missions: readonly LeadMission[];
  readonly done: number;
  readonly total: number;
}

/**
 * The applicant's own venue account, as the venue reports it (J-copy-bots-otc-04 #1): the door is off, no account was
 * signed for by the person's own wallet, or the USDC of the richest such account with the venue's as-of time. A venue
 * that does not answer throws, and the desk refuses by `trade.copy_lead_venue_unreadable`.
 */
export type LeadVenueRead =
  | { readonly state: 'off' }
  | { readonly state: 'none' }
  | { readonly state: 'read'; readonly owner: string; readonly test: boolean; readonly usdc: Amount; readonly asOf: Date };

/** The leader the applicant follows now (any follow not left), by its public listing. */
export interface LeadFollowing {
  readonly leaderRef: string | null;
  readonly displayName: string;
}

/** What applying to lead is measured by, read for the room before anyone submits (CB-copy-12). */
export interface LeadEligibility {
  readonly following: LeadFollowing | null;
  /** The owner's least venue USDC to lead, a decimal string; null while unset. */
  readonly threshold: string | null;
  readonly venue:
    | { readonly state: 'off' | 'none' | 'unreadable' }
    | { readonly state: 'read'; readonly owner: string; readonly test: boolean; readonly usdc: string; readonly asOf: string };
}

/** The owner's least venue USDC from its env value: blank is unset (null); anything but a decimal above zero throws. */
export function parseLeadMinVenueUsdc(raw: string | undefined): Amount | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  let amount: Amount;
  try {
    amount = parseAmount(value);
  } catch {
    throw new Error('TRADE_COPY_LEAD_MIN_VENUE_USDC must be a decimal amount above zero, or blank');
  }
  if (amount <= 0n) throw new Error('TRADE_COPY_LEAD_MIN_VENUE_USDC must be a decimal amount above zero, or blank');
  return amount;
}

/** The largest wait the owner may set: one year. */
export const LEAD_REAPPLY_WAIT_MAX_SECONDS = 366 * 24 * 60 * 60;

/** The owner's re-apply wait from its env value: blank is unset (null); anything but whole seconds 0..one year throws. */
export function parseLeadReapplyWait(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  return checkedReapplyWait(/^\d+$/.test(value) ? Number(value) : Number.NaN);
}

/** The wait itself: whole seconds, 0 to one year. Anything else stops the boot, never a silent default. */
function checkedReapplyWait(seconds: number): number {
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > LEAD_REAPPLY_WAIT_MAX_SECONDS) {
    throw new Error(`TRADE_COPY_LEAD_REAPPLY_WAIT_SECONDS must be whole seconds, 0 to ${LEAD_REAPPLY_WAIT_MAX_SECONDS}, or blank`);
  }
  return seconds;
}

interface ApplicationRow {
  id: string;
  user_id: string;
  display_name: string;
  status: LeadApplicationStatus;
  approval_id: string | null;
  proposed_by: string | null;
  decided_by: string | null;
  approver_id: string | null;
  reason: string | null;
  leader_ref: string | null;
  created_at: Date;
  decided_at: Date | null;
}

const LIST_MAX = 200;
const NAME_MAX = 80;

/** What the approval binds: the application, the name it lists under and the criteria the founders measured it by. */
export function leadApprovalPayload(input: {
  applicationId: string;
  displayName: string;
  minTrackRecordDays: number;
}): Record<string, unknown> {
  return {
    actionType: COPY_LEAD_APPROVE_ACTION,
    applicationId: input.applicationId,
    displayName: input.displayName,
    minTrackRecordDays: input.minTrackRecordDays,
  };
}

function view(row: ApplicationRow): LeadApplicationView {
  return {
    id: row.id,
    userId: row.user_id,
    displayName: row.display_name,
    status: row.status,
    appliedAt: row.created_at.toISOString(),
    approvalId: row.approval_id,
    proposedBy: row.proposed_by,
    decidedBy: row.decided_by,
    approverId: row.approver_id,
    reason: row.reason,
    leaderRef: row.leader_ref,
    decidedAt: row.decided_at?.toISOString() ?? null,
  };
}

/** When a rejected application's applicant may apply again, or null while the owner's wait is unset. */
function reapplyAt(row: ApplicationRow, waitSeconds: number | null): Date | null {
  if (row.status !== 'rejected' || waitSeconds === null || !row.decided_at) return null;
  return new Date(row.decided_at.getTime() + waitSeconds * 1000);
}

function mine(row: ApplicationRow, waitSeconds: number | null): MyLeadApplication {
  return {
    applicationId: row.id,
    state:
      row.status === 'approved'
        ? 'approved'
        : row.status === 'rejected'
          ? 'disapproved'
          : row.status === 'awaiting_second'
            ? 'under_review'
            : 'submitted',
    displayName: row.display_name,
    submittedAt: row.created_at.toISOString(),
    reason: row.status === 'rejected' ? row.reason : null,
    reapplyAfter: reapplyAt(row, waitSeconds)?.toISOString() ?? null,
  };
}

function displayNameOf(value: string): string {
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length < 1 || name.length > NAME_MAX) {
    throw new CopyError(`Display name is required (1–${NAME_MAX} characters)`, 'trade.copy_lead_name_invalid');
  }
  return name;
}

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export class LeadDesk {
  private readonly waitSeconds: number | null;
  private tradingDesk: LeadTrading | undefined;

  constructor(private readonly deps: LeadDeskDeps) {
    const wait = deps.reapplyWaitSeconds ?? null;
    this.waitSeconds = wait === null ? null : checkedReapplyWait(wait);
  }

  /** The lead's own trading on the web: lead orders, their views and copiers (lead-trading.ts). */
  get trading(): LeadTrading {
    this.tradingDesk ??= new LeadTrading({
      sql: this.deps.sql,
      now: this.deps.now,
      listing: (userId) => this.deps.directory.leadListing(userId),
      minVenueUsdc: this.deps.minVenueUsdc ?? null,
      venueUsdc: this.deps.venueUsdc,
      limits: this.deps.limits ?? { dailyBuyCap: null, pairHolding: null },
      ownerDay: this.deps.ownerDay ?? { published: false },
    });
    return this.tradingDesk;
  }

  /** The caller's lead account once approved, or null: never a listing the caller does not own. */
  async myLead(principal: Principal): Promise<MyLeadAccount | null> {
    const [row] = await this.deps.sql<ApplicationRow[]>`
      SELECT * FROM trade.copy_lead_applications
       WHERE user_id = ${principal.userId} AND status = 'approved' AND leader_ref IS NOT NULL
       ORDER BY decided_at DESC NULLS LAST, id DESC LIMIT 1`;
    if (!row?.leader_ref) return null;
    const listing = await this.deps.directory.leadListing(principal.userId);
    return {
      leaderRef: row.leader_ref,
      applicationId: row.id,
      displayName: row.display_name,
      state: listing?.state ?? 'unlisted',
      instruments: listing ? [...listing.assets] : [],
    };
  }

  /**
   * The new-trader missions (CB-copy-12): apply, hold the owner's mission minimum on your own venue account as the venue
   * reports it, and be approved. A blank minimum reads "Not set by the platform" and that mission is never done.
   */
  async missions(principal: Principal): Promise<LeadMissionsView> {
    const application = await this.mine(principal);
    const min = this.deps.missionMinUsdc ?? null;
    let fund: LeadMission;
    if (min === null) {
      fund = { id: 'fund', done: false, detail: 'Not set by the platform' };
    } else {
      let read: LeadVenueRead | null;
      try {
        read = await this.deps.venueUsdc(principal.userId);
      } catch {
        read = null;
      }
      fund =
        read?.state === 'read'
          ? {
              id: 'fund',
              done: compare(read.usdc, min) >= 0,
              detail: `${formatAmount(read.usdc)} of ${formatAmount(min)} USDC on your venue account${read.test ? ' (TEST)' : ''}`,
            }
          : {
              id: 'fund',
              done: false,
              detail:
                read === null
                  ? 'Your venue account could not be read'
                  : `No venue account of your own yet; ${formatAmount(min)} USDC needed`,
            };
    }
    const missions: LeadMission[] = [
      {
        id: 'apply',
        done: application !== null,
        detail: application ? `Application ${application.state.replace('_', ' ')}` : 'Not applied yet',
      },
      fund,
      {
        id: 'listed',
        done: application?.state === 'approved',
        detail: application?.state === 'approved' ? 'Approved by the founders' : 'Waiting for the founders',
      },
    ];
    return { missions, done: missions.filter((m) => m.done).length, total: missions.length };
  }

  /** The applicant's newest application, or null. */
  async mine(principal: Principal): Promise<MyLeadApplication | null> {
    const [row] = await this.deps.sql<ApplicationRow[]>`
      SELECT * FROM trade.copy_lead_applications WHERE user_id = ${principal.userId} ORDER BY created_at DESC, id DESC LIMIT 1`;
    return row ? mine(row, this.waitSeconds) : null;
  }

  /**
   * Apply to lead. An open application answers itself when the name is the same and refuses when it is not; an
   * approved one refuses; after a rejection a new application waits on the owner's re-apply wait from the decision:
   * unset refuses `trade.copy_lead_reapply_wait_unset`, still running refuses `trade.copy_lead_reapply_wait`.
   */
  async apply(principal: Principal, input: { displayName: string }): Promise<MyLeadApplication> {
    const displayName = displayNameOf(input.displayName);
    const userId = principal.userId;
    // A new application must meet the lead conditions first; an open or approved one answers below as it always did,
    // so the same submit again returns the same row even while the venue is down. The venue is read outside the
    // transaction: no lock is held across a call to the outside.
    const [before] = await this.deps.sql<Array<{ status: LeadApplicationStatus }>>`
      SELECT status FROM trade.copy_lead_applications WHERE user_id = ${userId} ORDER BY created_at DESC, id DESC LIMIT 1`;
    const fresh = !before || before.status === 'rejected';
    if (fresh) await this.refuseUnlessEligible(userId);
    return this.deps.sql.begin(async (tx) => {
      // One applicant at a time per person: the lock key is the person, so two submits cannot both insert.
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`copy-lead-apply:${userId}`}))`;
      const [latest] = await tx<ApplicationRow[]>`
        SELECT * FROM trade.copy_lead_applications WHERE user_id = ${userId} ORDER BY created_at DESC, id DESC LIMIT 1`;
      if (latest && (latest.status === 'pending' || latest.status === 'awaiting_second')) {
        if (latest.display_name !== displayName) {
          throw new CopyError('An application is already waiting under another name', 'trade.copy_lead_application_open');
        }
        return mine(latest, this.waitSeconds);
      }
      if (latest?.status === 'approved') throw new CopyError('You already lead', 'trade.copy_lead_already_leading');
      // A person already in the leader directory (listed, suspended or delisted there) is not listed again by an
      // application: an approval would overwrite that record and could undo a suspension.
      if (await this.inDirectory(tx, userId)) throw new CopyError('You already lead', 'trade.copy_lead_already_leading');
      const now = this.deps.now();
      // How long a rejected person waits before applying again is the owner's to set: blank refuses, and so does a
      // wait that has not yet passed since the decision.
      if (latest?.status === 'rejected') {
        const opens = reapplyAt(latest, this.waitSeconds);
        if (!opens) throw new CopyError('The wait before applying again is not set by the platform', 'trade.copy_lead_reapply_wait_unset');
        if (now.getTime() < opens.getTime()) {
          throw new CopyError(`You may apply again after ${opens.toISOString()}`, 'trade.copy_lead_reapply_wait');
        }
      }
      // Another submit decided the state between the check above and this lock: measure this one now.
      if (!fresh) await this.refuseUnlessEligible(userId);
      const [row] = await tx<ApplicationRow[]>`
        INSERT INTO trade.copy_lead_applications (id, user_id, display_name, status, created_at, updated_at)
        VALUES (${randomUUID()}, ${userId}, ${displayName}, 'pending', ${now.toISOString()}, ${now.toISOString()})
        RETURNING *`;
      return mine(row!, this.waitSeconds);
    });
  }

  /** What applying to lead is measured by for this person now: whom they follow, the threshold and their venue USDC. */
  async eligibility(principal: Principal): Promise<LeadEligibility> {
    const userId = principal.userId;
    const following = await this.deps.following(userId);
    const threshold = this.deps.minVenueUsdc ?? null;
    let venue: LeadEligibility['venue'];
    try {
      const read = await this.deps.venueUsdc(userId);
      venue =
        read.state === 'read'
          ? { state: 'read', owner: read.owner, test: read.test, usdc: formatAmount(read.usdc), asOf: read.asOf.toISOString() }
          : { state: read.state };
    } catch {
      venue = { state: 'unreadable' };
    }
    return { following, threshold: threshold === null ? null : formatAmount(threshold), venue };
  }

  /**
   * The lead conditions, in the order the room names them: not following anyone, the owner's threshold set, an own
   * venue account read, and its USDC at or above the threshold.
   */
  private async refuseUnlessEligible(userId: string): Promise<void> {
    const following = await this.deps.following(userId);
    if (following) {
      throw new CopyError(
        `You are following ${following.displayName}. Leave that leader before you apply to lead`,
        'trade.copy_lead_following',
      );
    }
    const threshold = this.deps.minVenueUsdc ?? null;
    if (threshold === null) {
      throw new CopyError('The least venue balance to lead is not set by the platform', 'trade.copy_lead_balance_threshold_unset');
    }
    let read: LeadVenueRead;
    try {
      read = await this.deps.venueUsdc(userId);
    } catch {
      throw new CopyError('Your venue account could not be read', 'trade.copy_lead_venue_unreadable');
    }
    if (read.state !== 'read') {
      throw new CopyError('Connect the wallet whose venue account you will lead from', 'trade.copy_lead_venue_account_missing');
    }
    if (compare(read.usdc, threshold) < 0) {
      throw new CopyError(
        `Your venue account holds ${formatAmount(read.usdc)} USDC, under the ${formatAmount(threshold)} USDC needed to lead`,
        'trade.copy_lead_balance_below',
      );
    }
  }

  /** Open applications oldest first, with the criteria in force (null: unset). */
  async queue(principal: Principal): Promise<{ applications: LeadApplicationView[]; criteria: LeadCriteria | null }> {
    requireOperator(principal);
    const rows = await this.deps.sql<ApplicationRow[]>`
      SELECT * FROM trade.copy_lead_applications WHERE status IN ('pending', 'awaiting_second')
      ORDER BY created_at ASC, id ASC LIMIT ${LIST_MAX}`;
    return { applications: rows.map(view), criteria: await this.criteria() };
  }

  async criteria(): Promise<LeadCriteria | null> {
    const [row] = await this.deps.sql<Array<{ min_track_record_days: number; set_by: string; created_at: Date }>>`
      SELECT min_track_record_days, set_by, created_at FROM trade.copy_lead_criteria ORDER BY created_at DESC, id DESC LIMIT 1`;
    return row
      ? { minTrackRecordDays: row.min_track_record_days, setBy: row.set_by, setAt: row.created_at.toISOString() }
      : { minTrackRecordDays: 0, setBy: 'default', setAt: new Date(0).toISOString() };
  }

  /** Set the criteria. The same request id twice is one row. */
  async setCriteria(principal: Principal, input: { minTrackRecordDays: number; clientRequestId: string }): Promise<LeadCriteria> {
    requireOperatorWrite(principal);
    const days = input.minTrackRecordDays;
    if (!Number.isInteger(days) || days < 0 || days > 3650) {
      throw new TradeOpsError('copy_lead_criteria_invalid', 'Minimum track record must be a whole number of days, 0 to 3650');
    }
    const requestId = `copy-lead-criteria:${input.clientRequestId.trim()}`;
    const now = this.deps.now();
    const inserted = await this.deps.sql`
      INSERT INTO trade.copy_lead_criteria (id, min_track_record_days, set_by, client_request_id, created_at)
      VALUES (${randomUUID()}, ${days}, ${principal.userId}, ${requestId}, ${now.toISOString()})
      ON CONFLICT (client_request_id) DO NOTHING`;
    if (inserted.count === 1) {
      await writeOperatorAudit(
        this.deps.sql,
        {
          kind: 'copy_lead.criteria',
          operatorId: principal.userId,
          accountId: null,
          objectId: requestId,
          approverId: null,
          reason: null,
          detail: { minTrackRecordDays: days },
        },
        now,
      );
    }
    const criteria = await this.criteria();
    if (!criteria) throw new TradeOpsError('copy_lead_criteria_invalid', 'criteria were not saved');
    return criteria;
  }

  /**
   * The first founder's approval: record the identity approval they filed, bound to this application now. Refuses
   * while the criteria are unset, before anything is recorded.
   */
  async propose(principal: Principal, input: { applicationId: string; approvalId: string }): Promise<LeadApplicationView> {
    requireOperatorWrite(principal);
    if (!(await this.criteria())) throw new CopyError('The lead criteria are not set', 'trade.copy_lead_criteria_unset');
    const approvalId = input.approvalId.trim();
    if (!approvalId) throw new TradeOpsError('approval_missing', 'approval is missing');
    return this.deps.sql.begin(async (tx) => {
      const row = await this.locked(tx, input.applicationId);
      if (row.status === 'awaiting_second' && row.approval_id === approvalId) return view(row);
      // A waiting application takes a newly filed approval in place of the old one (it expired, or the criteria
      // changed so the old one no longer matches); the confirm then consumes only the new one.
      if (row.status !== 'pending' && row.status !== 'awaiting_second') {
        throw new CopyError(`The application is ${row.status}`, 'trade.copy_lead_application_decided');
      }
      const now = this.deps.now();
      const [next] = await tx<ApplicationRow[]>`
        UPDATE trade.copy_lead_applications
        SET status = 'awaiting_second', approval_id = ${approvalId}, proposed_by = ${principal.userId}, updated_at = ${now.toISOString()}
        WHERE id = ${row.id} RETURNING *`;
      await writeOperatorAudit(
        tx,
        {
          id: randomUUIDFor(`propose:${row.id}:${approvalId}`),
          kind: 'copy_lead.propose',
          operatorId: principal.userId,
          accountId: row.user_id,
          objectId: row.id,
          approverId: null,
          reason: null,
          detail: { approvalId, displayName: row.display_name },
        },
        now,
      );
      return view(next!);
    });
  }

  /**
   * The second founder confirms: consume the approval once (bound to this application, name and criteria; identity
   * refuses the proposer as approver), list the applicant, and mark the application approved. Sending the same
   * approval again answers the approved application.
   */
  async approve(
    principal: Principal,
    input: { applicationId: string; approvalId: string; operationId: string },
  ): Promise<LeadApplicationView> {
    requireOperatorWrite(principal);
    const criteria = await this.criteria();
    if (!criteria) throw new CopyError('The lead criteria are not set', 'trade.copy_lead_criteria_unset');
    const approvalId = input.approvalId.trim();
    return this.deps.sql.begin(async (tx) => {
      const row = await this.locked(tx, input.applicationId);
      if (row.status === 'approved' && row.approval_id === approvalId) return view(row);
      if (row.status !== 'awaiting_second' || row.approval_id !== approvalId) {
        throw new CopyError('This application is not waiting for that approval', 'trade.copy_lead_application_decided');
      }
      if (row.proposed_by && row.proposed_by.trim().toLowerCase() === principal.userId.trim().toLowerCase()) {
        throw new TradeOpsError('approval_mismatch', 'The founder who approved first cannot confirm. A second founder must.');
      }
      // Someone already in the directory is not listed again; the one exception is this application's own listing,
      // written by an earlier confirm that stopped before it recorded the decision.
      if (await this.inDirectory(tx, row.user_id, `copy-lead-approve:${row.id}`)) {
        throw new CopyError('The applicant is already in the leader directory', 'trade.copy_lead_already_leading');
      }
      // Identity answers a retry of this same confirm (same operation) with the approval it consumed; any other use of
      // the approval is refused there, so a spent approval never lists anyone here.
      const { approverId } = await consumeApproval(this.deps.approvals, {
        approvalId,
        actionType: COPY_LEAD_APPROVE_ACTION,
        targetId: row.id,
        expectedVersion: 'pending',
        payloadHash: payloadHash(
          leadApprovalPayload({ applicationId: row.id, displayName: row.display_name, minTrackRecordDays: criteria.minTrackRecordDays }),
        ),
        operationId: input.operationId,
      });
      // The two founders are identity's requester and approver; the one who attached the approval here must not also be
      // its approver. Refused before anything is listed: the application stays waiting and takes a newly filed approval.
      if (row.proposed_by && row.proposed_by.trim().toLowerCase() === approverId.trim().toLowerCase()) {
        throw new TradeOpsError('approval_mismatch', 'The founder who attached this approval also approved it. File the approval again.');
      }
      // The listing is idempotent on the application: a retry after a crash lists the same leader once.
      const listed = await this.deps.directory.upsertListing(principal, {
        clientRequestId: `copy-lead-approve:${row.id}`,
        leaderUserId: row.user_id,
        displayName: row.display_name,
        recordKind: 'self_reported',
        state: 'listed',
      });
      const now = this.deps.now();
      const [next] = await tx<ApplicationRow[]>`
        UPDATE trade.copy_lead_applications
        SET status = 'approved', approver_id = ${approverId}, decided_by = ${principal.userId}, leader_ref = ${listed.leaderRef},
            decided_at = ${now.toISOString()}, updated_at = ${now.toISOString()}
        WHERE id = ${row.id} RETURNING *`;
      await writeOperatorAudit(
        tx,
        {
          id: randomUUIDFor(leadDecisionKey(row.id, 'approve')),
          kind: 'copy_lead.approve',
          operatorId: principal.userId,
          accountId: row.user_id,
          objectId: row.id,
          approverId,
          reason: null,
          detail: { key: leadDecisionKey(row.id, 'approve'), approvalId, leaderRef: listed.leaderRef, displayName: row.display_name },
        },
        now,
      );
      return view(next!);
    });
  }

  /** Reject an open application with a reason the applicant reads. */
  async reject(principal: Principal, input: { applicationId: string; reason: string }): Promise<LeadApplicationView> {
    requireOperatorWrite(principal);
    const reason = requireReason(input.reason);
    return this.deps.sql.begin(async (tx) => {
      const row = await this.locked(tx, input.applicationId);
      if (row.status === 'rejected' && row.reason === reason) return view(row);
      if (row.status !== 'pending' && row.status !== 'awaiting_second') {
        throw new CopyError(`The application is ${row.status}`, 'trade.copy_lead_application_decided');
      }
      const now = this.deps.now();
      const [next] = await tx<ApplicationRow[]>`
        UPDATE trade.copy_lead_applications
        SET status = 'rejected', reason = ${reason}, decided_by = ${principal.userId}, decided_at = ${now.toISOString()},
            updated_at = ${now.toISOString()}
        WHERE id = ${row.id} RETURNING *`;
      await writeOperatorAudit(
        tx,
        {
          id: randomUUIDFor(leadDecisionKey(row.id, 'reject')),
          kind: 'copy_lead.reject',
          operatorId: principal.userId,
          accountId: row.user_id,
          objectId: row.id,
          approverId: null,
          reason,
          detail: { key: leadDecisionKey(row.id, 'reject') },
        },
        now,
      );
      return view(next!);
    });
  }

  /** Every leader in the directory whatever its state, newest change first. */
  async leads(principal: Principal): Promise<LeadListingView[]> {
    requireOperator(principal);
    const rows = await this.deps.sql<
      Array<{ leader_ref: string; display_name: string; state: LeadListingView['state']; listed_at: Date | null; state_changed_at: Date }>
    >`
      SELECT leader_ref, display_name, state, listed_at, state_changed_at FROM trade.copy_leader_listings
      ORDER BY state_changed_at DESC, leader_ref ASC LIMIT ${LIST_MAX}`;
    return rows.map((r) => ({
      leaderRef: r.leader_ref,
      displayName: r.display_name,
      state: r.state,
      listedAt: r.listed_at?.toISOString() ?? null,
      stateChangedAt: r.state_changed_at.toISOString(),
    }));
  }

  /** The desk's audit, newest first: directory changes (listing, suspending) and lead decisions. */
  async audit(principal: Principal): Promise<LeadAuditView[]> {
    requireOperator(principal);
    const rows = await this.deps.sql<
      Array<{ id: string; at: Date; action: string; operator_id: string; subject: string; reason: string | null; key: string | null }>
    >`
      SELECT * FROM (
        SELECT audit_id::text AS id, occurred_at AS at, 'leader.' || action AS action, operator_id, leader_ref AS subject, reason,
               NULL::text AS key
        FROM trade.copy_leader_listing_audit
        UNION ALL
        SELECT id::text AS id, occurred_at AS at, kind AS action, operator_id, object_id AS subject, reason, detail->>'key' AS key
        FROM trade.operator_audit WHERE kind LIKE 'copy_lead.%'
      ) feed ORDER BY at DESC, id DESC LIMIT ${LIST_MAX}`;
    return rows.map((r) => ({
      id: r.id,
      at: r.at.toISOString(),
      action: r.action,
      operatorId: r.operator_id,
      subject: r.subject,
      reason: r.reason,
      key: r.key,
    }));
  }

  /** Whether the person has a leader directory record, other than one written under the request id `except`. */
  private async inDirectory(tx: TransactionSql, userId: string, except?: string): Promise<boolean> {
    const [row] = await tx<Array<{ leader_ref: string }>>`
      SELECT l.leader_ref FROM trade.copy_leader_listings l
      WHERE l.leader_user_id = ${userId}
        AND NOT EXISTS (SELECT 1 FROM trade.copy_leader_ops_requests r WHERE r.client_request_id = ${except ?? ''} AND r.result->>'leaderRef' = l.leader_ref)
      LIMIT 1`;
    return row !== undefined;
  }

  private async locked(tx: TransactionSql, applicationId: string): Promise<ApplicationRow> {
    if (!isUuid(applicationId)) throw new CopyError('No such application', 'trade.copy_lead_application_not_found');
    const [row] = await tx<ApplicationRow[]>`
      SELECT * FROM trade.copy_lead_applications WHERE id = ${applicationId} FOR UPDATE`;
    if (!row) throw new CopyError('No such application', 'trade.copy_lead_application_not_found');
    return row;
  }
}

/** A stable audit id for a business key, so a retried decision writes its audit row once. */
function randomUUIDFor(key: string): string {
  const hex = payloadHash({ copyLeadAudit: key }).slice('sha256:'.length, 'sha256:'.length + 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
