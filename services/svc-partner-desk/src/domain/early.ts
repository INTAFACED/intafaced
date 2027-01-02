import type { LeaderPart, Recipient, RefusalCode } from '@intafaced/partner-desk-contract';
import { instant, type Context, type Tx } from '../context.js';
import type { PartnerDeskEnv } from '../env.js';
import { Refusal } from '../errors.js';
import { sharePercent, shrunk, splitOf, type Split } from './split.js';
import { sure } from '@intafaced/feature-kit';

const DAY_MS = 86_400_000;
/** So long before the end the leader is reminded, and so long after it they still read what happened. */
const NOTICE_MS = 30 * DAY_MS;

export interface LeaderShares {
  /** Everybody's largest part of the app fee. */
  readonly everybody: number;
  /** The leaders the owner gave another one. */
  readonly own: ReadonlyMap<string, number>;
  readonly early: number;
  readonly days: number;
  readonly most: number;
  /** Who the owner named. Their time only begins with their first desk. */
  readonly named: ReadonlySet<string>;
}

/** The owner's settings for the leader's part. None of them has a default, and each one that is blank refuses by its name. */
export function leaderShares(env: PartnerDeskEnv): LeaderShares {
  const need = <T>(value: T | undefined, code: RefusalCode, what: string): T => {
    if (value === undefined) throw new Refusal(code, `${what} is not set yet.`);
    return value;
  };
  return {
    everybody: need(env.PARTNER_DESK_LEADER_SHARE_MAX, 'owner.leader_share_unset', "The leader's part of the fee"),
    own: env.PARTNER_DESK_LEADER_SHARES,
    early: need(env.PARTNER_DESK_EARLY_SHARE, 'owner.early_share_unset', "The early leaders' part of the fee"),
    days: need(env.PARTNER_DESK_EARLY_DAYS, 'owner.early_days_unset', "How long the early leaders' part holds"),
    most: need(env.PARTNER_DESK_EARLY_MOST, 'owner.early_most_unset', 'How many leaders can be early ones'),
    named: new Set(env.PARTNER_DESK_EARLY_LEADERS),
  };
}

/** This leader's largest part by today's settings, without what an early one was promised. */
export const shareOf = ({ own, everybody }: LeaderShares, leader: string): number => own.get(leader) ?? everybody;

export interface EarlyRow {
  leader: string;
  since_ms: string;
  until_ms: string;
  share: number;
  later_share: number;
  ended_ms: string | null;
}
const rowOf = async (tx: Tx, leader: string): Promise<EarlyRow | undefined> =>
  (await tx<EarlyRow[]>`SELECT * FROM partner_desk.early_leaders WHERE leader = ${leader}`)[0];

/**
 * The largest part this leader may give out now. For one the owner named, the first desk starts the time, and that is decided here
 * once: the table is locked, so of two leaders who take the last place in the same moment only one gets it.
 */
export async function startOrRead(tx: Tx, { shares, leader, now }: { shares: LeaderShares; leader: string; now: number }): Promise<number> {
  const later = shareOf(shares, leader);
  // Held until the desk is stored, so that the end of the time cannot pass in between.
  await tx`SELECT 1 FROM partner_desk.early_leaders WHERE leader = ${leader} FOR SHARE`;
  let row = await rowOf(tx, leader);
  if (!row && shares.named.has(leader)) {
    await tx`LOCK TABLE partner_desk.early_leaders IN SHARE ROW EXCLUSIVE MODE`;
    await tx`
      INSERT INTO partner_desk.early_leaders (leader, since_ms, until_ms, share, later_share)
      SELECT ${leader}, ${now}, ${now + shares.days * DAY_MS}, ${Math.max(shares.early, later)}, ${later}
      WHERE (SELECT count(*) FROM partner_desk.early_leaders) < ${shares.most} ON CONFLICT DO NOTHING`;
    row = await rowOf(tx, leader);
  }
  return mostNow(row, later, now);
}

/** The largest part a leader may give out now. What was promised to an early one never keeps them below what everybody else gets. */
export const mostNow = (row: EarlyRow | undefined, later: number, now: number): number =>
  row && now < Number(row.until_ms) ? Math.max(row.share, later) : later;

