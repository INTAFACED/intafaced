import { createHash } from 'node:crypto';
import { abs, compare, formatAmount, mul, parseAmount, sub, sum, type Amount } from '@intafaced/money-math';
import type { OrderState, OrderView, PrepareOrder, PreparedOrderView } from '@intafaced/partner-desk-contract';
import { priceProblem, recoverTypedDataSigner, sizeProblem } from '@intafaced/venue-hyperliquid';
import { instant, nextNonce, type Context, type Tx } from '../context.js';
import { Refusal, nothingSent, oldAttempt } from '../errors.js';
import { Once } from '../once.js';
import { GroupRoom } from '../venue/allowance.js';
import { MIN_BUILDER_VALUE, builderHasEnough, builderModeIsStandard, metered, onBehalfOf, type Meter } from '../venue/client.js';
import { maximumForOrder } from './approval.js';
import { cloidOf, orderAction, orderTypedData, signedBody } from './order-bytes.js';
import type { Seen } from './chain.js';
import type { Contradiction } from './look.js';
import { adopt, place, settleAccount, type OrderRow } from './settle.js';
import { endEarlyTimes, isOverdue } from './early.js';
import { feePercent, splitOf, termsOf, type Split } from './split.js';
import { FEE_ROUNDING, ensureReadings } from './statement.js';
import { sure } from '@intafaced/feature-kit';

/** While nobody knows whether the venue has an order: the earliest moment at which that can be said. See `confirmAbsent`. */
function knownFrom(ctx: Context, order: OrderRow): number | null {
  if (order.signed_body === null || !['sent', 'unconfirmed'].includes(order.state)) return null;
  if (order.contradiction === 'open' || contradictionOf(ctx, order) !== null || silentSince(order) !== null) return null;
  const now = ctx.venue.about() ?? Date.now();
  const firstLook = Number(order.absent_since_ms ?? Math.max(Number(order.expires_after) + ctx.env.ORDER_GONE_MARGIN_MS, now));
  return firstLook + ctx.env.VENUE_LAG_MS;
}

/** It was sent, or may have been, and nobody can say yet how it ends. */
const inDoubt = (order: OrderRow): boolean =>
  ['signed', 'sent'].includes(order.state) || (order.state === 'unconfirmed' && order.signed_body !== null);

/** So long a full look takes at most, as a rule, when there is little room for it. */
const LOOK_TAKES_MS = 240_000;
/** So long after the last answer nothing is said any more about what Hyperliquid tells us now. */
const FRESH_MS = 120_000;
const CONTRADICTIONS: Record<Contradiction, string> = {
  open: 'Hyperliquid has this order: it stood among your open orders. What became of it is not known yet.',
  position: "Hyperliquid's lists do not show this order, but your position there does not fit without it.",
  unclear: "Hyperliquid's lists do not show this order, but your position and your other trades there do not rule it out either.",
  hole: 'More trades happened there than Hyperliquid hands out or than we can read, and this order can be among them.',
  wallet: 'The trading key that signed this order belongs to another account at Hyperliquid now. This order can be in that account.',
};
/**
 * Hyperliquid answers, and contradicts itself, for longer than an old answer can explain. Only then the member may decide for
 * themselves. By our own clock and our own looks: nobody has to work that out on their side.
 */
function contradictionOf(ctx: Context, order: OrderRow): string | null {
  if (order.state !== 'unconfirmed' || order.contradiction === null) return null;
  // It stands until a later look has ended, however long that one takes to get room. But not while Hyperliquid does not answer us at all.
  // Whose the wallet is does not come from an old answer about the order, so that is said at once.
  const lasted = Number(order.contradicted_at_ms) - Number(order.contradicted_since_ms) >= ctx.env.VENUE_LAG_MS;
  if (!(lasted || order.contradiction === 'wallet') || silentSince(order) !== null) return null;
  return `${CONTRADICTIONS[order.contradiction]} So it may have been filled, and we cannot say more. If you place another one now, you can end up with both.`;
}
/** Since when we could not ask about an order that is in doubt. Null: we can. */
const silentSince = (order: OrderRow): Date | null => {
  const last = order.checked_at ?? (order.submitted_ms === null ? null : new Date(Number(order.submitted_ms)));
  return inDoubt(order) && last !== null && Date.now() - last.getTime() > FRESH_MS ? last : null;
};

