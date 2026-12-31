import { isDeepStrictEqual } from 'node:util';
import { endAccess } from '../auth/end-access.js';
import type { PayloadOf } from '@intafaced/events';
import { createHash, createPublicKey, verify } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import {
  assistantCall,
  assistantJob,
  type AssistantDecision,
  type AssistantJob,
  type AssistantProof,
  type AssistantReply,
  type AssistantCall,
  type AssistantProposal,
  type AssistantReview,
  type AssistantResult,
} from '@intafaced/contracts/identity-assistant-procedures';
import { normalized, fits } from './assistant-terms.js';
import { guidance } from './assistant-progress.js';
import { securityLockHolds } from '../auth/security-lock.js';

const unavailable = { ok: false, reason: 'unavailable' } as const;
const invalid = { ok: false, reason: 'invalid' } as const;

/** No bearer token, no owner session. The connector signs the exact JSON bytes in a separate domain. */
export function readProposal(input: AssistantProof): AssistantCall | null {
  try {
    const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: input.pairing }, format: 'jwk' });
    if (pub.export({ format: 'jwk' }).x !== input.pairing) return null;
    const text = Buffer.from(`assistant-job/v1\n${input.pairing}\n${input.at}\n${input.body}`);
    if (!verify(null, text, pub, Buffer.from(input.signature, 'base64url'))) return null;
    return assistantCall.parse(JSON.parse(input.body));
  } catch {
    return null;
  }
}

type Row = {
  id: string;
  pairing: string;
  ends_at: Date;
  ended_at: Date | null;
  control_version: string;
  owner_checks: unknown;
  proposals: unknown;
  last_stamp: string;
  reviewed_test: string | null;
  run_stopped: unknown;
  shared_receipt: unknown;
  lab_results: unknown;
  test_progress: string | null;
  owner_saw_start: boolean;
  start_refused: unknown;
};
function view(row: Row, version: string | null, now: number): AssistantJob {
  const state = row.ended_at ? 'ended' : row.ends_at.getTime() <= now ? 'expired' : version !== row.control_version ? 'locked' : 'open';
  const job = assistantJob.parse({
    id: row.id,
    pairing: row.pairing,
    until: row.ends_at.toISOString(),
    state,
    proposals: state === 'open' ? row.proposals : [],
    ...(state === 'open' && row.test_progress ? { testProgress: row.test_progress } : {}),
    ...(state === 'open' && row.owner_saw_start ? { ownerSawStart: true } : {}),
    ...(state === 'open' && row.shared_receipt ? { receipt: row.shared_receipt } : {}),
    ...(state === 'open' && row.lab_results ? { results: row.lab_results } : {}),
    ...(state === 'open' && row.run_stopped ? { stopped: row.run_stopped } : {}),
    ...(state === 'open' && row.reviewed_test && { reviewedTest: row.reviewed_test }),
  });
  return withCurrentExposure({ ...job, proposals: job.proposals.map(normalized) }, now);
}
function withCurrentExposure(job: AssistantJob, now: number): AssistantJob {
  const seen = job.stopped?.exposure;
  if (seen?.state === 'closing' && now - Date.parse(seen.at) > 30000) seen.state = 'unknown';
  return job;
}
function ownerView(row: Row, version: string | null, now: number): AssistantJob {
  const job = view(row, version, now);
  // An access change can end the connection, but the owner still needs the
  // stop receipt. view() has already removed everything the job could use.
  if (job.state !== 'open' && row.run_stopped) return withCurrentExposure(assistantJob.parse({ ...job, stopped: row.run_stopped }), now);
  if (job.state !== 'open') return job;
  return assistantJob.parse({
    ...job,
    ...(row.owner_checks ? { checked: row.owner_checks } : {}),
    ...(row.start_refused ? { refused: row.start_refused } : {}),
  });
}
/** The account's version while it may act, or null. */
async function current(tx: TransactionSql, userId: string, user: { status: string; version: string } | undefined) {
  if (user?.status !== 'active' || (await securityLockHolds(tx, userId))) return null;
  const [freeze] = await tx`SELECT 1 FROM account_self_freezes WHERE user_id=${userId} AND state='frozen'`;
  return freeze ? null : user.version;
}
/** Holds the account for a decision of its owner, so that two decisions, or a decision and a freeze, come one after the other. */
async function owner(tx: TransactionSql, userId: string) {
  const [user] = await tx<
    { status: string; version: string }[]
  >`SELECT status,identity_control_version::text AS version FROM users WHERE id=${userId} FOR UPDATE`;
  return current(tx, userId, user);
}
/** Reads the same and holds nothing: for the owner's list and for a program, which only ever changes a row of its own. */
async function glance(tx: TransactionSql, userId: string) {
  const [user] = await tx<
    { status: string; version: string }[]
  >`SELECT status,identity_control_version::text AS version FROM users WHERE id=${userId}`;
  return current(tx, userId, user);
}
async function clock(tx: TransactionSql) {
  const [row] = await tx<{ at: Date }[]>`SELECT clock_timestamp() AS at`;
  if (!row) throw new Error('The database clock did not answer');
  return row.at.getTime();
}

