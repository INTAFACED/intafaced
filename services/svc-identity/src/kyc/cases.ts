import type { Queryable } from '@intafaced/db';
import type { EventBus } from '@intafaced/events';
import {
  kycCaseStateSchema,
  kycReasonCodeSchema,
  type KycCase,
  type KycCaseState,
  type KycStaffCase,
} from '@intafaced/contracts/identity-kyc-cases';
import type { Sql } from 'postgres';
import { z } from 'zod';

export type KycCaseErrorCode = 'kyc.reason_codes_unset' | 'kyc.reason_code_unknown' | 'kyc.case_state';

export class KycCaseError extends Error {
  constructor(
    message: string,
    readonly code: KycCaseErrorCode,
  ) {
    super(message);
    this.name = 'KycCaseError';
  }
}

export interface KycRejectReason {
  readonly code: string;
  readonly reason: string;
  readonly guidance: string;
}
export type KycRejectReasons = ReadonlyMap<string, KycRejectReason>;

export function parseKycRejectReasons(raw: string | undefined, setting = 'IDENTITY_KYC_REJECT_REASONS'): KycRejectReasons {
  const out = new Map<string, KycRejectReason>();
  if (raw === undefined || raw.trim() === '') return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new Error(`${setting} must be a JSON array of { code, reason, guidance }`, { cause });
  }
  if (!Array.isArray(parsed) || parsed.length === 0) throw new Error(`${setting} must list at least one reason`);
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`${setting}: every entry is an object`);
    const { code, reason, guidance, ...rest } = entry as Record<string, unknown>;
    if (Object.keys(rest).length) throw new Error(`${setting}: unknown field ${Object.keys(rest)[0]}`);
    if (!kycReasonCodeSchema.safeParse(code).success) throw new Error(`${setting}: ${JSON.stringify(code)} is not a reason code`);
    const key = code as string;
    if (typeof reason !== 'string' || reason.trim().length === 0 || reason.length > 200)
      throw new Error(`${setting}: ${key} needs a reason of 1 to 200 characters`);
    if (typeof guidance !== 'string' || guidance.trim().length === 0 || guidance.length > 500)
      throw new Error(`${setting}: ${key} needs guidance of 1 to 500 characters`);
    if (out.has(key)) throw new Error(`${setting}: ${key} is listed twice`);
    out.set(key, { code: key, reason, guidance });
  }
  return out;
}

export function requireRejectReason(reasons: KycRejectReasons, code: string, list = 'reject reasons'): KycRejectReason {
  if (reasons.size === 0) throw new KycCaseError(`The owner has not published a list of ${list}`, 'kyc.reason_codes_unset');
  const reason = reasons.get(code);
  if (!reason) throw new KycCaseError(`${code} is not on the owner's list of ${list}`, 'kyc.reason_code_unknown');
  return reason;
}

export interface KycRejectDecision {
  readonly reasonCode: string;
  readonly customerNote: string | null;
  readonly noteVisible: boolean;
}

export function kycRejectApprovalFields(input: { recordId: string } & KycRejectDecision): Record<string, string> {
  return {
    recordId: input.recordId,
    reasonCode: input.reasonCode,
    customerNote: input.customerNote ?? '',
    noteVisible: input.noteVisible ? 'true' : 'false',
  };
}

function sameReject(row: { reason_code: string | null; customer_note: string | null; note_visible: boolean }, d: KycRejectDecision) {
  return row.reason_code === d.reasonCode && row.customer_note === d.customerNote && row.note_visible === d.noteVisible;
}

function rejectedAlready(reasonCode: string | null): KycCaseError {
  return new KycCaseError(
    reasonCode === null
      ? 'This case was rejected before reject reasons existed; a reason cannot be added afterwards'
      : `This case is already rejected with ${reasonCode}; a different reason or note needs a new request`,
    'kyc.case_state',
  );
}

interface CaseRow {
  id: string;
  user_id: string;
  record_id: string;
  previous_case_id: string | null;
  state: KycCaseState;
  version: number;
  reason_code: string | null;
  customer_note: string | null;
  note_visible: boolean;
}

const KYC_RELAY_EMPTY_CACHE_MS = 15_000;
const TX_SETTLE_GUARD_MS = 2_000;
let kycRelayDirtyEpoch = 0;
let kycRelayLastWriteAt = 0;
const kycRelayEmptyBySql = new WeakMap<Sql, { until: number; epoch: number }>();

