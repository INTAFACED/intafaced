import { createHash } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { transaction } from '@intafaced/db';
import type {
  AccountControlResult,
  Appeal,
  AppealDecideInput,
  AppealForStaff,
  AppealsMine,
  AppealRestriction,
  AppealSubmitInput,
  Context,
  IdentityAccountControlInput,
} from '@intafaced/contracts';
import { appealLiftReason } from '@intafaced/contracts/identity-appeals';
import type { KycRejectReasons } from '../kyc/cases.js';

export type AppealErrorCode =
  | 'identity.appeal_window_unset'
  | 'identity.appeal_window_closed'
  | 'identity.appeal_no_restriction'
  | 'identity.appeal_open'
  | 'identity.appeal_request_conflict'
  | 'identity.appeal_not_allowed'
  | 'identity.appeal_sign_in'
  | 'identity.appeal_reasons_unset'
  | 'identity.appeal_reason_unlisted'
  | 'identity.appeal_not_found'
  | 'identity.appeal_decided'
  | 'identity.appeal_version_conflict'
  | 'identity.appeal_decider_restricted'
  | 'identity.appeal_setter_unknown'
  | 'identity.appeal_restriction_changed'
  | 'identity.appeal_lift_refused'
  | 'identity.appeal_lift_unconfigured';

export class AppealError extends Error {
  constructor(
    readonly code: AppealErrorCode,
    readonly detail: string | null = null,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'AppealError';
  }
}

interface AppealRow {
  id: string;
  user_id: string;
  restriction: AppealRestriction;
  restriction_ref: string;
  restricted_by: string | null;
  restriction_approved_by: string | null;
  client_request_id: string;
  text: string;
  status: Appeal['status'];
  decision_reason_code: string | null;
  decided_by: string | null;
  decided_at: Date | null;
  version: string;
  created_at: Date;
}

export interface AppealControls {
  change(context: Context, input: IdentityAccountControlInput, held: TransactionSql): Promise<AccountControlResult>;
}

export interface AppealOptions {
  readonly windowDays: number | undefined;
  readonly decisionReasons: KycRejectReasons;
  readonly controls: AppealControls | undefined;
}

const OPEN = ['submitted', 'in_review'] as const;
const COLUMNS =
  'id, user_id, restriction, restriction_ref, restricted_by, restriction_approved_by, client_request_id, text, status, decision_reason_code, decided_by, decided_at, version::text, created_at';
const DAY_MS = 86_400_000;

