/**
 * A trading group inside INTAFACED's app. svc-trade asks, for somebody who is signed in there and with a wallet it knows is theirs, so nothing here
 * asks for a signature or asks the exchange: both already happened over there.
 */
import type { DeskTerms, GroupInApp } from '@intafaced/partner-desk-contract';
import type { Context } from '../context.js';
import { Refusal } from '../errors.js';
import { enter, onceIn } from './desks.js';
import { deskTermsOf } from './elsewhere.js';
import { splitOf } from './split.js';

interface DeskRow {
  id: string;
  code: string;
  name: string;
  led_by: string | null;
  leader: string;
}
const inApp = ({ code, name, led_by, leader }: DeskRow, terms: DeskTerms): GroupInApp => ({ code, name, ledBy: led_by, leader, terms });

async function deskOf(ctx: Context, code: string): Promise<DeskRow | null> {
  const [desk] = await ctx.sql<DeskRow[]>`
    SELECT id, invite_code AS code, name, led_by, leader FROM partner_desk.desks WHERE invite_code = ${code} AND status = 'active'`;
  return desk ?? null;
}

export async function groupByCode(ctx: Context, code: string): Promise<GroupInApp | null> {
  const desk = await deskOf(ctx, code);
  if (!desk) return null;
  const split = await splitOf(ctx.sql, desk.id);
  return inApp(desk, {
    deskId: desk.id,
    version: split.version,
    builder: split.builder,
    agreedMaxTenthsBp: split.feeTenthsBp,
    recipients: [...split.recipients],
  });
}

export async function groupOfAccount(ctx: Context, account: string): Promise<GroupInApp | null> {
  // What their orders carry, and nothing beside it: so the page never says anything else than what is paid.
  const terms = await deskTermsOf(ctx, account);
  if (!terms) return null;
  const [desk] = await ctx.sql<
    DeskRow[]
  >`SELECT id, invite_code AS code, name, led_by, leader FROM partner_desk.desks WHERE id = ${terms.deskId}`;
  return desk ? inApp(desk, terms) : null;
}

export async function joinFromApp(
  ctx: Context,
  { account, code, version, agreedMaxTenthsBp }: { account: string; code: string; version: number; agreedMaxTenthsBp: number },
): Promise<GroupInApp | null> {
  const desk = await deskOf(ctx, code);
  if (!desk)
    throw new Refusal('invite.not_found', 'This link leads to no group. Ask whoever sent it for the whole link, and open that one.');
  await onceIn(
    ctx.sql.begin(async (tx) => {
      // Never more than the wallet signed over there, and never more than the group's own terms.
      await enter(tx, { account, deskId: desk.id, version, most: (fee) => Math.min(fee, agreedMaxTenthsBp), cameBy: null });
      // It is signed already: svc-trade asked the exchange before it came here. So the leader doesn't read that somebody still has it to do.
      await tx`
        UPDATE partner_desk.members SET venue_max_tenths_bp = agreed_max_tenths_bp, venue_max_read_ms = ${ctx.venue.about() ?? Date.now()}
        WHERE account = ${account} AND desk_id = ${desk.id} AND left_at IS NULL AND venue_max_read_ms IS NULL`;
    }),
  );
  return groupOfAccount(ctx, account);
}

export async function leaveFromApp(ctx: Context, { account, code }: { account: string; code: string }): Promise<GroupInApp | null> {
  await ctx.sql`
    UPDATE partner_desk.members SET left_at = now()
    WHERE account = ${account} AND left_at IS NULL AND desk_id = (SELECT id FROM partner_desk.desks WHERE invite_code = ${code})`;
  return groupOfAccount(ctx, account);
}