/** What the member must know about an order whose story is not a simple one. */
function noticeOf(ctx: Context, order: OrderRow): string | null {
  if (order.state === 'unconfirmed' && order.placed_elsewhere)
    return "This order went out from INTAFACED's own desk, and no clear answer came back. We are asking Hyperliquid about it. Please do not place it again.";
  if (order.state === 'unconfirmed' && order.signed_body === null)
    return 'This order was not signed in time, and nothing was sent from here. We only make sure that Hyperliquid does not have it either.';
  const silent = silentSince(order);
  if (silent !== null)
    return `We have not been able to ask Hyperliquid about this order since ${instant(silent).slice(11, 16)} UTC. It may have been filled, so please do not place it again. As soon as Hyperliquid answers, you see here how it stands.`;
  const contradiction = contradictionOf(ctx, order);
  if (contradiction !== null) return contradiction;
  if (order.state === 'unconfirmed' && order.contradiction === 'open')
    return `${order.taken_back_ms === null ? '' : 'We first said this order was not placed. That was wrong. '}${CONTRADICTIONS.open} Please do not place it again. As soon as Hyperliquid says more, you see it here.`;
  if (order.state === 'unconfirmed') {
    const known = sure(knownFrom(ctx, order));
    const now = ctx.venue.about() ?? Date.now();
    // Something speaks against it: then the first look does not count, or the second one does not settle it.
    const overdue =
      now > (order.absent_since_ms === null ? Number(order.expires_after) + ctx.env.ORDER_GONE_MARGIN_MS : known) + LOOK_TAKES_MS;
    const when = !overdue
      ? `We can tell you from about ${instant(known + 59_999).slice(11, 16)} UTC on.`
      : 'That takes longer than usual now. Orders in doubt are looked for one account after the other, and each further account takes about two minutes more. Or not all of what Hyperliquid tells us fits yet.';
    return `We do not know yet whether Hyperliquid has this order, so please do not place it again. The answer got lost, and what Hyperliquid tells us can be ${Math.ceil(ctx.env.VENUE_LAG_MS / 60_000)} minutes old. So we look twice, that far apart. ${when} If the order is found before, you see it here at once.`;
  }
  if (order.taken_back_ms !== null)
    return 'We first said this order was not placed. That was wrong: Hyperliquid has it, and it counts. If you placed it again in the meantime, you now have both.';
  if (order.size_unsure)
    return 'Hyperliquid names a larger size for this order than its trades add up to. We keep looking; the trades below are what is certain.';
  return null;
}

/** The venue said how much traded, and the list of trades is read a little later: with it come the price, the fee and who got it. */
function tradesFollow(ctx: Context, order: OrderRow, listed: Amount): string | null {
  if (order.settled || order.answered_size === null || compare(parseAmount(order.answered_size), listed) <= 0) return null;
  return `Hyperliquid says that ${plain(order.answered_size)} of it traded. The price, the fee and who got it show here within about ${Math.ceil(ctx.env.DEEP_READ_MS / 60_000) + 2} minutes, or later when much is going on.`;
}

/** Requests that keep failing use up what all desks share. Whoever makes them waits, and nothing is asked in the meantime. */
export function mustNotKeepFailing(ctx: Context, account: string): void {
  const seconds = ctx.venue.failures.waitOf(account);
  if (seconds > 0)
    throw new Refusal(
      'account.too_many_requests',
      `Your last requests were all refused. You can try again in ${seconds} seconds, and once a minute until something works.`,
    );
}

const plain = (value: string): string => formatAmount(parseAmount(value));