export async function openKycCase(tx: Queryable, record: { id: string; userId: string; tier: string; createdAt: Date }): Promise<string> {
  const [previous] = await tx<Array<{ id: string }>>`
    SELECT c.id FROM kyc_cases c JOIN kyc_records r ON r.id = c.record_id
    WHERE c.user_id = ${record.userId} AND c.state = 'rejected' AND r.tier = ${record.tier}
      AND NOT EXISTS (SELECT 1 FROM kyc_cases n WHERE n.previous_case_id = c.id)
    ORDER BY c.created_at DESC, c.id DESC LIMIT 1`;
  const [opened] = await tx<Array<{ id: string }>>`
    INSERT INTO kyc_cases (user_id, record_id, previous_case_id, state, version, created_at, updated_at)
    VALUES (${record.userId}, ${record.id}, ${previous?.id ?? null}, 'submitted', 1, ${record.createdAt}, ${record.createdAt})
    RETURNING id`;
  await tx`INSERT INTO kyc_case_events (case_id, version, state, at) VALUES (${opened!.id}, 1, 'submitted', ${record.createdAt})`;
  kycRelayDirtyEpoch += 1;
  kycRelayLastWriteAt = Date.now();
  return opened!.id;
}

export interface KycCaseRecord {
  readonly id: string;
  readonly userId: string;
  readonly status: 'pending' | 'approved' | 'rejected' | 'expired';
  readonly createdAt: Date;
  readonly reviewedAt: Date | null;
}

async function lockCase(tx: Queryable, record: KycCaseRecord): Promise<CaseRow> {
  const state: KycCaseState = record.status === 'pending' ? 'submitted' : record.status;
  const decided = state === 'submitted' ? null : (record.reviewedAt ?? record.createdAt);
  const inserted = await tx<Array<{ id: string }>>`
    INSERT INTO kyc_cases (user_id, record_id, state, version, decided_at, backfilled, created_at, updated_at)
    VALUES (${record.userId}, ${record.id}, ${state}, ${decided ? 2 : 1}, ${decided}, ${decided !== null}, ${record.createdAt},
      ${decided ?? record.createdAt})
    ON CONFLICT (record_id) DO NOTHING RETURNING id`;
  if (inserted[0]) {
    await tx`INSERT INTO kyc_case_events (case_id, version, state, at, published_at)
      VALUES (${inserted[0].id}, 1, 'submitted', ${record.createdAt}, now())`;
    if (decided)
      await tx`INSERT INTO kyc_case_events (case_id, version, state, at, published_at)
        VALUES (${inserted[0].id}, 2, ${state}, ${decided}, now())`;
  }
  const [row] = await tx<CaseRow[]>`
    SELECT id, user_id, record_id, previous_case_id, state, version, reason_code, customer_note, note_visible FROM kyc_cases
    WHERE record_id = ${record.id} FOR UPDATE`;
  return row!;
}

export async function approveKycCase(tx: Queryable, record: KycCaseRecord, decision: { by: string; at: Date }): Promise<string> {
  const row = await lockCase(tx, record);
  if (row.state === 'approved') return row.id;
  const version = row.version + 1;
  await tx`UPDATE kyc_cases SET state = 'approved', version = ${version}, decided_by = ${decision.by}, decided_at = ${decision.at},
    updated_at = ${decision.at} WHERE id = ${row.id}`;
  await tx`INSERT INTO kyc_case_events (case_id, version, state, at, published_at)
    VALUES (${row.id}, ${version}, 'approved', ${decision.at}, ${decision.at})`;
  return row.id;
}

export async function rejectKycCase(
  tx: Queryable,
  record: KycCaseRecord,
  decision: { by: string; at: Date } & KycRejectDecision,
): Promise<string> {
  const row = await lockCase(tx, record);
  if (row.state === 'rejected') {
    if (sameReject(row, decision)) return row.id;
    throw rejectedAlready(row.reason_code);
  }
  if (row.state !== 'submitted')
    throw new KycCaseError(`This case is ${row.state}; only a submitted case can be rejected`, 'kyc.case_state');
  const version = row.version + 1;
  await tx`UPDATE kyc_cases SET state = 'rejected', version = ${version}, reason_code = ${decision.reasonCode},
    customer_note = ${decision.customerNote}, note_visible = ${decision.noteVisible}, decided_by = ${decision.by},
    decided_at = ${decision.at}, updated_at = ${decision.at} WHERE id = ${row.id}`;
  await tx`INSERT INTO kyc_case_events (case_id, version, state, reason_code, at)
    VALUES (${row.id}, ${version}, 'rejected', ${decision.reasonCode}, ${decision.at})`;
  kycRelayDirtyEpoch += 1;
  kycRelayLastWriteAt = Date.now();
  return row.id;
}

