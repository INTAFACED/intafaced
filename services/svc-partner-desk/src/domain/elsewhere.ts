import { formatAmount, parseAmount } from '@intafaced/money-math';
import type { DeskTerms, OrdersPlacedElsewhere } from '@intafaced/partner-desk-contract';
import type { Context } from '../context.js';
import { Refusal } from '../errors.js';
import { endEarlyTimes } from './early.js';
import { ordersAlone } from './settle.js';
import { splitOf } from './split.js';

/** After so long an order that the exchange took, and that no question ever finds, is no longer waited for. */
const FORGOTTEN_AFTER_MS = 30 * 86_400_000;

/** What an order of this account carries, now or at a moment that has passed. It reads our own rows only: orders wait for this answer. */
export async function deskTermsOf(ctx: Context, account: string, at?: string): Promise<DeskTerms | null> {
  // On the day an early leader's part ends, the first order after it already carries the smaller one.
  await endEarlyTimes(ctx, ctx.venue.about() ?? Date.now());
  const moment = at ?? null;
  const [member] = await ctx.sql<{ desk_id: string; accepted_version: number; agreed_max_tenths_bp: number }[]>`
    SELECT desk_id, accepted_version, agreed_max_tenths_bp FROM partner_desk.members
    WHERE account = ${account} AND joined_at <= coalesce(${moment}::timestamptz, now())
      AND (left_at IS NULL OR left_at > ${moment}::timestamptz)
    ORDER BY joined_at DESC LIMIT 1`;
  if (!member) return null;
  const split = await splitOf(ctx.sql, member.desk_id, member.accepted_version);
  return {
    deskId: member.desk_id,
    version: split.version,
    builder: split.builder,
    agreedMaxTenthsBp: member.agreed_max_tenths_bp,
    recipients: [...split.recipients],
  };
}

/** The member's own keys have no space in them, so nobody can take this one first. */
const keyOf = (cloid: string): string => `placed elsewhere ${cloid}`;

/** Writes down orders that went out from INTAFACED's own desk, so that they are followed like ours. Telling the same one again changes nothing. */
export async function placedElsewhere(ctx: Context, told: OrdersPlacedElsewhere): Promise<{ recorded: number; known: number }> {
  const reads = ctx.env.PARTNER_DESK_PRACTICE === 'on' ? 'intafaced-practice' : 'hyperliquid-testnet';
  if (told.network !== reads)
    throw new Refusal('order.other_exchange', `These orders went to ${told.network}, and this service reads ${reads}.`);
  const account = told.account.toLowerCase();
  const preparedMs = Date.parse(told.preparedAt);
  const result = await ctx.sql.begin(async (tx) => {
    await ordersAlone(tx, account);
    // Who has left since had still said yes to these terms when they signed.
    const [member] = await tx<{ id: string }[]>`
      SELECT m.id FROM partner_desk.members m JOIN partner_desk.desk_splits s ON s.desk_id = m.desk_id AND s.version = ${told.termsVersion}
      WHERE m.account = ${told.member.toLowerCase()} AND m.desk_id = ${told.deskId}
      ORDER BY (m.joined_at <= ${told.preparedAt}::timestamptz) DESC, m.joined_at DESC LIMIT 1`;
    if (!member) throw new Refusal('order.terms_unknown', 'This account was never in this group, or the group never had these terms.');
    const split = await splitOf(tx, told.deskId, told.termsVersion);
    const action = JSON.stringify({
      type: 'order',
      builder: { b: split.builder, f: told.feeTenthsBp, s: split.recipients.map((r) => ({ b: r.address, s: r.share })) },
    });
    await tx`INSERT INTO partner_desk.accounts (account) VALUES (${account}) ON CONFLICT DO NOTHING`;
    let recorded = 0;
    for (const order of told.orders) {
      // No `prepared_no`: that number says that nothing was sent before it, and this order went out before anybody told us.
      const inserted = await tx`
        INSERT INTO partner_desk.order_intents
          (account, idempotency_key, request_hash, member_id, desk_id, split_version, cloid, coin, side, size, limit_price, tif, reduce_only,
           nonce, prepared_ms, expires_after, action_json, digest, placed_elsewhere, fee_tenths_bp, state, venue_order_id)
        VALUES (${account}, ${keyOf(order.cloid)}, ${order.cloid}, ${member.id}, ${told.deskId}, ${told.termsVersion}, ${order.cloid}, ${order.coin},
                ${order.side}, ${formatAmount(parseAmount(order.size))}, ${formatAmount(parseAmount(order.limitPrice))}, ${order.tif}, ${order.reduceOnly},
                ${told.nonce}, ${preparedMs}, ${Date.parse(told.expiresAt)}, ${action}, 'placed elsewhere', true, ${told.feeTenthsBp},
                ${order.outcome === 'accepted' ? 'open' : 'unconfirmed'}, ${order.venueOrderId})
        ON CONFLICT DO NOTHING RETURNING id`;
      recorded += inserted.length;
      // It was told as unknown before, and the exchange has it after all.
      if (inserted.length === 0 && order.outcome === 'accepted')
        await tx`
          UPDATE partner_desk.order_intents SET state = 'open', settled = false, venue_order_id = ${order.venueOrderId}, updated_at = now()
          WHERE cloid = ${order.cloid} AND account = ${account} AND placed_elsewhere AND venue_order_id IS NULL AND state IN ('unconfirmed', 'not_placed')`;
    }
    return { recorded, known: told.orders.length - recorded };
  });
  ctx.accountWaits.clear(account);
  return result;
}

/** An exit that waited for its entry can be dropped by the exchange without a trace. After 30 days nobody asks for it any more. */
export async function forgetUnseen(ctx: Context): Promise<void> {
  await ctx.sql`
    UPDATE partner_desk.order_intents SET state = 'not_placed', settled = true, updated_at = now()
    WHERE placed_elsewhere AND NOT settled AND state = 'open' AND venue_order_id IS NULL
      AND prepared_ms < ${(ctx.venue.about() ?? Date.now()) - FORGOTTEN_AFTER_MS}`;
}