/** What the leader reads about their part. Before the first desk of a leader the owner named, it says what they will get. */
export async function leaderPart(ctx: Context, leader: string): Promise<LeaderPart | null> {
  let shares: LeaderShares;
  try {
    shares = leaderShares(ctx.env);
  } catch {
    return null;
  }
  const { now } = await ctx.venue.clock();
  const row = await rowOf(ctx.sql, leader),
    most = shareOf(shares, leader);
  if (!row) {
    const [later, early] = [sharePercent(most), sharePercent(shares.early)];
    const plain: LeaderPart = { share: most, sharePercent: later, until: null, afterwardsPercent: null, notice: null };
    const [taken] = await ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM partner_desk.early_leaders`;
    if (!shares.named.has(leader) || sure(taken).n >= shares.most || most >= shares.early) return plain;
    return {
      share: shares.early,
      sharePercent: early,
      until: null,
      afterwardsPercent: later,
      notice: `You are one of the first leaders: your part is ${early} of the app fee for ${shares.days} days, counted from your first group, and ${later} after that.`,
    };
  }
  return begunPart(row, most, now);
}

/** The same for a leader whose time has begun. `later` is their part by today's settings, which can have changed since. */
export function begunPart(row: EarlyRow, later: number, now: number): LeaderPart {
  const until = Number(row.until_ms);
  const share = mostNow(row, later, now);
  const [day, part, then] = [instant(until).slice(0, 10), sharePercent(share), sharePercent(row.later_share)];
  const nobodySigns = 'It happens by itself: your members pay the same fee, nobody has to sign, and you do not have to do anything.';
  if (now >= until) {
    // The desks were lowered to what their members had read. A new split goes by today's settings, and both are said if they differ.
    const notice =
      later === row.later_share
        ? `Since ${day} your part of the app fee is ${part}, no longer ${sharePercent(row.share)}. ${nobodySigns}`
        : `Since ${day} your desks give out at most ${then} of the app fee, as your members had read. With a new split you may give out up to ${part}, and your members then have to accept it.`;
    return { share, sharePercent: part, until: null, afterwardsPercent: null, notice: now < until + NOTICE_MS ? notice : null };
  }
  return {
    share,
    sharePercent: part,
    until: instant(until),
    afterwardsPercent: then,
    notice:
      now >= until - NOTICE_MS
        ? `On ${day} your part of the app fee goes from ${part} to ${then}. ${nobodySigns} Orders that wait in the book by then keep ${part}.`
        : null,
  };
}

/**
 * The end of a leader's early time, in one step for all their desks: each split in use that gives out more than the later share gets a
 * new version that gives out exactly that. Members who had accepted the split accept this one with it, because they were told of it when
 * they did: the fee, their maximum and who is paid stay the same. Orders that were signed before keep what was signed.
 */
export async function endEarlyTimes(ctx: Context, now: number): Promise<void> {
  const due = await ctx.sql<
    { leader: string }[]
  >`SELECT leader FROM partner_desk.early_leaders WHERE ended_ms IS NULL AND until_ms <= ${now}`;
  for (const { leader } of due)
    await ctx.sql.begin(async (tx) => {
      const [row] = await tx<EarlyRow[]>`SELECT * FROM partner_desk.early_leaders WHERE leader = ${leader} AND ended_ms IS NULL FOR UPDATE`;
      if (!row) return;
      const desks = await tx<{ id: string }[]>`SELECT id FROM partner_desk.desks WHERE leader = ${leader} ORDER BY id FOR UPDATE`;
      for (const { id } of desks) await lowerDesk(tx, { deskId: id, most: row.later_share, now });
      await tx`UPDATE partner_desk.early_leaders SET ended_ms = ${now} WHERE leader = ${leader}`;
    });
}

/**
 * Every split that an active member accepted, and the newest one. INTAFACED's own app goes by what a member accepted, so an older split
 * that stayed as it is would give out the larger part for good. The newest is written last: it stays the one to join and to accept.
 */
async function lowerDesk(tx: Tx, { deskId, most, now }: { deskId: string; most: number; now: number }): Promise<void> {
  const newest = await splitOf(tx, deskId);
  const older = await tx<{ version: number }[]>`
    SELECT DISTINCT accepted_version AS version FROM partner_desk.members
    WHERE desk_id = ${deskId} AND left_at IS NULL AND accepted_version <> ${newest.version} ORDER BY version`;
  const splits = [];
  for (const { version } of older) splits.push(await splitOf(tx, deskId, version));
  const givesTooMuch = (split: Split) => split.recipients.reduce((sum, r) => sum + r.share, 0) > most;
  const tooMuch = splits.filter(givesTooMuch);
  if (tooMuch.length === 0 && !givesTooMuch(newest)) return;
  let version = newest.version;
  for (const split of [...tooMuch, newest]) {
    version += 1;
    await insertSplit(tx, { deskId, split: { ...split, version, recipients: shrunk(split.recipients, most) }, sinceMs: now });
    await tx`UPDATE partner_desk.members SET accepted_version = ${version}
             WHERE desk_id = ${deskId} AND left_at IS NULL AND accepted_version = ${split.version}`;
  }
}

/** Whether this desk's split gives out more than it may by now, so it has to be brought down before anything is prepared with it. */
export async function isOverdue(tx: Tx, deskId: string, now: number): Promise<boolean> {
  const rows = await tx`
    SELECT 1 FROM partner_desk.early_leaders e JOIN partner_desk.desks d ON d.leader = e.leader
    WHERE d.id = ${deskId} AND e.ended_ms IS NULL AND e.until_ms <= ${now}`;
  return rows.length > 0;
}

export async function insertSplit(
  tx: Tx,
  {
    deskId,
    split,
    sinceMs,
  }: {
    deskId: string;
    split: { version: number; builder: string; feeTenthsBp: number; recipients: readonly Recipient[] };
    sinceMs: number;
  },
): Promise<void> {
  await tx`INSERT INTO partner_desk.desk_splits (desk_id, version, builder, fee_tenths_bp, since_ms, made_no)
           VALUES (${deskId}, ${split.version}, ${split.builder}, ${split.feeTenthsBp}, ${sinceMs}, nextval('partner_desk.look_no'))`;
  for (const [position, r] of split.recipients.entries())
    await tx`INSERT INTO partner_desk.desk_split_recipients (desk_id, version, position, address, share)
             VALUES (${deskId}, ${split.version}, ${position}, ${r.address}, ${r.share})`;
}