export async function assertRejectable(sql: Sql, recordId: string, decision: KycRejectDecision): Promise<void> {
  const [row] = await sql<
    Array<{ status: string; reason_code: string | null; customer_note: string | null; note_visible: boolean | null }>
  >`
    SELECT r.status, c.reason_code, c.customer_note, c.note_visible
    FROM kyc_records r LEFT JOIN kyc_cases c ON c.record_id = r.id WHERE r.id = ${recordId}`;
  if (!row || row.status === 'pending') return;
  if (row.status === 'rejected') {
    if (sameReject({ ...row, note_visible: row.note_visible ?? false }, decision)) return;
    throw rejectedAlready(row.reason_code);
  }
  throw new KycCaseError(`This request is ${row.status}; only a pending request can be rejected`, 'kyc.case_state');
}

const KycCaseListRow = z.object({
  id: z.string(),
  record_id: z.string(),
  tier: z.enum(['none', 'basic', 'full', 'institutional']),
  jurisdiction: z.string(),
  state: kycCaseStateSchema,
  version: z.number(),
  previous_case_id: z.string().nullable(),
  created_at: z.date(),
  decided_at: z.date().nullable(),
  expires_at: z.date().nullable(),
  lapsed: z.boolean(),
  reason_code: z.string().nullable(),
  customer_note: z.string().nullable(),
  note_visible: z.boolean(),
  history: z.array(z.object({ version: z.number(), state: kycCaseStateSchema, at: z.string() })),
});
type KycCaseListRow = z.infer<typeof KycCaseListRow>;
const KycStaffCaseListRow = KycCaseListRow.extend({ screening_held: z.boolean() });

function toKycCase(c: KycCaseListRow, reasons: KycRejectReasons): KycCase {
  const listed = c.reason_code ? reasons.get(c.reason_code) : undefined;
  const history = c.history.map((e) => ({ version: e.version, state: e.state, at: new Date(e.at).toISOString() }));
  if (c.lapsed && c.expires_at) history.push({ version: c.version + 1, state: 'expired', at: c.expires_at.toISOString() });
  return {
    id: c.id,
    recordId: c.record_id,
    tier: c.tier,
    jurisdiction: c.jurisdiction,
    state: c.lapsed ? 'expired' : c.state,
    version: c.lapsed ? c.version + 1 : c.version,
    followsCaseId: c.previous_case_id,
    submittedAt: c.created_at.toISOString(),
    decidedAt: c.decided_at?.toISOString() ?? null,
    expiresAt: c.expires_at?.toISOString() ?? null,
    reason: c.reason_code ? { code: c.reason_code, text: listed?.reason ?? null, guidance: listed?.guidance ?? null } : null,
    note: c.note_visible && c.customer_note ? c.customer_note : null,
    history,
  };
}

export async function listKycCases(sql: Sql, userId: string, limit: number, reasons: KycRejectReasons): Promise<KycCase[]> {
  const rows = KycCaseListRow.array().parse(
    await sql`
      SELECT c.id, c.record_id, r.tier, r.jurisdiction, c.state, c.version, c.previous_case_id, c.created_at, c.decided_at,
             r.expires_at, (c.state = 'approved' AND r.expires_at IS NOT NULL AND r.expires_at <= now()) AS lapsed,
             c.reason_code, c.customer_note, c.note_visible,
             COALESCE((SELECT json_agg(json_build_object('version', e.version, 'state', e.state, 'at', e.at) ORDER BY e.version)
                       FROM kyc_case_events e WHERE e.case_id = c.id), '[]'::json) AS history
      FROM kyc_cases c JOIN kyc_records r ON r.id = c.record_id
      WHERE c.user_id = ${userId}
      ORDER BY c.created_at DESC, c.id DESC LIMIT ${limit}`,
  );
  return rows.map((c) => toKycCase(c, reasons));
}

