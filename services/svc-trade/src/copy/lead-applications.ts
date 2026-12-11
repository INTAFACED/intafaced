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

export interface MyLeadApplication {
  readonly applicationId: string;
  readonly state: 'submitted' | 'under_review' | 'approved' | 'disapproved';
  readonly displayName: string;
  readonly submittedAt: string;
  readonly reason: string | null;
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
  readonly key: string | null;
}

const leadDecisionKey = (applicationId: string, decision: 'approve' | 'reject'): string => `copy.ops.decide:${applicationId}:${decision}`;

export interface LeadDeskDeps {
  readonly sql: Sql;
  readonly approvals: ApprovalBook;
  readonly directory: LeaderDirectory;
  readonly now: () => Date;
  readonly reapplyWaitSeconds?: number | null;
  readonly minVenueUsdc?: Amount | null;
  readonly following: (userId: string) => Promise<LeadFollowing | null>;
  readonly venueUsdc: (userId: string) => Promise<LeadVenueRead>;
  readonly missionMinUsdc?: Amount | null;
  readonly limits?: LeadLimits;
  readonly ownerDay?: CopyOwnerDay;
}

export interface MyLeadAccount {
  readonly leaderRef: string;
  readonly applicationId: string;
  readonly displayName: string;
  readonly state: string;
  readonly instruments: readonly string[];
}

export interface LeadMission {
  readonly id: 'apply' | 'fund' | 'listed';
  readonly done: boolean;
  readonly detail: string;
}

export interface LeadMissionsView {
  readonly missions: readonly LeadMission[];
  readonly done: number;
  readonly total: number;
}

export type LeadVenueRead =
  | { readonly state: 'off' }
  | { readonly state: 'none' }
  | { readonly state: 'read'; readonly owner: string; readonly test: boolean; readonly usdc: Amount; readonly asOf: Date };

export interface LeadFollowing {
  readonly leaderRef: string | null;
  readonly displayName: string;
}

export interface LeadEligibility {
  readonly following: LeadFollowing | null;
  readonly threshold: string | null;
  readonly venue:
    | { readonly state: 'off' | 'none' | 'unreadable' }
    | { readonly state: 'read'; readonly owner: string; readonly test: boolean; readonly usdc: string; readonly asOf: string };
}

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

const LEAD_REAPPLY_WAIT_MAX_SECONDS = 366 * 24 * 60 * 60;

export function parseLeadReapplyWait(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  return checkedReapplyWait(/^\d+$/.test(value) ? Number(value) : Number.NaN);
}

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

  async mine(principal: Principal): Promise<MyLeadApplication | null> {
    const [row] = await this.deps.sql<ApplicationRow[]>`
      SELECT * FROM trade.copy_lead_applications WHERE user_id = ${principal.userId} ORDER BY created_at DESC, id DESC LIMIT 1`;
    return row ? mine(row, this.waitSeconds) : null;
  }

  async apply(principal: Principal, input: { displayName: string }): Promise<MyLeadApplication> {
    const displayName = displayNameOf(input.displayName);
    const userId = principal.userId;
    const [before] = await this.deps.sql<Array<{ status: LeadApplicationStatus }>>`
      SELECT status FROM trade.copy_lead_applications WHERE user_id = ${userId} ORDER BY created_at DESC, id DESC LIMIT 1`;
    const fresh = !before || before.status === 'rejected';
    if (fresh) await this.refuseUnlessEligible(userId);
    return this.deps.sql.begin(async (tx) => {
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
      if (await this.inDirectory(tx, userId)) throw new CopyError('You already lead', 'trade.copy_lead_already_leading');
      const now = this.deps.now();
      if (latest?.status === 'rejected') {
        const opens = reapplyAt(latest, this.waitSeconds);
        if (!opens) throw new CopyError('The wait before applying again is not set by the platform', 'trade.copy_lead_reapply_wait_unset');
        if (now.getTime() < opens.getTime()) {
          throw new CopyError(`You may apply again after ${opens.toISOString()}`, 'trade.copy_lead_reapply_wait');
        }
      }
      if (!fresh) await this.refuseUnlessEligible(userId);
      const [row] = await tx<ApplicationRow[]>`
        INSERT INTO trade.copy_lead_applications (id, user_id, display_name, status, created_at, updated_at)
        VALUES (${randomUUID()}, ${userId}, ${displayName}, 'pending', ${now.toISOString()}, ${now.toISOString()})
        RETURNING *`;
      return mine(row!, this.waitSeconds);
    });
  }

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
    return row ? { minTrackRecordDays: row.min_track_record_days, setBy: row.set_by, setAt: row.created_at.toISOString() } : null;
  }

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

  async propose(principal: Principal, input: { applicationId: string; approvalId: string }): Promise<LeadApplicationView> {
    requireOperatorWrite(principal);
    if (!(await this.criteria())) throw new CopyError('The lead criteria are not set', 'trade.copy_lead_criteria_unset');
    const approvalId = input.approvalId.trim();
    if (!approvalId) throw new TradeOpsError('approval_missing', 'approval is missing');
    return this.deps.sql.begin(async (tx) => {
      const row = await this.locked(tx, input.applicationId);
      if (row.status === 'awaiting_second' && row.approval_id === approvalId) return view(row);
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
      if (await this.inDirectory(tx, row.user_id, `copy-lead-approve:${row.id}`)) {
        throw new CopyError('The applicant is already in the leader directory', 'trade.copy_lead_already_leading');
      }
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
      if (row.proposed_by && row.proposed_by.trim().toLowerCase() === approverId.trim().toLowerCase()) {
        throw new TradeOpsError('approval_mismatch', 'The founder who attached this approval also approved it. File the approval again.');
      }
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

function randomUUIDFor(key: string): string {
  const hex = payloadHash({ copyLeadAudit: key }).slice('sha256:'.length, 'sha256:'.length + 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
