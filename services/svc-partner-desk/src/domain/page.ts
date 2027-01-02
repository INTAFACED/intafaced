/**
 * The page of a group: what its leader put there, for that leader and for whoever is a member now. Everybody else gets the same null, whether they
 * left, were never in, or ask for a group that doesn't exist. Of the members it says a number to the leader alone, as of the last full hour (`for-leader.ts`).
 */
import { claimRow } from '@intafaced/db';
import { groupPageSchema, type GroupPage, type GroupPageChange, type LedGroup } from '@intafaced/contracts/trade-group-page';
import { sure } from '@intafaced/feature-kit';
import type { Context, Tx } from '../context.js';
import { Refusal } from '../errors.js';
import { createDesk, ownerSettings } from './desks.js';
import { leaderPart } from './early.js';

interface Row {
  id: string;
  code: string;
  name: string;
  led_by: string | null;
  leader: string;
  version: number | null;
  markets: unknown;
  sessions: unknown;
  scans: unknown;
  desk: unknown;
  results: boolean | null;
  members: number;
}
export interface PageOf {
  readonly page: GroupPage | null;
  readonly leader: string | null;
}

/** The one place that decides who sees a group's page: its leader, and whoever is a member at this moment. */
async function seenBy(sql: Tx, account: string, code: string): Promise<Row | null> {
  const [row] = await sql<Row[]>`
    SELECT d.id, d.invite_code AS code, d.name, d.led_by, d.leader, p.version, p.markets, p.sessions, p.scans, p.desk, p.results,
      (SELECT count(DISTINCT m.account)::int FROM partner_desk.members m WHERE m.desk_id = d.id AND m.told_hour_ms IS NOT NULL AND m.told_here) AS members
    FROM partner_desk.desks d LEFT JOIN partner_desk.group_pages p ON p.desk_id = d.id
    WHERE d.invite_code = ${code} AND d.status = 'active' AND (d.leader = ${account} OR EXISTS (
      SELECT 1 FROM partner_desk.members m WHERE m.desk_id = d.id AND m.account = ${account} AND m.left_at IS NULL))`;
  return row ?? null;
}

function shown(row: Row | null, account: string): PageOf {
  if (!row) return { page: null, leader: null };
  const leads = row.leader === account;
  const page = groupPageSchema.parse({
    code: row.code,
    name: row.name,
    ledBy: row.led_by,
    leads,
    members: leads ? row.members : null,
    version: row.version ?? 0,
    markets: row.markets ?? [],
    sessions: row.sessions ?? [],
    scans: row.scans ?? [],
    desk: row.desk ?? null,
    results: row.results ?? false,
  });
  return { page, leader: row.leader };
}

export const pageFor = async (ctx: Context, { account, code }: { account: string; code: string }): Promise<PageOf> =>
  shown(await seenBy(ctx.sql, account, code), account);

/** The same whatever order the database gave the names back in. */
const plain = (value: unknown): string =>
  JSON.stringify(value, (_, one: unknown) =>
    typeof one === 'object' && one !== null && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1)))
      : one,
  );

export async function changePage(
  ctx: Context,
  { account, code, version, change }: { account: string; code: string; version: number; change: GroupPageChange },
): Promise<PageOf> {
  return claimRow(ctx.sql, {
    lock: (tx) => tx<{ id: string }[]>`
      SELECT id FROM partner_desk.desks WHERE invite_code = ${code} AND leader = ${account} AND status = 'active' FOR UPDATE`,
    decide: async ([desk], tx) => {
      // A member reads the same as somebody who was never in it: who leads is nothing to try out here.
      if (!desk) throw new Refusal('desk.not_found', 'There is no such group.');
      const now = sure(shown(await seenBy(tx, account, code), account).page);
      const next = { ...now, ...change };
      // A change whose answer got lost is sent again, and is there already.
      if (plain(next) === plain(now)) return { page: now, leader: account };
      if (now.version !== version)
        throw new Refusal('page.changed', 'This page was changed on another device. Look at it as it is now, then change it.');
      await tx`
        INSERT INTO partner_desk.group_pages AS p (desk_id, version, markets, sessions, scans, desk, results)
        VALUES (${desk.id}, ${now.version + 1}, ${tx.json(next.markets)}, ${tx.json(next.sessions)}, ${tx.json(next.scans)}, ${tx.json(next.desk)}, ${next.results})
        ON CONFLICT (desk_id) DO UPDATE SET version = excluded.version, markets = excluded.markets, sessions = excluded.sessions,
          scans = excluded.scans, desk = excluded.desk, results = excluded.results, updated_at = now()`;
      return shown(await seenBy(tx, account, code), account);
    },
  });
}

export const groupsLedBy = async (ctx: Context, account: string): Promise<LedGroup[]> => [
  ...(await ctx.sql<LedGroup[]>`
    SELECT invite_code AS code, name FROM partner_desk.desks WHERE leader = ${account} AND status = 'active' ORDER BY created_ms DESC, id LIMIT 50`),
];

/** The leader's whole part goes to the wallet they trade with. Whoever wants to share it out does that on the Partner desk. */
export async function startFromApp(
  ctx: Context,
  { account, name, ledBy }: { account: string; name: string; ledBy: string | null },
): Promise<LedGroup> {
  // Says by name what isn't set yet.
  ownerSettings(ctx);
  const desk = await createDesk(ctx, account, {
    name,
    ledBy: ledBy ?? undefined,
    recipients: [{ address: account, share: sure(await leaderPart(ctx, account)).share }],
  });
  return { code: desk.inviteCode, name: desk.name };
}
