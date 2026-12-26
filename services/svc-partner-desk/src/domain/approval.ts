import type { Context } from '../context.js';
import { sure } from '@intafaced/feature-kit';

/** How old a maximum may be before one that does not fit is asked about again. */
const JUST_READ_MS = 5_000;
/** While the member still has something to sign, or signed it elsewhere, it is read this often. */
const UNSIGNED_KEPT_MS = 60_000;
/** What one question about it costs: see `weightOf`. */
const WEIGHT = 20;

/** The most a member lets INTAFACED charge at the venue, and when we read that, on the venue's clock. */
export interface HeldMaximum {
  readonly most: number | null;
  readonly readMs: number | null;
}

export const ageOf = (ctx: Context, held: HeldMaximum): number =>
  held.readMs === null ? Number.POSITIVE_INFINITY : (ctx.venue.about() ?? Date.now()) - held.readMs;

/** Asks the venue, and writes down what it says with its time. */
export async function readMaximum(
  ctx: Context,
  { account, builder, good }: { account: string; builder: string; good?: (most: number) => boolean | undefined },
): Promise<{ most: number; readMs: number }> {
  const most = await ctx.venue.approvedMax(account, { builder, good });
  const readMs = ctx.venue.about() ?? Date.now();
  await ctx.sql`UPDATE partner_desk.members SET venue_max_tenths_bp = ${most}, venue_max_read_ms = ${readMs} WHERE account = ${account} AND left_at IS NULL`;
  return { most, readMs };
}

/**
 * The maximum an order goes out on. It is read every few minutes, and at once when the last one we know would refuse this order. An
 * order never costs more than the fee in it, whatever the venue holds. So when requests are scarce, an older number that fits is
 * enough, and it is read as soon as there is room: see `readOldMaximums`.
 */
export async function maximumForOrder(
  ctx: Context,
  { account, builder, known, fits }: { account: string; builder: string; known: HeldMaximum; fits: (most: number) => boolean },
): Promise<number> {
  const age = ageOf(ctx, known);
  const good = known.most !== null && fits(known.most);
  const old = age >= ctx.env.APPROVAL_KEPT_MS && (known.readMs === null || ctx.venue.roomy(WEIGHT));
  if (good && !old) return sure(known.most);
  if (!good && known.most !== null && age < JUST_READ_MS) return known.most;
  // One that would refuse the order is never believed at once, not even when it is what we knew: it can be an old answer.
  return (await readMaximum(ctx, { account, builder, good: fits })).most;
}

/** For the page. It always says when it was read. */
export async function maximumToShow(
  ctx: Context,
  { account, builder, known, agreed }: { account: string; builder: string; known: HeldMaximum; agreed: number },
): Promise<HeldMaximum> {
  const kept = known.most === agreed ? ctx.env.APPROVAL_KEPT_MS : Math.min(UNSIGNED_KEPT_MS, ctx.env.APPROVAL_KEPT_MS);
  if (ageOf(ctx, known) < kept || (known.readMs !== null && !ctx.venue.roomy(WEIGHT))) return known;
  return readMaximum(ctx, { account, builder, good: known.most === null ? undefined : (most) => most === agreed }).catch(() => known);
}

/** Orders that went out on an old number, or were refused so that we no longer trust it: it is read now that there is room. */
export async function readOldMaximums(ctx: Context): Promise<void> {
  const rows = await ctx.sql<{ account: string; builder: string; agreed: number }[]>`
    SELECT m.account, d.builder, m.agreed_max_tenths_bp AS agreed
    FROM partner_desk.members m JOIN partner_desk.desk_splits d ON d.desk_id = m.desk_id AND d.version = m.accepted_version
    WHERE m.left_at IS NULL AND coalesce(m.venue_max_read_ms, 0) + ${ctx.env.APPROVAL_KEPT_MS} < ${ctx.venue.about() ?? 0}
      AND EXISTS (SELECT 1 FROM partner_desk.order_intents o WHERE o.member_id = m.id
                  AND o.submitted_ms > coalesce(m.venue_max_read_ms, 0) + ${ctx.env.APPROVAL_KEPT_MS})
    ORDER BY m.venue_max_read_ms NULLS FIRST LIMIT 5`;
  for (const { account, builder, agreed } of rows) {
    if (!ctx.venue.roomy(WEIGHT)) return;
    await readMaximum(ctx, { account, builder, good: (most) => most === agreed });
  }
}