export async function orderView(ctx: Context, order: OrderRow): Promise<OrderView> {
  const tx = ctx.sql;
  const known = knownFrom(ctx, order);
  const fills = await tx<{ tid: string; filled_ms: string; price: string; size: string; fee: string; builder_fee: string }[]>`
    SELECT tid, filled_ms, price, size, fee, builder_fee FROM partner_desk.fills WHERE order_id = ${order.id} ORDER BY filled_ms, tid`;
  const paid = await tx<{ recipient: string; role: 'recipient' | 'intafaced'; amount: string }[]>`
    SELECT s.recipient, s.role, sum(s.amount)::text AS amount
    FROM partner_desk.fee_shares s JOIN partner_desk.fills f USING (account, filled_ms, coin, tid)
    WHERE f.order_id = ${order.id} GROUP BY s.recipient, s.role ORDER BY s.role DESC, s.recipient`;
  const action: { builder: { f: number } } = JSON.parse(order.action_json);
  const { f: feeTenthsBp } = action.builder;
  const agreed = (f: { price: string; size: string; builder_fee: string }): boolean =>
    compare(
      abs(sub((mul(parseAmount(f.price), parseAmount(f.size)) * BigInt(feeTenthsBp)) / 100_000n, parseAmount(f.builder_fee))),
      parseAmount(FEE_ROUNDING),
    ) <= 0;
  const venueFeeOf = (f: { fee: string; builder_fee: string }): Amount => sub(parseAmount(f.fee), parseAmount(f.builder_fee));
  return {
    id: order.id,
    deskId: order.desk_id,
    splitVersion: order.split_version,
    state: order.state,
    coin: order.coin,
    side: order.side,
    size: plain(order.size),
    limitPrice: plain(order.limit_price),
    tif: order.tif,
    reduceOnly: order.reduce_only,
    cloid: order.cloid,
    venueOrderId: order.venue_order_id,
    venueSays: order.venue_says,
    notice: noticeOf(ctx, order) ?? tradesFollow(ctx, order, sum(fills.map((f) => parseAmount(f.size)))),
    inDoubt: inDoubt(order),
    knownFrom: known === null ? null : instant(known),
    contradiction: contradictionOf(ctx, order),
    feeAsAgreed: fills.length === 0 ? null : fills.every(agreed),
    mayRetryWithNewKey: order.state === 'rejected' || order.state === 'not_placed',
    expiresAt: instant(BigInt(order.expires_after)),
    filledSize: formatAmount(sum(fills.map((f) => parseAmount(f.size)))),
    venueFee: formatAmount(sum(fills.map(venueFeeOf))),
    appFee: formatAmount(sum(fills.map((f) => parseAmount(f.builder_fee)))),
    fills: fills.map((f) => ({
      tradeId: f.tid,
      at: instant(BigInt(f.filled_ms)),
      price: plain(f.price),
      size: plain(f.size),
      venueFee: formatAmount(venueFeeOf(f)),
      appFee: plain(f.builder_fee),
    })),
    paid: paid.map((p) => ({ address: p.recipient, role: p.role, amount: plain(p.amount) })),
  };
}

async function preparedView(ctx: Context, order: OrderRow): Promise<PreparedOrderView> {
  const { typed, digest } = orderTypedData(order.action_json, BigInt(order.nonce), BigInt(order.expires_after));
  if (digest !== order.digest) throw new Error(`order ${order.id}: the stored order no longer hashes to its digest`);
  return {
    order: await orderView(ctx, order),
    actionJson: order.action_json,
    nonce: order.nonce,
    expiresAfter: order.expires_after,
    typedData: {
      domain: typed.domain,
      types: { Agent: typed.types.Agent.map((f) => ({ ...f })) },
      primaryType: typed.primaryType,
      message: { ...typed.message },
    },
    digest,
    attempt: order.told_unsent,
  };
}

async function sameKey(
  tx: Tx,
  { account, key, requestHash }: { account: string; key: string; requestHash: string },
): Promise<OrderRow | null> {
  const [row] = await tx<OrderRow[]>`SELECT * FROM partner_desk.order_intents WHERE account = ${account} AND idempotency_key = ${key}`;
  if (row && row.request_hash !== requestHash)
    throw new Refusal('idempotency.key_reused', 'This was already used for a different order. Look at your trades before you go on.');
  return row ?? null;
}

/** While the fee account keeps orders from going out, it is asked about this often. */
const FEE_ACCOUNT_AGAIN_MS = 5_000;
/** Said with every refusal that rests on such a number. It holds for the approval too: see `maximumForOrder`. */
const JUST_READ = 'This was read a few seconds ago at most. If you have just changed it, try again in 5 seconds.';