export async function listKycCasesForStaff(
  sql: Sql,
  input: { userId: string; limit: number; reasons: KycRejectReasons },
): Promise<KycStaffCase[]> {
  const rows = KycStaffCaseListRow.array().parse(
    await sql`
      SELECT c.id, c.record_id, r.tier, r.jurisdiction, c.state, c.version, c.previous_case_id, c.created_at, c.decided_at,
             r.expires_at, (c.state = 'approved' AND r.expires_at IS NOT NULL AND r.expires_at <= now()) AS lapsed,
             c.reason_code, c.customer_note, c.note_visible,
             (tc.user_id IS NOT NULL AND (c.record_id = tc.record_id OR c.state = 'submitted')) AS screening_held,
             COALESCE((SELECT json_agg(json_build_object('version', e.version, 'state', e.state, 'at', e.at) ORDER BY e.version)
                       FROM kyc_case_events e WHERE e.case_id = c.id), '[]'::json) AS history
      FROM kyc_cases c
      JOIN kyc_records r ON r.id = c.record_id
      LEFT JOIN trading_checks tc ON tc.user_id = c.user_id AND tc.outcome = 'held'
      WHERE c.user_id = ${input.userId}
      ORDER BY c.created_at DESC, c.id DESC LIMIT ${input.limit}`,
  );
  return rows.map((c) => ({ ...toKycCase(c, input.reasons), screeningHeld: c.screening_held }));
}

export interface KycCaseRelayDeps {
  readonly sql: Sql;
  readonly bus: Pick<EventBus, 'publish'>;
  readonly now: () => Date;
}

export async function relayKycCaseEvents(deps: KycCaseRelayDeps, limit = 50): Promise<number> {
  const cached = kycRelayEmptyBySql.get(deps.sql);
  if (cached && cached.epoch === kycRelayDirtyEpoch && Date.now() < cached.until) return 0;
  const startEpoch = kycRelayDirtyEpoch;
  const due = await deps.sql<Array<{ case_id: string }>>`
    SELECT case_id FROM kyc_case_events WHERE published_at IS NULL GROUP BY case_id ORDER BY min(at), case_id LIMIT ${limit}`;
  if (due.length === 0) {
    const doneMs = Date.now();
    if (startEpoch === kycRelayDirtyEpoch && doneMs - kycRelayLastWriteAt >= TX_SETTLE_GUARD_MS) {
      kycRelayEmptyBySql.set(deps.sql, { until: doneMs + KYC_RELAY_EMPTY_CACHE_MS, epoch: startEpoch });
    }
    return 0;
  }
  kycRelayEmptyBySql.delete(deps.sql);
  let published = 0;
  let failure: unknown;
  for (const { case_id } of due) {
    try {
      published += await relayCase(deps, case_id);
    } catch (err) {
      failure ??= err;
    }
  }
  if (failure !== undefined) throw failure;
  return published;
}

async function relayCase(deps: KycCaseRelayDeps, caseId: string): Promise<number> {
  return deps.sql.begin(async (tx) => {
    const [claim] = await tx<Array<{ claimed: boolean }>>`
      SELECT pg_try_advisory_xact_lock(hashtextextended('identity.kyc_case_relay:' || ${caseId}, 0)) AS claimed`;
    if (!claim?.claimed) return 0;
    const [held] = await tx<Array<{ user_id: string; previous_case_id: string | null }>>`
      SELECT user_id, previous_case_id FROM kyc_cases WHERE id = ${caseId}`;
    if (!held) return 0;
    const rows = await tx<Array<{ id: string; version: number; state: KycCaseState; reason_code: string | null; at: Date }>>`
      SELECT id, version, state, reason_code, at FROM kyc_case_events
      WHERE case_id = ${caseId} AND published_at IS NULL ORDER BY version`;
    let sent = 0;
    for (const row of rows) {
      const at = new Date(row.at).toISOString();
      if (row.state === 'submitted') {
        await deps.bus.publish(
          'kycSubmitted',
          { userId: held.user_id, caseId, version: row.version, previousCaseId: held.previous_case_id, submittedAt: at },
          { idempotencyKey: `identity.kyc.submitted:${caseId}:${row.version}` },
        );
        sent += 1;
      } else if (row.state === 'rejected' && row.reason_code) {
        await deps.bus.publish(
          'kycRejected',
          { userId: held.user_id, caseId, version: row.version, reasonCode: row.reason_code, rejectedAt: at },
          { idempotencyKey: `identity.kyc.rejected:${caseId}:${row.version}` },
        );
        sent += 1;
      }
      await tx`UPDATE kyc_case_events SET published_at = ${deps.now()} WHERE id = ${row.id}`;
    }
    return sent;
  });
}