/** Immutable proposal slots. Only the app may do work with one. There is no general trade or pay call. */
export function propose(job: AssistantJob, call: AssistantCall, now: number): AssistantReply {
  if (job.state !== 'open' || call.tool === 'hello') return unavailable;
  if (call.tool === 'access' || call.tool === 'status' || call.tool === 'watch') return { ok: true, job };
  if (call.tool !== 'test' && call.tool !== 'prepare_run' && call.tool !== 'prepare_payment') return invalid;
  if (
    call.tool === 'prepare_payment' &&
    (/^\d{13}/.test(call.amount) || (call.note !== undefined && (call.note.trim() !== call.note || call.membership)))
  )
    return invalid;
  const proposal = normalized(call);
  const old = job.proposals.find((p) => p.tool === proposal.tool);
  if (old) return JSON.stringify(normalized(old)) === JSON.stringify(proposal) ? { ok: true, job } : { ok: false, reason: 'changed' };
  if (call.tool === 'test') {
    const minute = call.interval === '1m';
    if (!fits(call) || call.fast >= call.slow || minute !== (call.days === 2) || minute !== (call.rule === 'sma_above_hold'))
      return invalid;
  }
  if (call.tool === 'prepare_run') {
    const idea = job.proposals.find((p) => p.tool === 'test');
    if (!idea) return { ok: false, reason: 'wrong_order' };
    if (!fits(idea, call)) return invalid;
    if (Date.parse(call.until) <= now || Date.parse(call.until) > Date.parse(job.until)) return { ok: false, reason: 'expired' };
  }
  return { ok: true, job: assistantJob.parse({ ...job, proposals: [...job.proposals, proposal] }) };
}

async function waiting(tx: TransactionSql, userId: string, version: string | null) {
  if (!version) return undefined;
  const [q] = await tx<{ id: string; ends_at: Date; pairing: string | null }[]>`SELECT id,ends_at,pairing FROM assistant_invites
    WHERE user_id=${userId} AND control_version=${version} AND ends_at>clock_timestamp()`;
  return q && { id: q.id, until: q.ends_at.toISOString(), pairing: q.pairing };
}