/** What the venue would refuse anyway, or quietly accept without paying the leader, is refused here first. */
async function checkMoneyPath(
  ctx: Context,
  { account, split, agreedMax }: { account: string; split: Split; agreedMax: number },
): Promise<void> {
  if (split.recipients.some((r) => r.address === account) || split.builder === account)
    throw new Refusal('member.earns_from_desk', 'This wallet is paid by the group, so it can’t trade in it. Use another wallet to trade.');
  const [member] = await ctx.sql<{ most: number | null; read: string | null }[]>`
    SELECT venue_max_tenths_bp AS most, venue_max_read_ms AS read FROM partner_desk.members WHERE account = ${account} AND left_at IS NULL`;
  const known = { most: member?.most ?? null, readMs: member?.read == null ? null : Number(member.read) };
  const fits = (most: number) => split.feeTenthsBp <= most && most <= agreedMax;
  const feeAccount = async () => {
    const standing = await ctx.venue.builderStanding(split.builder, ctx.env.FEE_ACCOUNT_KEPT_MS);
    // Nobody is refused because of an old number.
    const good = builderHasEnough(standing.accountValue) && builderModeIsStandard(standing.mode);
    return good ? standing : ctx.venue.builderStanding(split.builder, Math.min(FEE_ACCOUNT_AGAIN_MS, ctx.env.FEE_ACCOUNT_KEPT_MS));
  };
  const [approved, standing] = await Promise.all([maximumForOrder(ctx, { account, builder: split.builder, known, fits }), feeAccount()]);
  if (split.feeTenthsBp > agreedMax || split.feeTenthsBp > approved)
    throw new Refusal(
      'approval.too_low',
      `The fee of this group is ${feePercent(split.feeTenthsBp)}. Your approval at Hyperliquid is ${feePercent(approved)}, and you agreed to at most ${feePercent(agreedMax)} here. Sign a new approval first. ${JUST_READ}`,
    );
  if (approved > agreedMax)
    throw new Refusal(
      'approval.too_high',
      `Hyperliquid holds a maximum of ${feePercent(approved)} for you, and you agreed to at most ${feePercent(agreedMax)} here. Sign the lower approval first. ${JUST_READ}`,
    );
  if (!builderHasEnough(standing.accountValue))
    throw new Refusal(
      'builder.below_minimum',
      `INTAFACED's fee account holds ${formatAmount(standing.accountValue)} USDC; Hyperliquid wants at least ${formatAmount(MIN_BUILDER_VALUE)}. No order is sent until it does. ${JUST_READ}`,
    );
  if (!builderModeIsStandard(standing.mode))
    throw new Refusal(
      'builder.wrong_account_mode',
      `INTAFACED’s fee account isn’t set up the way Hyperliquid wants it, so no order is sent until it is. ${JUST_READ}`,
    );
}

async function activeMember(tx: Tx, account: string) {
  const [member] = await tx<{ id: string; desk_id: string; agreed_max_tenths_bp: number; accepted_version: number }[]>`
    SELECT id, desk_id, agreed_max_tenths_bp, accepted_version FROM partner_desk.members WHERE account = ${account} AND left_at IS NULL`;
  if (!member) throw new Refusal('member.not_in_a_desk', 'Join a group first.');
  return member;
}