function appealLiftRequestId(appealId: string, approvalId: string): string {
  const h = createHash('sha256').update(`appeal-lift:${appealId.toLowerCase()}:${approvalId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h.slice(16, 18), 16) & 0x3f) | 0x80).toString(16)}${h.slice(18, 20)}-${h.slice(20, 32)}`;
}

const AREA: Readonly<Record<AppealRestriction, 'trading' | 'identity'>> = { trading_restricted: 'trading', staff_freeze: 'identity' };
const REF_PREFIX: Readonly<Record<AppealRestriction, string>> = { trading_restricted: 'trading', staff_freeze: 'staff_freeze' };

async function heldNow(
  tx: Sql | TransactionSql,
  userId: string,
  restriction: AppealRestriction,
  lock: 'update' | 'share' | 'none',
): Promise<{ restricted: boolean; version: string; now: Date }> {
  const mode = tx.unsafe(lock === 'update' ? 'FOR UPDATE' : lock === 'share' ? 'FOR SHARE' : '');
  const [row] =
    restriction === 'trading_restricted'
      ? await tx<Array<{ restricted: boolean; version: string; now: Date }>>`
          SELECT restricted, version::text, clock_timestamp() AS now
          FROM trading_restrictions WHERE user_id = ${userId} ${mode}`
      : await tx<Array<{ restricted: boolean; version: string; now: Date }>>`
          SELECT status = 'frozen' AS restricted, identity_control_version::text AS version, clock_timestamp() AS now
          FROM users WHERE id = ${userId} ${mode}`;
  return row ?? { restricted: false, version: '0', now: new Date() };
}

function refVersion(ref: string): string {
  return ref.slice(ref.indexOf(':') + 1);
}

export class AccountAppeals {
  constructor(
    private readonly sql: Sql,
    private readonly options: AppealOptions,
  ) {}

  private present(row: AppealRow): Appeal {
    const decided = row.status === 'lifted' || row.status === 'upheld';
    const words = row.decision_reason_code ? this.options.decisionReasons.get(row.decision_reason_code) : undefined;
    return {
      id: row.id,
      restriction: row.restriction,
      status: row.status,
      text: row.text,
      submittedAt: row.created_at.toISOString(),
      decidedAt: row.decided_at ? row.decided_at.toISOString() : null,
      decision:
        decided && row.decision_reason_code
          ? {
              outcome: row.status as 'lifted' | 'upheld',
              reason: { code: row.decision_reason_code, text: words?.reason ?? null, guidance: words?.guidance ?? null },
            }
          : null,
      version: row.version,
    };
  }

  private presentForStaff(row: AppealRow): AppealForStaff {
    return {
      ...this.present(row),
      userId: row.user_id,
      restrictedBy: row.restricted_by,
      decidedBy: row.decided_by,
      restrictionVersion: refVersion(row.restriction_ref),
    };
  }

  async mine(userId: string): Promise<AppealsMine> {
    const rows = await this.sql<AppealRow[]>`
      SELECT ${this.sql.unsafe(COLUMNS)}
      FROM account_appeals WHERE user_id = ${userId} ORDER BY created_at DESC, id DESC LIMIT 50`;
    return { windowDays: this.options.windowDays ?? null, appeals: rows.map((r) => this.present(r)) };
  }

  async queue(limit: number): Promise<AppealForStaff[]> {
    const rows = await this.sql<AppealRow[]>`
      SELECT ${this.sql.unsafe(COLUMNS)}
      FROM account_appeals WHERE status IN ${this.sql(OPEN)} ORDER BY created_at ASC, id ASC LIMIT ${limit}`;
    return rows.map((r) => this.presentForStaff(r));
  }

  async submit(userId: string, input: AppealSubmitInput): Promise<Appeal> {
    if (input.restriction !== 'trading_restricted') throw new AppealError('identity.appeal_no_restriction');
    return this.file(userId, 'trading_restricted', input.text, input.clientRequestId);
  }

  async submitSignedOut(
    proved: { userId: string; status: 'active' | 'frozen' | 'closed' },
    input: Pick<AppealSubmitInput, 'text' | 'clientRequestId'>,
  ): Promise<Appeal> {
    if (proved.status === 'active') throw new AppealError('identity.appeal_sign_in');
    if (proved.status === 'closed') throw new AppealError('identity.appeal_not_allowed');
    return this.file(proved.userId, 'staff_freeze', input.text, input.clientRequestId);
  }

  private async file(userId: string, restriction: AppealRestriction, text: string, clientRequestId: string): Promise<Appeal> {
    const windowDays = this.options.windowDays;
    if (windowDays === undefined) throw new AppealError('identity.appeal_window_unset');
    return this.sql.begin(async (tx) => {
      await tx`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      const [again] = await tx<AppealRow[]>`
        SELECT ${tx.unsafe(COLUMNS)}
        FROM account_appeals WHERE user_id = ${userId} AND client_request_id = ${clientRequestId}`;
      if (again) {
        if (again.restriction !== restriction || again.text !== text) throw new AppealError('identity.appeal_request_conflict');
        return this.present(again);
      }
      const held = await heldNow(tx, userId, restriction, restriction === 'staff_freeze' ? 'none' : 'update');
      if (!held.restricted) throw new AppealError('identity.appeal_no_restriction');
      const setBy = await restrictionSetBy(tx, userId, restriction, held.version);
      if (setBy.actor === null || setBy.at === null) throw new AppealError('identity.appeal_setter_unknown');
      if (held.now.getTime() > setBy.at.getTime() + windowDays * DAY_MS) throw new AppealError('identity.appeal_window_closed');
      const ref = `${REF_PREFIX[restriction]}:${held.version}`;
      const [open] = await tx<Array<{ id: string }>>`
        SELECT id FROM account_appeals WHERE user_id = ${userId} AND restriction_ref = ${ref} AND status IN ${tx(OPEN)}`;
      if (open) throw new AppealError('identity.appeal_open');
      const [row] = await tx<AppealRow[]>`
        INSERT INTO account_appeals (user_id, restriction, restriction_ref, restricted_by, restriction_approved_by, client_request_id, text)
        VALUES (${userId}, ${restriction}, ${ref}, ${setBy.actor}, ${setBy.approver}, ${clientRequestId}, ${text})
        RETURNING ${tx.unsafe(COLUMNS)}`;
      await tx`INSERT INTO account_appeal_events (appeal_id, status, actor_id) VALUES (${row!.id}, 'submitted', ${userId})`;
      return this.present(row!);
    });
  }

  async decide(context: Context, input: AppealDecideInput): Promise<AppealForStaff> {
    const deciderId = context.principal!.userId.toLowerCase();
    if (this.options.decisionReasons.size === 0) throw new AppealError('identity.appeal_reasons_unset');
    if (!this.options.decisionReasons.has(input.reasonCode)) throw new AppealError('identity.appeal_reason_unlisted');
    const outcome = input.decision === 'lift' ? 'lifted' : 'upheld';
    // The lift, its audit row and the decision commit together, on the one connection this holds.
    const decided = await transaction(
      this.sql,
      async (tx) => {
        const row = await this.read(tx, input.appealId, true);
        const again = this.settledRepeat(row, deciderId, outcome, input.reasonCode);
        if (again) return again;
        this.assertDecidable(row, deciderId, input);
        if (input.decision === 'lift') {
          if (input.restrictionVersion !== refVersion(row.restriction_ref)) throw new AppealError('identity.appeal_restriction_changed');
          if (!(await liftedByAppeal(tx, row))) {
            const controls = this.options.controls;
            if (!controls) throw new AppealError('identity.appeal_lift_unconfigured');
            const result = await controls.change(
              context,
              {
                requestId: appealLiftRequestId(row.id, input.approvalId!),
                target: { area: AREA[row.restriction], userId: row.user_id },
                action: 'restore',
                reason: appealLiftReason(row.id),
                expectedVersion: input.restrictionVersion,
                approvalId: input.approvalId!,
              },
              tx,
            );
            const released = (result.outcome === 'changed' || result.outcome === 'noop') && result.after?.restricted === false;
            // Returned, not thrown: a throw would roll back the audit row of the refused attempt.
            if (!released)
              return new AppealError(
                'identity.appeal_lift_refused',
                result.outcome === 'refused' || result.outcome === 'conflict' ? result.code : result.outcome,
              );
          }
        } else {
          const held = await heldNow(tx, row.user_id, row.restriction, 'share');
          if (!held.restricted || held.version !== refVersion(row.restriction_ref))
            throw new AppealError('identity.appeal_restriction_changed');
        }
        const [done] = await tx<AppealRow[]>`
          UPDATE account_appeals SET status = ${outcome}, decision_reason_code = ${input.reasonCode}, decided_by = ${deciderId},
            decided_at = clock_timestamp(), version = version + 1
          WHERE id = ${row.id} AND version = ${row.version}::bigint
          RETURNING ${tx.unsafe(COLUMNS)}`;
        if (!done) throw new AppealError('identity.appeal_version_conflict');
        await tx`INSERT INTO account_appeal_events (appeal_id, status, actor_id, reason_code) VALUES (${done.id}, ${outcome}, ${deciderId}, ${input.reasonCode})`;
        await queueAppealDecidedNotice(tx, { userId: done.user_id, appealId: done.id, outcome, now: done.decided_at! });
        return this.presentForStaff(done);
      },
      { isolation: 'read committed' },
    );
    if (decided instanceof AppealError) throw decided;
    return decided;
  }

  private async read(tx: Sql | TransactionSql, appealId: string, lock = false): Promise<AppealRow> {
    const id = appealId.toLowerCase();
    const [row] = lock
      ? await tx<AppealRow[]>`
          SELECT ${tx.unsafe(COLUMNS)}
          FROM account_appeals WHERE id = ${id} FOR UPDATE`
      : await tx<AppealRow[]>`
          SELECT ${tx.unsafe(COLUMNS)}
          FROM account_appeals WHERE id = ${id}`;
    if (!row) throw new AppealError('identity.appeal_not_found');
    return row;
  }

  private settledRepeat(row: AppealRow, deciderId: string, outcome: 'lifted' | 'upheld', reasonCode: string): AppealForStaff | null {
    return row.status === outcome && row.decided_by === deciderId && row.decision_reason_code === reasonCode
      ? this.presentForStaff(row)
      : null;
  }

  private assertDecidable(row: AppealRow, deciderId: string, input: AppealDecideInput): void {
    if (!(OPEN as readonly string[]).includes(row.status)) throw new AppealError('identity.appeal_decided');
    if (row.version !== input.expectedVersion) throw new AppealError('identity.appeal_version_conflict');
    const setters = [row.restricted_by, row.restriction_approved_by]
      .filter((id): id is string => id !== null)
      .map((id) => id.toLowerCase());
    if (deciderId === row.user_id || setters.includes(deciderId)) throw new AppealError('identity.appeal_decider_restricted');
    if (row.restricted_by === null) throw new AppealError('identity.appeal_setter_unknown');
  }
}

async function restrictionSetBy(
  tx: Sql | TransactionSql,
  userId: string,
  restriction: AppealRestriction,
  version: string,
): Promise<{ actor: string | null; approver: string | null; at: Date | null }> {
  const [row] = await tx<Array<{ actor_id: string | null; approver: string | null; at: Date }>>`
    SELECT actor_id, result->>'approverUserId' AS approver, created_at AS at FROM founder_control_audit
    WHERE result->'target'->>'area' = ${AREA[restriction]} AND result->>'outcome' = 'changed'
      AND result->'target'->>'userId' = ${userId} AND result->'after'->>'restricted' = 'true'
      AND result->'after'->>'version' = ${version}
    ORDER BY created_at DESC LIMIT 1`;
  return { actor: row?.actor_id ?? null, approver: row?.approver ?? null, at: row?.at ?? null };
}

async function liftedByAppeal(tx: TransactionSql, row: AppealRow): Promise<boolean> {
  const [found] = await tx<Array<{ audit_id: string }>>`
    SELECT audit_id FROM founder_control_audit
    WHERE result->'target'->>'area' = ${AREA[row.restriction]} AND result->>'outcome' = 'changed'
      AND result->'target'->>'userId' = ${row.user_id} AND result->'after'->>'restricted' = 'false'
      AND result->>'reason' = ${appealLiftReason(row.id)}
    LIMIT 1`;
  return found !== undefined;
}

async function queueAppealDecidedNotice(
  tx: TransactionSql,
  input: { userId: string; appealId: string; outcome: 'lifted' | 'upheld'; now: Date },
): Promise<void> {
  const [user] = await tx<Array<{ email: string | null; email_verified_at: Date | null }>>`
    SELECT email, email_verified_at FROM users WHERE id = ${input.userId}`;
  if (!user?.email || !user.email_verified_at) return;
  const key = `appeal-decided:${input.appealId}`;
  await tx`
    INSERT INTO mail_outbox (flow_id, user_id, dedupe_key, body_hash, purpose, recipient, code, detail, expires_at, status, created_at)
    VALUES (
      NULL, ${input.userId}, ${key}, ${createHash('sha256').update(key).digest('hex')}, 'appeal-decided',
      ${user.email}, NULL, ${input.outcome}, ${input.now}, 'pending', ${input.now}
    )
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`;
}

export function parseAppealWindowDays(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  if (!/^\d{1,4}$/.test(raw.trim())) throw new Error('IDENTITY_APPEAL_WINDOW_DAYS must be whole days, 1 to 3650');
  const days = Number(raw.trim());
  if (days < 1 || days > 3650) throw new Error('IDENTITY_APPEAL_WINDOW_DAYS must be whole days, 1 to 3650');
  return days;
}