export class AssistantJobs {
  constructor(
    private readonly sql: Sql,
    private readonly enabled: boolean,
    private readonly canStart = false,
  ) {}
  async stopped({
    userId,
    runId,
    reason,
    endedAt,
    exposure,
  }: PayloadOf<'strategyRunEnded'> | PayloadOf<'assistantRunObserved'>): Promise<void> {
    if (!this.canStart || runId[14] !== '8') return;
    const stopped = { at: new Date(endedAt).toISOString(), reason, ...(exposure ? { exposure } : {}) };
    // Trading can report the final position after the owner disconnected and
    // erased the review. Only a run event for this exact owner and job counts.
    await this.sql`UPDATE assistant_jobs SET run_stopped=${this.sql.json(stopped)} WHERE user_id=${userId} AND id=${runId}
      AND (reviewed_test IS NOT NULL OR ended_at IS NOT NULL OR start_refused IS NOT NULL)
      AND (run_stopped IS NULL OR (
        run_stopped->>'reason'=${reason} AND run_stopped->>'at'=${stopped.at}
        AND coalesce(run_stopped#>>'{exposure,state}','unknown') <> 'closed'
        AND coalesce((run_stopped#>>'{exposure,at}')::timestamptz,'-infinity') < ${exposure?.at ?? null}::timestamptz
      ))`;
  }
  /** Trading needs only the identifiers, never proposals or their contents. A stop works even if pairing is disabled. */
  async connections(userId: string, stop: boolean): Promise<string[]> {
    return this.sql.begin(async (tx) => {
      if (stop) await endAccess(tx, userId, { kind: 'assistant' });
      const rows = await tx<
        { id: string }[]
      >`SELECT id FROM assistant_jobs WHERE user_id=${userId} AND ended_at IS NULL AND ends_at>clock_timestamp()
        UNION ALL SELECT id FROM assistant_invites WHERE user_id=${userId} AND ends_at>clock_timestamp()`;
      return rows.map((row) => row.id);
    });
  }
  async list(userId: string) {
    if (!this.enabled) return { enabled: false, jobs: [], invite: undefined };
    return this.sql.begin(async (tx) => {
      const version = await glance(tx, userId);
      const jobs = await tx<Row[]>`SELECT * FROM assistant_jobs WHERE user_id=${userId} ORDER BY created_at DESC LIMIT 20`;
      const now = await clock(tx);
      return {
        enabled: true,
        invite: await waiting(tx, userId, version),
        canStart: this.canStart,
        jobs: jobs.map((row) => ownerView(row, version, now)),
      };
    });
  }
  /** Re-read the current owner and immutable slots on every signing step. The connector cannot reach this method. */
  async review(userId: string, id: string): Promise<AssistantReview | null> {
    const now = await this.reviewNow(userId, id);
    return now === 'over' ? null : now;
  }
  /** `over`: that job goes on never again, so a start of it that still waits can end. Null: not reviewed, or not as it stands now. */
  async reviewNow(userId: string, id: string): Promise<AssistantReview | 'over' | null> {
    if (!this.enabled || !this.canStart) return null;
    return this.sql.begin(async (tx) => {
      const version = await owner(tx, userId);
      const [row] = await tx<Row[]>`SELECT * FROM assistant_jobs WHERE user_id=${userId} AND id=${id}`;
      if (!row || !version) return null;
      const now = await clock(tx);
      const job = ownerView(row, version, now);
      const idea = job.proposals.find((p) => p.tool === 'test');
      const limits = job.proposals.find((p) => p.tool === 'prepare_run');
      if (job.state !== 'open' || job.stopped || (limits && Date.parse(limits.until) <= now)) return 'over';
      if (!job.reviewedTest || !idea || !limits || !fits(idea, limits)) return null;
      if (!job.checked || job.checked[0]?.testId !== job.reviewedTest) return null;
      if (job.results?.some((shared, i) => shared.testId !== job.checked?.[i]?.testId)) return null;
      return { testId: job.reviewedTest, idea, limits, checks: job.checked };
    });
  }
  async decide(
    userId: string,
    input: AssistantDecision,
    read?:
      | ((idea: AssistantReview['idea']) => Promise<AssistantResult | AssistantResult[] | null>)
      | {
          receipt: (draft: Extract<AssistantProposal, { tool: 'prepare_payment' }>) => Promise<NonNullable<AssistantJob['receipt']> | null>;
        },
  ): Promise<AssistantReply> {
    if (!this.enabled && input.action === 'pair') return unavailable;
    // Read as the person, outside the lock. Check the same job again after the network round trip.
    let receipt: AssistantJob['receipt'] | null;
    if (input.action === 'share_receipt') {
      if (!this.enabled || typeof read !== 'object' || input.itemId !== input.id) return unavailable;
      const job = (await this.list(userId)).jobs.find((j) => j.id === input.id && j.state === 'open');
      const draft = job?.proposals.find((p) => p.tool === 'prepare_payment');
      if (!job || !draft || draft.membership) return unavailable;
      receipt = job.receipt ?? (await read.receipt(draft));
      if (!receipt || receipt.id !== job.id) return unavailable;
    }
    let result: AssistantResult | null = null;
    let checks: AssistantResult[] = [];
    if (input.action === 'share_test' || input.action === 'check_run' || input.action === 'review_run') {
      if (!this.enabled || typeof read !== 'function') return unavailable;
      const job = (await this.list(userId)).jobs.find((j) => j.id === input.id && j.state === 'open');
      const idea = job?.proposals.find((p) => p.tool === 'test');
      if (!idea) return unavailable;
      const answer = await read(idea);
      if (!answer) return unavailable;
      checks = Array.isArray(answer) ? answer : [answer];
      result = checks[0] ?? null;
      if (!result || checks.length > 2 || checks.some((c) => !c.realCosts || c.trades < 1 || c.verdict === 'broken')) return unavailable;
      if (checks[1] && (checks[1].kind !== 'final' || result.to !== checks[1].from)) return unavailable;
      if (input.action === 'review_run') {
        if (result.kind !== 'try' || result.testId !== input.review.testId) return unavailable;
      } else if (result.testId !== input.testId) return unavailable;
    }
    return this.sql.begin(async (tx): Promise<AssistantReply> => {
      const version = await owner(tx, userId);
      if (input.action === 'cancel_invite') {
        // Pair and cancel hold the same owner row. A delayed press on another
        // device must never dismiss a new invitation or disconnect a job.
        const [accepted] = await tx`SELECT id FROM assistant_jobs WHERE user_id=${userId} AND invite_id=${input.id} LIMIT 1`;
        if (accepted) return { ok: false, reason: 'changed' };
        await tx`DELETE FROM assistant_invites WHERE user_id=${userId} AND id=${input.id}`;
        return { ok: true, job: null };
      }
      if (input.action === 'invite') {
        if (!this.enabled || !version) return unavailable;
        await tx`INSERT INTO assistant_invites(user_id,control_version,claim) VALUES(${userId},${version},${input.claim})
         ON CONFLICT(user_id) DO UPDATE SET id=excluded.id,ends_at=excluded.ends_at,pairing=NULL,control_version=excluded.control_version,claim=excluded.claim`;
        return { ok: true, job: null, invite: await waiting(tx, userId, version) };
      }
      if (input.action === 'share_receipt') {
        if (!version || !receipt) return unavailable;
        const [row] = await tx<Row[]>`SELECT * FROM assistant_jobs WHERE user_id=${userId} AND id=${input.id} FOR UPDATE`;
        if (!row) return unavailable;
        const job = view(row, version, await clock(tx));
        const draft = job.proposals.find((p) => p.tool === 'prepare_payment');
        if (
          job.state !== 'open' ||
          !draft ||
          draft.membership ||
          draft.amount !== receipt.amount ||
          draft.handle !== receipt.handle ||
          draft.asset !== receipt.asset
        )
          return unavailable;
        if (job.receipt) return { ok: true, job };
        await tx`UPDATE assistant_jobs SET shared_receipt=${tx.json(receipt)} WHERE id=${job.id}`;
        return { ok: true, job: { ...job, receipt } };
      }
      if (input.action === 'progress') {
        if (!this.enabled || !version) return unavailable;
        const [row] = await tx<Row[]>`SELECT * FROM assistant_jobs WHERE user_id=${userId} AND id=${input.id} FOR UPDATE`;
        if (!row) return unavailable;
        const job = view(row, version, await clock(tx));
        if (job.state !== 'open' || job.stopped || !job.proposals.some((p) => p.tool === 'test')) return unavailable;
        if (input.stage === 'owner_saw_start') {
          if (!this.canStart || !job.reviewedTest) return unavailable;
          await tx`UPDATE assistant_jobs SET owner_saw_start=true WHERE id=${job.id}`;
          return { ok: true, job: { ...job, ownerSawStart: true } };
        }
        if (job.results?.length) return unavailable;
        await tx`UPDATE assistant_jobs SET test_progress=${input.stage} WHERE id=${job.id}`;
        return { ok: true, job: { ...job, testProgress: input.stage } };
      }
      if (input.action === 'check_run') {
        if (!version || !this.canStart || !result || result.kind !== 'try') return unavailable;
        const [row] = await tx<Row[]>`SELECT * FROM assistant_jobs WHERE user_id=${userId} AND id=${input.id} FOR UPDATE`;
        if (!row) return unavailable;
        const job = ownerView(row, version, await clock(tx));
        if (job.state !== 'open' || job.stopped || !job.proposals.some((p) => p.tool === 'prepare_run')) return unavailable;
        if (
          job.results?.some((previous, i) => previous.testId !== checks[i]?.testId) ||
          (job.checked?.[0]?.testId && job.checked[0].testId !== result.testId)
        )
          return { ok: false, reason: 'changed' };
        if (!isDeepStrictEqual(job.checked, checks)) {
          await tx`UPDATE assistant_jobs SET owner_checks=${tx.json(checks)},reviewed_test=NULL WHERE id=${job.id}`;
        }
        return {
          ok: true,
          job: { ...job, checked: checks, ...(!isDeepStrictEqual(job.checked, checks) ? { reviewedTest: undefined } : {}) },
        };
      }
      if (input.action === 'share_test') {
        if (!result || !version) return unavailable;
        const [row] = await tx<Row[]>`SELECT * FROM assistant_jobs WHERE user_id=${userId} AND id=${input.id} FOR UPDATE`;
        if (!row) return unavailable;
        const job = view(row, version, await clock(tx));
        if (job.state !== 'open') return unavailable;
        if (row.owner_checks) {
          const seen = ownerView(row, version, await clock(tx)).checked?.find((c) => c.kind === result.kind);
          if (seen && seen.testId !== result.testId) return { ok: false, reason: 'changed' };
        }
        const results = job.results ?? [];
        const current = results.find((r) => r.kind === result.kind);
        if (current) return current.testId === result.testId ? { ok: true, job } : { ok: false, reason: 'changed' };
        if (result.kind === 'final' && results[0]?.to !== result.from) return { ok: false, reason: 'wrong_order' };
        if (result.kind === 'try' && job.reviewedTest && job.reviewedTest !== result.testId) return { ok: false, reason: 'changed' };
        const shared = [...results, result];
        await tx`UPDATE assistant_jobs SET test_progress=NULL,lab_results=${tx.json(shared)} WHERE id=${job.id}`;
        return { ok: true, job: { ...job, results: shared } };
      }
      if (input.action === 'review_run') {
        if (!this.enabled || !this.canStart || !version || input.id[14] !== '8') return unavailable;
        const [row] = await tx<Row[]>`SELECT * FROM assistant_jobs WHERE user_id=${userId} AND id=${input.id} FOR UPDATE`;
        if (!row) return unavailable;
        const now = await clock(tx);
        const job = ownerView(row, version, now);
        const { idea, limits, testId } = input.review;
        if (job.stopped || job.state !== 'open' || !fits(idea, limits) || Date.parse(limits.until) <= now) return unavailable;
        if (
          !isDeepStrictEqual(job.checked, checks) ||
          !isDeepStrictEqual(input.review.checks, checks) ||
          !isDeepStrictEqual(
            input.acknowledged ?? [],
            checks.filter((c) => c.verdict !== 'nothing_against_it' || c.net.startsWith('-')).map((c) => c.testId),
          ) ||
          job.results?.some((old, i) => old.testId !== checks[i]?.testId) ||
          (job.reviewedTest && job.reviewedTest !== testId) ||
          ![idea, limits].every((slot) => job.proposals.some((old) => JSON.stringify(old) === JSON.stringify(slot)))
        )
          return { ok: false, reason: 'changed' };
        await tx`UPDATE assistant_jobs SET reviewed_test=${testId},start_refused=NULL WHERE id=${input.id}`;
        return { ok: true, job: { ...job, reviewedTest: testId, refused: undefined } };
      }
      if (input.action === 'start_refused') {
        // Nothing of that start stands, so the yes it was for is used up: the next one is given anew, to figures read anew.
        if (!this.canStart) return unavailable;
        const [row] = await tx<Row[]>`SELECT * FROM assistant_jobs WHERE user_id=${userId} AND id=${input.id} FOR UPDATE`;
        if (!row) return unavailable;
        const now = await clock(tx);
        const job = ownerView(row, version, now);
        if (job.state !== 'open' || job.stopped || job.ownerSawStart || job.reviewedTest !== input.testId)
          return { ok: false, reason: 'changed' };
        const refused = { at: new Date(now).toISOString(), words: input.words };
        await tx`UPDATE assistant_jobs SET reviewed_test=NULL,start_refused=${tx.json(refused)} WHERE id=${job.id}`;
        return { ok: true, job: { ...job, reviewedTest: undefined, refused } };
      }
      if (input.action !== 'pair') {
        await endAccess(tx, userId, input.action === 'end' ? { kind: 'assistant', id: input.id } : { kind: 'assistant' });
        return { ok: true, job: null };
      }
      if (!version) return unavailable;
      const now = await clock(tx);
      const until = Date.parse(input.until);
      if (until - now < 10_000 || until - now > 86_400_000) return { ok: false, reason: 'expired' };
      const [known] = await tx<Row[]>`SELECT * FROM assistant_jobs WHERE user_id=${userId} AND pairing=${input.pairing}`;
      if (known) {
        const job = view(known, version, now);
        return job.state === 'open' && known.ends_at.getTime() === until ? { ok: true, job } : { ok: false, reason: 'changed' };
      }
      const pending = await waiting(tx, userId, version);
      if (!pending || pending.id !== input.invite || pending.pairing !== input.pairing) return unavailable;
      const [cap] =
        await tx`SELECT count(*) AS n FROM assistant_jobs WHERE user_id=${userId} AND created_at>clock_timestamp()-interval '24 hours'`;
      if (!cap || BigInt(cap.n) >= 20n) return { ok: false, reason: 'limit' };
      const [job] = await tx<Row[]>`INSERT INTO assistant_jobs(user_id,pairing,control_version,ends_at,invite_id)
        VALUES(${userId},${input.pairing},${version},${new Date(until)},${pending.id}) ON CONFLICT (pairing) DO NOTHING RETURNING *`;
      if (job) await tx`DELETE FROM assistant_invites WHERE user_id=${userId}`;
      return job ? { ok: true, job: view(job, version, now) } : unavailable;
    });
  }
  async ask(input: AssistantProof): Promise<AssistantReply> {
    if (!this.enabled) return unavailable;
    const call = readProposal(input);
    if (!call) return unavailable;
    return this.sql.begin(async (tx): Promise<AssistantReply> => {
      if (call.tool === 'hello') {
        // Only the file the owner downloaded knows the secret, so nobody else can take their invitation. The first program that shows it keeps it.
        const claim = createHash('sha256').update(call.secret).digest('base64url');
        const [invite] = await tx<{ user_id: string }[]>`SELECT user_id FROM assistant_invites
          WHERE id=${call.invite} AND claim=${claim} AND pairing IS NULL AND ends_at>clock_timestamp()`;
        if (!invite || Math.abs(input.at - (await clock(tx))) > 30_000) return unavailable;
        const version = await glance(tx, invite.user_id);
        if (version)
          await tx`UPDATE assistant_invites SET pairing=${input.pairing} WHERE id=${call.invite} AND claim=${claim}
            AND control_version=${version} AND ends_at>clock_timestamp() AND pairing IS NULL`;
        // The connector learns nothing about the account or whether the invitation exists.
        return unavailable;
      }
      const fresh = (row: Row, now: number) =>
        !row.ended_at && row.ends_at.getTime() > now && Math.abs(input.at - now) <= 30_000 && BigInt(row.last_stamp) < BigInt(input.at);
      // An old, ended or repeated call goes no further than this read and holds nobody up.
      const [seen] = await tx<(Row & { user_id: string })[]>`SELECT * FROM assistant_jobs WHERE pairing=${input.pairing}`;
      if (!seen || !fresh(seen, await clock(tx))) return unavailable;
      // The job's own row is what counts. An end, a yes and another call all wait for it, so everything is asked again once it is held.
      const [row] = await tx<Row[]>`SELECT * FROM assistant_jobs WHERE id=${seen.id} FOR UPDATE`;
      const version = await glance(tx, seen.user_id);
      const now = await clock(tx);
      if (!row || !fresh(row, now)) return unavailable;
      const job = view(row, version, now);
      if (job.state !== 'open') return unavailable;
      const result = propose(job, call, now);
      const proposals = result.ok && result.job ? result.job.proposals : job.proposals;
      await tx`UPDATE assistant_jobs SET last_stamp=${input.at},proposals=${tx.json(proposals)} WHERE id=${row.id}`;
      return result.ok && result.job ? { ...result, advice: guidance(result.job) } : result;
    });
  }
}