async function mustHaveRoomForOne(ctx: Context, tx: Tx, account: string): Promise<void> {
  const [open] = await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM partner_desk.order_intents WHERE account = ${account} AND NOT settled AND NOT placed_elsewhere AND signed_body IS NULL AND venue_order_id IS NULL`;
  if (sure(open).n >= ctx.env.MAX_PREPARED_ORDERS)
    throw new Refusal(
      'order.too_many_prepared',
      `You have ${sure(open).n} orders prepared and not sent. Send one, or wait about two minutes until the oldest are gone.`,
    );
}

/** Runs what may ask the venue, on behalf of whoever is to pay for it. To find that out can be refused as well. */
export type AsCaller = <T>(run: () => Promise<T>) => Promise<T>;
const directly: AsCaller = (run) => run();
const preparing = new Once<PreparedOrderView>();

/** An order that exists is answered from here, before anything is asked and before any limit. */
export async function prepareOrder(
  ctx: Context,
  {
    account,
    key,
    input,
    asCaller = directly,
  }: { account: string; key: string | undefined; input: PrepareOrder; asCaller?: AsCaller | undefined },
): Promise<PreparedOrderView> {
  if (key === undefined || !/^[\x21-\x7e]{1,128}$/.test(key))
    throw new Refusal(
      'idempotency.key_missing',
      'Send an Idempotency-Key header: 1 to 128 visible characters, a new one for each new order.',
    );
  const size = parseAmount(input.size);
  const limitPrice = parseAmount(input.limitPrice);
  const asked = {
    coin: input.coin,
    side: input.side,
    size: formatAmount(size),
    limitPrice: formatAmount(limitPrice),
    tif: input.tif,
    reduceOnly: input.reduceOnly,
  };
  const requestHash = createHash('sha256').update(JSON.stringify(asked)).digest('hex');
  const before = await sameKey(ctx.sql, { account, key, requestHash });
  if (before) return preparedView(ctx, before);
  return preparing.run(`${account} ${key}`, requestHash, () =>
    asCaller(() => prepareNew(ctx, { account, key, requestHash, input: asked, wanted: { size, limitPrice } })).catch(
      async (error: unknown) => {
        if (!(error instanceof Refusal)) throw error;
        const [row] = await ctx.sql<OrderRow[]>`
        SELECT * FROM partner_desk.order_intents WHERE account = ${account} AND idempotency_key = ${key}`;
        if (!row) throw nothingSent(error);
        if (row.request_hash === requestHash) return preparedView(ctx, row);
        throw error;
      },
    ),
  );
}

async function prepareNew(
  ctx: Context,
  {
    account,
    key,
    requestHash,
    input,
    wanted: { size, limitPrice },
  }: { account: string; key: string; requestHash: string; input: PrepareOrder; wanted: { size: Amount; limitPrice: Amount } },
): Promise<PreparedOrderView> {
  await activeMember(ctx.sql, account);
  mustNotKeepFailing(ctx, account);
  await mustHaveRoomForOne(ctx, ctx.sql, account);

  const market = await ctx.venue.perpMarket(input.coin);
  if (!market) throw new Refusal('order.market_unknown', `${input.coin} can’t be traded here. Choose another market.`);
  const badSize = sizeProblem(size, market.szDecimals);
  if (badSize !== null) throw new Refusal('order.size_invalid', badSize);
  const badPrice = priceProblem(limitPrice, market.szDecimals, 'perpetual');
  if (badPrice !== null) throw new Refusal('order.price_invalid', badPrice);

  for (;;) {
    // On the day an early leader's part ends, the first order after it already carries the smaller one, and nobody waits for that.
    await endEarlyTimes(ctx, (await ctx.venue.clock()).now);
    const member = await activeMember(ctx.sql, account);
    const split = await splitOf(ctx.sql, member.desk_id);
    if (split.version !== member.accepted_version) {
      const old = await splitOf(ctx.sql, member.desk_id, member.accepted_version);
      throw new Refusal('split.not_accepted', 'Your leader changed who gets paid. Read the new terms and accept them first.', {
        deskId: member.desk_id,
        accepted: { version: old.version, terms: termsOf(old, member.agreed_max_tenths_bp) },
        current: { version: split.version, terms: termsOf(split, Math.max(split.feeTenthsBp, member.agreed_max_tenths_bp)) },
      });
    }
    await checkMoneyPath(ctx, { account, split, agreedMax: member.agreed_max_tenths_bp });
    await ensureReadings(
      ctx,
      split.recipients.map((r) => r.address),
    );
    const now = await ctx.venue.time();
    const row = await ctx.sql.begin(async (tx): Promise<OrderRow | null> => {
      // The nonce row is the account's lock: of 20 equal requests, one writes and 19 read what it wrote.
      const nonce = await nextNonce(tx, account, now);
      const existing = await sameKey(tx, { account, key, requestHash });
      if (existing) return existing;
      await mustHaveRoomForOne(ctx, tx, account);
      await tx`SELECT 1 FROM partner_desk.desks WHERE id = ${member.desk_id} FOR SHARE`;
      const [stillIn] = await tx`SELECT 1 FROM partner_desk.members WHERE id = ${member.id} AND left_at IS NULL FOR SHARE`;
      if (!stillIn) throw new Refusal('member.not_in_a_desk', 'You left this group.');
      // The leader changed the split while we checked the old one: check the new one.
      if ((await splitOf(tx, member.desk_id)).version !== split.version || (await isOverdue(tx, member.desk_id, now))) return null;
      const cloid = cloidOf(account, key);
      const expiresAfter = BigInt(now + ctx.env.ORDER_TTL_MS);
      const actionJson = JSON.stringify(
        orderAction(
          { asset: market.asset, side: input.side, size, limitPrice, tif: input.tif, reduceOnly: input.reduceOnly, cloid },
          split,
        ),
      );
      const { digest } = orderTypedData(actionJson, nonce, expiresAfter);
      const [inserted] = await tx<OrderRow[]>`
        INSERT INTO partner_desk.order_intents
          (account, idempotency_key, request_hash, member_id, desk_id, split_version, cloid, coin, side, size, limit_price, tif, reduce_only,
           nonce, prepared_ms, prepared_no, expires_after, action_json, digest)
        VALUES (${account}, ${key}, ${requestHash}, ${member.id}, ${member.desk_id}, ${split.version}, ${cloid}, ${input.coin}, ${input.side},
                ${input.size}, ${input.limitPrice}, ${input.tif}, ${input.reduceOnly}, ${nonce.toString()}, ${now}, nextval('partner_desk.look_no'), ${expiresAfter.toString()}, ${actionJson}, ${digest})
        RETURNING *`;
      return sure(inserted);
    });
    if (row) return preparedView(ctx, row);
  }
}

/** Theirs too: what they traded on INTAFACED's own desk with a sub-account. Nobody but they said yes to its terms. */
const isTheirs = (ctx: Context, account: string) => ctx.sql`
  (account = ${account} OR (placed_elsewhere AND member_id IN (SELECT id FROM partner_desk.members WHERE account = ${account})))`;

export async function ownOrder(ctx: Context, account: string, id: string): Promise<OrderRow> {
  const [row] = await ctx.sql<OrderRow[]>`SELECT * FROM partner_desk.order_intents WHERE id = ${id} AND ${isTheirs(ctx, account)}`;
  if (!row) throw new Refusal('order.not_found', 'You have no such order.');
  return row;
}

const isMoving = (state: OrderState): boolean => state === 'signed' || state === 'sent';

/** Someone else (another request, or this one before a crash) is placing it. Wait a little for the answer, then say how it stands. */
async function waitForAnswer(ctx: Context, account: string, id: string): Promise<OrderView> {
  const deadline = performance.now() + 5_000;
  for (;;) {
    const row = await ownOrder(ctx, account, id);
    if (!isMoving(row.state) || performance.now() > deadline) return orderView(ctx, row);
    await new Promise((r) => setTimeout(r, 100));
  }
}

/**
 * Whose room an order is paid from. The room for orders is for those who can trade: whoever had an order filled here, or has
 * money. Everybody else asks from the small room for empty wallets, so orders that can only be refused stop nobody.
 */
export async function payerOf(ctx: Context, account: string): Promise<{ lane: 'order' | 'stranger'; account: string; empty: boolean }> {
  const [traded] = await ctx.sql`SELECT 1 FROM partner_desk.fills WHERE account = ${account} LIMIT 1`;
  const able = traded || (await onBehalfOf({ lane: 'stranger', account }, () => ctx.venue.hasPerpsMoney(account, 30_000)));
  return able ? { lane: 'order', account, empty: false } : { lane: 'stranger', account, empty: true };
}

/** What one step of an order, to prepare it or to send it, costs as a rule and at most: see README.md, "How many desks one server can serve". */
const STEP_WEIGHT = 12;
const STEP_MOST = 64;

/**
 * Every group its part of the room for new orders. It is asked once, before a step begins: a step that has begun is never stopped because of it,
 * and an order that only closes never asks.
 */
export function fairBetweenGroups(ctx: Context): (account: string) => AsCaller {
  const room = new GroupRoom(ctx.venue.mostForOrders, STEP_MOST);
  return (account) => async (run) => {
    const [member] = await ctx.sql<{ group: string; others: boolean }[]>`
      SELECT desk_id AS group, EXISTS (SELECT 1 FROM partner_desk.desks d WHERE d.id <> m.desk_id AND d.status = 'active') AS others
      FROM partner_desk.members m WHERE account = ${account} AND left_at IS NULL`;
    if (!member) return run();
    const taken = room.take(member.group, STEP_WEIGHT, member.others);
    if (!taken.ok)
      throw new Refusal(
        'venue.unavailable',
        `Your group has used its part of this minute, and other groups trade too. Try again in ${Math.ceil(taken.retryInMs / 1_000)} seconds.`,
      );
    const meter: Meter = { points: 0 };
    return metered(meter, run).finally(() => taken.cost(meter.points));
  };
}

/** After a refused order, an account without money has to show some before anything else is asked for it. That question is a cheap one. */
async function mustShowMoney(ctx: Context, account: string): Promise<void> {
  if (!ctx.venue.failures.any(account) || (await ctx.venue.hasPerpsMoney(account))) return;
  ctx.venue.failures.failed(account);
  throw new Refusal(
    'account.too_many_requests',
    'Hyperliquid refused your last order, and your account there holds no money for trading. Put some in, or wait a few minutes.',
  );
}

/** An API wallet is asked about once. A question about an unknown one is paid from the small room for strangers, not from the room for orders. */
async function mustBeSigner(ctx: Context, account: string, signer: string): Promise<void> {
  if (signer === account) return;
  const [known] = await ctx.sql`SELECT 1 FROM partner_desk.account_signers WHERE account = ${account} AND signer = ${signer}`;
  if (known) return;
  if (await onBehalfOf({ ...(await payerOf(ctx, account)), lane: 'stranger' }, () => ctx.venue.maySignFor(signer, account))) {
    await ctx.sql`INSERT INTO partner_desk.account_signers (account, signer) VALUES (${account}, ${signer}) ON CONFLICT DO NOTHING`;
    return;
  }
  ctx.venue.failures.failed(account);
  throw new Refusal('order.signer_not_yours', `The signature is from ${signer}, which is not your wallet or a trading key of yours.`);
}

/** The list of trades and the positions: see `weightOf`. */
const READ_BACK_WEIGHT = 24;

/** Whoever cannot place an order here is told that there is another way. */
const OWN_PAGE = "You can also trade on Hyperliquid's own page.";
/** An order that closes does not wait longer than this to hear what the account holds. */
const CLOSING_WAITS_MS = 3_000;
/** Older than this, a position is not the one from just before an order. */
const POSITION_FRESH_MS = 10_000;
/**
 * What the account holds just before the order. If the answer to the order gets lost, that is the last protection against calling it "not
 * placed" when it filled: every change since then needs its trade. So without it nothing is sent, but for what only closes: see
 * `submitOnce`. One of the venue's servers can be behind,
 * and the answer says so: then another one is asked, and so it is when no answer comes.
 */
async function positionNow(ctx: Context, { account, coin, now }: { account: string; coin: string; now: number }): Promise<Seen> {
  let failed: unknown = null;
  for (let tries = 0; tries < 3; tries += 1) {
    if (failed !== null) await new Promise((r) => setTimeout(r, 300));
    const held = await ctx.venue.positions(account).catch((error: unknown) => {
      failed = error;
      return null;
    });
    if (held !== null && held.at >= now - POSITION_FRESH_MS) return { at: held.at, position: held.of(coin) };
  }
  if (failed instanceof Refusal) throw new Refusal(failed.code, `${failed.message} ${OWN_PAGE}`);
  throw new Refusal(
    'venue.unavailable',
    `Hyperliquid only told us what your account held some time ago, and not what it holds now. Try again in a few seconds. ${OWN_PAGE}`,
  );
}

const submitting = new Once<OrderView>();

/**
 * Only an order that is still waiting for its signature can be refused, and that proves that nothing of it was sent. But another attempt for the
 * same order can be under way: in another copy of the service, or in a request that has waited somewhere since. So every request says which
 * attempt it is. Whoever is told that nothing was sent gets the next number with it, in the same step. An attempt stores its signature only
 * while its number is the current one, and without that nothing leaves.
 */
export async function submitOrder(
  ctx: Context,
  {
    account,
    id,
    signed: { signature, attempt },
    asCaller = directly,
  }: { account: string; id: string; signed: { signature: string; attempt: number }; asCaller?: AsCaller | undefined },
): Promise<OrderView> {
  if ((await ownOrder(ctx, account, id)).state !== 'prepared') return waitForAnswer(ctx, account, id);
  return submitting.run(id, `${signature} ${attempt}`, () =>
    asCaller(() => submitOnce(ctx, { account, id, signature, attempt })).catch(async (error: unknown) => {
      if (!(error instanceof Refusal)) throw error;
      const [told] = await ctx.sql<{ told_unsent: number }[]>`
        UPDATE partner_desk.order_intents SET told_unsent = told_unsent + 1
        WHERE id = ${id} AND account = ${account} AND state = 'prepared' AND signed_body IS NULL AND venue_order_id IS NULL
          AND told_unsent = ${attempt} RETURNING told_unsent`;
      if (told) throw nothingSent(error, told.told_unsent);
      const now = await ownOrder(ctx, account, id);
      if (now.state === 'prepared') throw oldAttempt('order.attempt_old', now.told_unsent);
      return waitForAnswer(ctx, account, id);
    }),
  );
}

async function submitOnce(
  ctx: Context,
  { account, id, signature, attempt }: { account: string; id: string; signature: string; attempt: number },
): Promise<OrderView> {
  const order = await ownOrder(ctx, account, id);
  if (order.state !== 'prepared') return waitForAnswer(ctx, account, id);
  if (order.told_unsent !== attempt) throw oldAttempt('order.attempt_old', order.told_unsent);
  const nonce = BigInt(order.nonce);
  const expiresAfter = BigInt(order.expires_after);

  // First everything we can tell ourselves. It costs nobody anything.
  if (BigInt(ctx.venue.about() ?? 0) >= expiresAfter + 5_000n)
    throw new Refusal('order.expired', 'This order was not signed in time. Prepare a new one with a new key.');
  const { typed } = orderTypedData(order.action_json, nonce, expiresAfter);
  const signer = await recoverTypedDataSigner(typed, signature);
  if (signer === null) throw new Refusal('order.signature_wrong', 'This is not a valid signature of the prepared order.');
  const member = await activeMember(ctx.sql, account);
  if (member.id !== order.member_id)
    throw new Refusal('member.not_in_a_desk', 'This order was prepared before you left its group. Prepare a new one.');
  mustNotKeepFailing(ctx, account);
  await mustBeSigner(ctx, account, signer);
  await mustShowMoney(ctx, account);
  const now = await ctx.venue.time();
  if (BigInt(now) >= expiresAfter)
    throw new Refusal('order.expired', 'This order was not signed in time. Prepare a new one with a new key.');
  await checkMoneyPath(ctx, {
    account,
    split: await splitOf(ctx.sql, order.desk_id, order.split_version),
    agreedMax: member.agreed_max_tenths_bp,
  });

  // The same key always makes the same id. If the venue already has an order with it, sending would risk a second one.
  const there = await ctx.venue.order(account, order.cloid);
  if (there) {
    await adopt(ctx, { order, venue: there, asked: now });
    await settleAccount(ctx, account).catch((error: unknown) => ctx.warn('reading an order that was there already failed', error));
    return waitForAnswer(ctx, account, id);
  }
  // From here on, all trades have to lead from this position to whatever the venue holds later.
  const holds = positionNow(ctx, { account, coin: order.coin, now });
  // Closing is always possible. Without that position nobody can say later that such an order was not placed: see `explained`.
  const held = order.reduce_only
    ? await Promise.race([holds.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), CLOSING_WAITS_MS))])
    : await holds;
  // The room for the send is taken before anything is stored. Afterwards the member would have to wait until it is certain that an order
  // is gone that never left.
  if (!(await ctx.venue.mayLeave())) throw new Refusal('venue.unavailable', 'Too much is going on at once. Try again in a few seconds.');
  const stored = await ctx.sql.begin(async (tx) => {
    // Leaving locks the same row, so an order is either stored before the member left, or not at all.
    const [stillIn] = await tx`SELECT 1 FROM partner_desk.members WHERE id = ${member.id} AND left_at IS NULL FOR SHARE`;
    if (!stillIn) throw new Refusal('member.not_in_a_desk', 'You left this group.');
    return tx`
      UPDATE partner_desk.order_intents SET state = 'signed', signer = ${signer}, signed_body = ${signedBody(order.action_json, { nonce, expiresAfter, signature })},
        position_before = ${held === null ? null : formatAmount(held.position)}, position_before_ms = ${held?.at ?? null}, submitted_ms = ${now}, updated_at = now()
      WHERE id = ${id} AND state = 'prepared' AND told_unsent = ${attempt} RETURNING id`;
  });
  if (stored.length === 0) {
    const now = await ownOrder(ctx, account, id);
    if (now.state !== 'prepared') return waitForAnswer(ctx, account, id);
    throw oldAttempt('order.attempt_old', now.told_unsent);
  }
  ctx.accountWaits.clear(account);
  await ctx.stopPoint('signed_stored');
  await place(ctx, id, true);
  // Reading the result back is this service's own work. When requests are scarce, the venue's own answer is enough for now, and the
  // trades follow within minutes. Without a clear answer it is asked at once, whatever it costs: then the member's share pays for it if
  // our room is used up.
  const { state } = await ownOrder(ctx, account, id);
  if (state === 'sent' || (state !== 'rejected' && ctx.venue.roomy(READ_BACK_WEIGHT)))
    await onBehalfOf({ lane: 'background', account: null }, () => settleAccount(ctx, account))
      .catch(() => (state === 'sent' ? settleAccount(ctx, account) : false))
      .catch((error: unknown) => ctx.warn('reading back a new order failed; the next pass tries again', error));
  return orderView(ctx, await ownOrder(ctx, account, id));
}

export async function recentOrders(ctx: Context, account: string): Promise<OrderView[]> {
  const rows = await ctx.sql<
    OrderRow[]
  >`SELECT * FROM partner_desk.order_intents WHERE ${isTheirs(ctx, account)} ORDER BY nonce DESC LIMIT 20`;
  return Promise.all(rows.map((row) => orderView(ctx, row)));
}
