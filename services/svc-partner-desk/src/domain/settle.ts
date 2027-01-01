import { compare, formatAmount, mul, parseAmount } from '@intafaced/money-math';
import type { OrderState } from '@intafaced/partner-desk-contract';
import type { Context, Tx } from '../context.js';
import { metered, onBehalfOf, placedLine, type Meter, type VenueFill, type VenueOrder } from '../venue/client.js';
import { fits, sidesOf, type Listed, type Seen, type Side } from './chain.js';
import { CLOCK_MARGIN_MS } from './judge.js';
import {
  afterLook,
  listsAreBehind,
  saysOf,
  searched,
  tradesAreGone,
  type Contradiction,
  type Doubt,
  type FillsRead,
  type Finding,
  type FirstHalf,
  type Known,
} from './look.js';
import { Looks, Prices, searchesFor } from './looks.js';
import { sharesOf, splitOf } from './split.js';
import { sure } from '@intafaced/feature-kit';

/** The venue has seen these exact bytes, or this id, before. That says nothing about how the first copy ended. */
export const SEEN_BEFORE = /duplicate|already/i;
const FILLS_OVERLAP_MS = 600_000;
/** A fill may carry a time this much before its order's. */
const LEAD_MS = CLOCK_MARGIN_MS;
/** Fills are read from this long before an order on, in case a time stamp is further off than that. */
const READ_BACK_MS = 600_000;
/** After this long without an explanation, a reduce-only order's size is called unsure. It is never called complete. */
const UNEXPLAINED_AFTER_MS = 3_600_000;
const WATCH_DAYS = 30;
const LOOK_AGAIN_MAX_MS = 6 * 3_600_000;
const ORDERS_PER_PASS = 20;
/** External: the venue rounds an app fee down to 6 decimals. Anything further off is not the fee that was agreed. */
const FEE_SHORT = parseAmount('0.000001');
/** The list of trades and the positions: see `weightOf`. */
const LISTS_WEIGHT = 24;
/** What a list of trades costs at most that counts as short: up to 400 rows. */
const SHORT_LIST = 40;

export interface OrderRow {
  id: string;
  account: string;
  idempotency_key: string;
  request_hash: string;
  member_id: string;
  desk_id: string;
  split_version: number;
  cloid: string;
  coin: string;
  side: 'buy' | 'sell';
  size: string;
  limit_price: string;
  tif: 'Gtc' | 'Ioc' | 'Alo';
  reduce_only: boolean;
  nonce: string;
  prepared_ms: string;
  expires_after: string;
  action_json: string;
  digest: string;
  signer: string | null;
  signed_body: string | null;
  state: OrderState;
  attempts: number;
  venue_order_id: string | null;
  venue_says: string | null;
  filled_size: string;
  finished_ms: string | null;
  absent_since_ms: string | null;
  taken_back_ms: string | null;
  absent_ms: string | null;
  size_unsure: boolean;
  settled: boolean;
  checked_ms: string | null;
  submitted_ms: string | null;
  position_before: string | null;
  /** The moment that this is about, in the venue's own words. */
  position_before_ms: string | null;
  prepared_no: string | null;
  answered_size: string | null;
  answered_ms: string | null;
  answered_no: string | null;
  venue_filled: string;
  joined_ms: string | null;
  checked_at: Date | null;
  contradiction: Contradiction | null;
  /** Since when, and when last, on the venue's clock. */
  contradicted_since_ms: string | null;
  contradicted_at_ms: string | null;
  /** What the account held in this market while it was not known whether the venue has this order: from when to when, and how much. */
  positions_seen: [number, number, string][];
  /** How often somebody was told that nothing of it was sent: see `submitOrder`. */
  told_unsent: number;
  /** It went out from INTAFACED's own desk. Nothing of it is ever sent from here. */
  placed_elsewhere: boolean;
  /** The fee that was signed, where it is not the one of the split. */
  fee_tenths_bp: number | null;
}

/** Sends under way in this process. Anyone else who wants to send the same order waits for that one. */
const placing = new Map<string, Promise<void>>();

/** With `hasRoom` the room for the send has been taken already. Without it, and when there is none, nothing leaves and the next pass tries. */
export function place(ctx: Context, orderId: string, hasRoom = false): Promise<void> {
  const underWay = placing.get(orderId);
  if (underWay) return underWay;
  const send = placeOnce(ctx, orderId, hasRoom).finally(() => placing.delete(orderId));
  placing.set(orderId, send);
  return send;
}

/**
 * Sends the stored bytes, for the first time or again. The state changes to `sent` before anything leaves, and a refusal is
 * only final if these bytes went out exactly once: an earlier copy with an unknown end may still be accepted.
 */
async function placeOnce(ctx: Context, orderId: string, hasRoom: boolean): Promise<void> {
  if (!hasRoom && !(await ctx.venue.mayLeave())) return;
  const [order] = await ctx.sql<{ signed_body: string; attempts: number; account: string; signer: string }[]>`
    UPDATE partner_desk.order_intents SET state = 'sent', attempts = attempts + 1, updated_at = now()
    WHERE id = ${orderId} AND state IN ('signed', 'sent') RETURNING signed_body, attempts, account, signer`;
  if (!order) return;
  await ctx.stopPoint('sent_marked');
  const line = placedLine(await ctx.venue.send(order.signed_body));
  await ctx.stopPoint('sent_not_stored');
  if (line.kind === 'placed') {
    ctx.venue.failures.cleared(order.account);
    const traded = line.filled === null ? null : formatAmount(line.filled);
    // All of it traded at once: then this is the end of it, and only its trades have to be read. The answer names the order, so it counts in
    // whatever state the order is by now: it can have taken long to be written down, and another copy can have given the order up since.
    await ctx.sql`UPDATE partner_desk.order_intents
                  SET state = CASE WHEN ${traded}::numeric = size THEN 'filled' ELSE 'open' END, venue_order_id = ${line.oid},
                      answered_size = ${traded}, filled_size = greatest(filled_size, ${traded}::numeric),
                      answered_no = nextval('partner_desk.look_no'), answered_ms = ${ctx.venue.about()},
                      finished_ms = CASE WHEN ${traded}::numeric = size THEN ${ctx.venue.about()}::bigint ELSE finished_ms END,
                      taken_back_ms = CASE WHEN state = 'not_placed' THEN ${ctx.venue.about()}::bigint ELSE taken_back_ms END,
                      settled = false, absent_since_ms = NULL, look_again_at = NULL, venue_says = NULL, updated_at = now()
                  WHERE id = ${orderId} AND venue_order_id IS NULL AND state IN ('signed', 'sent', 'unconfirmed', 'not_placed')`;
    return;
  }
  const says = line.kind === 'error' ? line.text : `No clear answer yet: ${line.why}`;
  if (line.kind === 'error' && !SEEN_BEFORE.test(line.text)) {
    const final = await ctx.sql`
      UPDATE partner_desk.order_intents SET state = 'rejected', settled = true, venue_says = ${says}, updated_at = now()
      WHERE id = ${orderId} AND state = 'sent' AND attempts = 1 RETURNING id`;
    ctx.venue.failures.failed(order.account);
    // What we believed about the approval or the fee account may be the reason. Both are read again before the next order.
    await ctx.sql`UPDATE partner_desk.members SET venue_max_read_ms = NULL WHERE account = ${order.account} AND left_at IS NULL`;
    if (/builder/i.test(line.text)) {
      const sent: { action: { builder: { b: string } } } = JSON.parse(order.signed_body);
      ctx.venue.forgetBuilder(sent.action.builder.b);
    }
    // The venue no longer knows this API wallet, so neither do we.
    if (/does not exist/i.test(line.text))
      await ctx.sql`DELETE FROM partner_desk.account_signers WHERE account = ${order.account} AND signer = ${order.signer}`;
    if (final.length > 0) return;
  }
  await ctx.sql`UPDATE partner_desk.order_intents SET venue_says = ${says}, updated_at = now() WHERE id = ${orderId} AND state = 'sent'`;
}

function stateOf(venue: VenueOrder): OrderState {
  if (venue.status === 'open' || venue.status === 'triggered') return 'open';
  if (venue.status === 'filled') return 'filled';
  if (/rejected$/i.test(venue.status) && venue.filled === 0n) return 'rejected';
  return 'canceled';
}

const asAgreed = (order: OrderRow, venue: VenueOrder): boolean =>
  order.coin === venue.coin &&
  order.side === venue.side &&
  compare(parseAmount(order.limit_price), venue.limitPrice) === 0 &&
  compare(venue.size, parseAmount(order.size)) <= 0;

/**
 * Takes over what the venue says about an order. The id is a hash of the account and its key, so whatever the venue holds
 * under it is this order, even if the member sent another version of it. An order we had given up is taken back.
 */
export async function adopt(
  ctx: Context,
  { order, venue, asked }: { order: OrderRow; venue: VenueOrder; asked: number },
): Promise<boolean> {
  const state = stateOf(venue);
  const filled = formatAmount(venue.filled);
  const says = asAgreed(order, venue)
    ? state === 'filled' || state === 'open'
      ? null
      : venue.status
    : `Hyperliquid has a different order under this id: ${venue.side} ${formatAmount(venue.size)} ${venue.coin} at ${formatAmount(venue.limitPrice)}.`;
  const givenUp = order.state === 'not_placed' && state !== 'rejected';
  // An order never opens again and never loses a trade. A status that says so is an old answer from a server that lags, and it
  // changes nothing.
  const newer = await ctx.sql`
    UPDATE partner_desk.order_intents
    SET state = ${state}, venue_order_id = ${venue.oid}, filled_size = ${filled}, venue_filled = ${filled},
        finished_ms = ${state === 'open' ? null : venue.since},
        venue_says = ${says}, checked_ms = ${asked}, absent_since_ms = NULL, taken_back_ms = ${givenUp ? asked : order.taken_back_ms},
        settled = settled AND ${!givenUp}, look_again_at = CASE WHEN ${givenUp} THEN NULL ELSE look_again_at END, updated_at = now()
    WHERE id = ${order.id} AND venue_filled <= ${filled}::numeric AND (${state !== 'open'} OR finished_ms IS NULL OR ${givenUp}) RETURNING id`;
  if (newer.length === 0) return false;
  return order.state !== state || order.venue_order_id !== venue.oid || compare(parseAmount(order.filled_size), venue.filled) !== 0;
}

/** Brings one order up to date with the venue. Returns true when something changed. */
async function advance(ctx: Context, order: OrderRow, asked: number): Promise<boolean> {
  let venue = await ctx.venue.order(order.account, order.venue_order_id ?? order.cloid);
  if (!venue && BigInt(asked) < BigInt(order.expires_after) && (order.state === 'signed' || order.state === 'sent')) {
    await place(ctx, order.id);
    venue = await ctx.venue.order(order.account, order.cloid);
  }
  if (venue) return adopt(ctx, { order, venue, asked });
  if (order.venue_order_id !== null) return false;
  // Too late to be accepted, and unknown. That is a question, not an answer: see `confirmAbsent`.
  const late = await ctx.sql`
    UPDATE partner_desk.order_intents SET state = 'unconfirmed', updated_at = now()
    WHERE id = ${order.id} AND state IN ('prepared', 'signed', 'sent') AND venue_order_id IS NULL
      AND expires_after + ${ctx.env.ORDER_GONE_MARGIN_MS} < ${asked} RETURNING id`;
  return late.length > 0;
}

interface Pass {
  readonly running: Promise<boolean>;
  next: Promise<boolean> | null;
  /** Somebody who waits for the next one needs the list of trades. */
  lists: boolean;
}
const passes = new Map<string, Pass>();

/** One after the other for each account: a pass over its orders, or half a look for one of them. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(account: string, run: () => Promise<T>): Promise<T> {
  const mine = (turns.get(account) ?? Promise.resolve()).then(run);
  const over = mine.catch(() => undefined);
  turns.set(account, over);
  void over.then(() => {
    if (turns.get(account) === over) turns.delete(account);
  });
  return mine;
}

/**
 * The state of each order costs little, the list of trades ten times as much. So the list is read at once when a trade can be missing
 * that nobody expects. When the venue itself said that an order traded, and requests are scarce, it is read some minutes later; so it is
 * every now and then while orders wait. With `lists` it is read in any case. One pass at a time per account; callers during a pass share
 * one fresh pass after it. Returns true when the account deserves another look soon.
 */
export function settleAccount(ctx: Context, account: string, lists = false): Promise<boolean> {
  const under = passes.get(account);
  if (under) {
    under.lists ||= lists;
    return (under.next ??= under.running.catch(() => false).then(() => settleAccount(ctx, account, under.lists)));
  }
  const pass: Pass = {
    running: inTurn(account, () => settleOnce(ctx, account, lists)).finally(() => passes.delete(account)),
    next: null,
    lists: false,
  };
  passes.set(account, pass);
  return pass.running;
}

async function settleOnce(ctx: Context, account: string, lists: boolean): Promise<boolean> {
  // Everything below is asked after this moment on the venue's clock, so "not known" can count as an answer for it.
  const watch = await ctx.venue.stopwatch();
  const asked = watch.at;
  const orders = await ctx.sql<OrderRow[]>`
    SELECT * FROM partner_desk.order_intents WHERE account = ${account} AND NOT settled AND NOT size_unsure
    ORDER BY checked_at NULLS FIRST, nonce LIMIT ${ORDERS_PER_PASS}`;
  let soon = false;
  const checkedNow = (list: readonly OrderRow[]) =>
    ctx.sql`UPDATE partner_desk.order_intents SET checked_at = now() WHERE id = ANY (${list.map((o) => o.id)}::uuid[])`;
  // The venue's own answer said that all of it traded. Then its trades say the rest, and its state is only asked if they don't.
  const allTraded = (o: OrderRow): boolean =>
    (o.state === 'open' || o.state === 'filled') &&
    o.answered_size !== null &&
    compare(parseAmount(o.answered_size), parseAmount(o.size)) === 0;
  for (const order of orders.filter((o) => !allTraded(o))) {
    if (await advance(ctx, order, asked)) soon = true;
    await checkedNow([order]);
  }
  // An order that rests in the book and looks complete is only read on from where we were. Every now and then, and whenever
  // money came that no trade explains, everything is read again from the oldest open order on: trades can be shown late.
  const now = lists || ctx.venue.roomy(LISTS_WEIGHT);
  // One in doubt is looked for in full by `Looks`. In between its state and the positions are asked, which cost little, and the list of
  // trades only now and then, while little is going on and the list is short. No other order waits for that.
  const short = prices.of(account, 'trades') <= SHORT_LIST;
  const peeks = now && short && asked >= (nextPeek.get(account) ?? Number.NEGATIVE_INFINITY);
  const doubted = (o: OrderRow): boolean => (o.state === 'sent' || o.state === 'unconfirmed') && o.signed_body !== null;
  const [range] = await ctx.sql<{ start: string | null; oldest: string; needed: boolean | null }[]>`
    SELECT min(CASE WHEN o.behind OR o.deep THEN o.prepared_ms ELSE greatest(o.prepared_ms, o.fills_read_to - ${FILLS_OVERLAP_MS}) END) AS start,
           min(o.prepared_ms) AS oldest, bool_or(o.behind OR o.deep) OR ${lists} AS needed
    FROM (SELECT i.prepared_ms, a.fills_read_to,
                 -- Below zero somebody asked for it: see searchFor. While others trade that can be every minute, so for one in doubt a long
                 -- list waits for its look all the same.
                 (a.deep_read_ms < 0 AND (NOT d.doubted OR ${short})) OR (NOT d.doubted AND greatest(a.deep_read_ms, CASE WHEN ${now} THEN 0 ELSE i.prepared_ms END) + ${ctx.env.DEEP_READ_MS} <= ${asked}) AS deep,
                 ((i.state <> 'open' AND (i.absent_since_ms IS NULL OR i.absent_since_ms + ${ctx.env.VENUE_LAG_MS} <= ${asked})
                    AND (i.contradicted_at_ms IS NULL OR i.contradicted_at_ms + ${gapOf(ctx, ctx.sql`i`)} <= ${asked})
                    AND (NOT d.doubted OR ${peeks}))
                  OR i.filled_size > (SELECT coalesce(sum(size), 0) FROM partner_desk.fills f WHERE f.order_id = i.id))
                 -- What the venue said in its answer to the order, and nothing more: that can wait.
                 AND NOT (NOT ${now} AND i.answered_ms IS NOT NULL AND i.answered_ms + ${ctx.env.DEEP_READ_MS} > ${asked}
                          AND i.state IN ('open', 'filled', 'canceled') AND i.filled_size <= i.answered_size)
                 -- And one that the venue never lists is only looked for every now and then.
                 AND coalesce(i.unlisted_since_ms + ${NEVER_LISTED_AFTER_MS} > ${asked}, true) AS behind
          FROM partner_desk.order_intents i JOIN partner_desk.accounts a USING (account)
               CROSS JOIN LATERAL (SELECT i.state IN ('sent', 'unconfirmed') AND i.signed_body IS NOT NULL AS doubted) d
          WHERE i.account = ${account} AND NOT i.settled AND NOT i.size_unsure AND i.state <> 'prepared') o`;
  if (sure(range).start !== null && sure(range).needed) {
    const from = Number(sure(range).start);
    const read = await readTrades(ctx, { account, venueClock: watch.latest, from });
    if (read.found.length > 0) soon = true;
    await markComplete(ctx, { account, asked, whole: read.whole });
    // Whose trades add up to all of it needs no further question. The others are asked about now.
    const traded = new Set(orders.filter(allTraded).map((o) => o.id));
    for (const id of new Set([...read.found, ...traded])) {
      const order = await orderById(ctx, id);
      if (!(traded.has(id) && order.settled) && (await advance(ctx, order, asked))) soon = true;
      await checkedNow([order]);
    }
    const held = await ctx.venue.positions(account);
    if (await confirmNeverSent(ctx, { account, asked, read })) soon = true;
    await takeIn(ctx, { account, asked, read, held, deep: from <= Number(sure(range).oldest) });
    // One that was sent a moment ago can show in the list any time now.
    if (orders.some(doubted)) {
      const [sent] = await ctx.sql`SELECT 1 FROM partner_desk.order_intents WHERE account = ${account} AND state = 'sent' LIMIT 1`;
      if (nextPeek.size > 10_000) nextPeek.clear();
      nextPeek.set(account, asked + (sent ? Math.ceil(lookGap(ctx) / 3) : lookGap(ctx)));
    }
  } else if (orders.some(doubted))
    // The positions are cheap, and one of them can be the only sign of an order that nobody lists.
    await ctx.venue.positions(account);
  await checkedNow(orders);
  const [moving] =
    await ctx.sql`SELECT 1 FROM partner_desk.order_intents WHERE account = ${account} AND state IN ('signed', 'sent') LIMIT 1`;
  return soon || moving !== undefined;
}

/** What the lists of trades say about the account's orders. `held` was asked after them. `deep`: they go back to the oldest open order. */
async function takeIn(
  ctx: Context,
  { account, asked, read, held, deep }: { account: string; asked: number; read: FillsRead; held: Held; deep: boolean },
): Promise<void> {
  await markComplete(ctx, { account, asked, whole: read.whole });
  await proveByPosition(ctx, { account, asked, read, held });
  await noteUnlisted(ctx, account, asked);
  if (!read.whole) return;
  await noteLook(ctx, account, asked);
  await ctx.sql`
    UPDATE partner_desk.accounts SET fills_synced_to = greatest(fills_synced_to, ${asked}),
      deep_read_ms = CASE WHEN ${deep} THEN ${asked} ELSE deep_read_ms END WHERE account = ${account}`;
}

/** The pause after a look that said nothing, or that something spoke against. */
const lookGap = (ctx: Context): number => Math.min(60_000, Math.ceil(ctx.env.VENUE_LAG_MS / 5));
/** What has spoken against an order `o` for long can do so for good. So it is looked at ever less often, but at least once an hour. */
const gapOf = (ctx: Context, o: ReturnType<Tx>) =>
  ctx.sql`greatest(${lookGap(ctx)}::bigint, least((${o}.contradicted_at_ms - ${o}.contradicted_since_ms) / 10, 3600000))`;

const prices = new Prices();
/** All trades from well before this moment on, and what that did cost. */
async function readTrades(
  ctx: Context,
  { account, venueClock, from, end }: { account: string; venueClock: () => number; from: number; end?: number | undefined },
): Promise<FillsRead> {
  const meter: Meter = { points: 0 };
  const read = await metered(meter, () => readFills(ctx, { account, venueClock, from: from - READ_BACK_MS, end }));
  prices.noteTrades(account, from, meter.points);
  return read;
}

type Held = Awaited<ReturnType<Context['venue']['positions']>>;

const listedOf = (f: VenueFill): Listed => ({
  id: `${f.time}:${f.tid}`,
  time: f.time,
  from: f.startPosition,
  to: f.side === 'buy' ? f.startPosition + f.size : f.startPosition - f.size,
});

/**
 * Up to when every trade of this account is here. The lists carry no time, and one of the venue's servers can be behind. So two looks
 * have to agree, further apart than an answer can be old: then the second one certainly holds everything from before the first. What
 * they agree on ends a margin before the first look, because a trade can carry a time that is a little early.
 */
async function noteLook(ctx: Context, account: string, asked: number): Promise<void> {
  // The status of an order says that more of it traded than is listed: then the lists are not complete, however often they agree.
  const [known] = await ctx.sql`
    SELECT 1 FROM partner_desk.order_intents o WHERE account = ${account} AND NOT settled AND NOT size_unsure
      AND filled_size > (SELECT coalesce(sum(f.size), 0) FROM partner_desk.fills f WHERE f.order_id = o.id) AND NOT ${neverListed(ctx.sql, asked)} LIMIT 1`;
  if (known) return;
  await ctx.sql`
    UPDATE partner_desk.accounts a SET
      agreed_to_ms = CASE WHEN EXISTS (
          SELECT 1 FROM partner_desk.fills f WHERE f.account = a.account AND f.filled_ms <= a.look_ms - ${LEAD_MS} AND f.seen_ms > a.look_ms)
        THEN agreed_to_ms ELSE greatest(agreed_to_ms, look_ms - ${LEAD_MS}) END,
      look_ms = ${asked}
    WHERE account = ${account} AND (look_ms IS NULL OR look_ms + ${ctx.env.VENUE_LAG_MS} <= ${asked})`;
}

/**
 * Whoever writes to several orders of one account in one step does it alone. Each goes through them in a sequence of its own (by trade, by id,
 * as the database finds them), so two at once could each hold what the other waits for. Then the database gives one of them up, and that can
 * be somebody who only wants to place an order.
 */
export const ordersAlone = (tx: Tx, account: string) =>
  tx`SELECT pg_advisory_xact_lock(hashtextextended(${`partner_desk.orders:${account}`}, 0))`;

/**
 * What the account held while nobody knew whether an order of it had arrived. If it had, one of these positions gives it away, whatever it was
 * read for: the client of the venue hands every one of them in here. One from
 * before the order was sent, from a server that is behind, says nothing about it.
 */
export async function notePositions({ sql }: Pick<Context, 'sql'>, account: string, held: Held): Promise<void> {
  const inDoubt = (tx: Tx) =>
    tx`account = ${account} AND NOT settled AND state IN ('signed', 'sent', 'unconfirmed') AND coalesce(submitted_ms, prepared_ms) <= ${held.at}`;
  if ((await sql`SELECT 1 FROM partner_desk.order_intents WHERE ${inDoubt(sql)} LIMIT 1`).length === 0) return;
  await sql.begin(async (tx) => {
    await ordersAlone(tx, account);
    const open = await tx<Pick<OrderRow, 'id' | 'coin' | 'positions_seen'>[]>`
      SELECT id, coin, positions_seen FROM partner_desk.order_intents
      WHERE ${inDoubt(tx)} ORDER BY id FOR UPDATE`;
    for (const { id, coin, positions_seen: seen } of open) {
      const position = formatAmount(held.of(coin));
      // A server that stands still names the same moment again and again.
      if (seen.some(([from, to, was]) => was === position && from <= held.at && held.at <= to)) continue;
      const last = seen.at(-1);
      if (last?.[2] === position) [last[0], last[1]] = [Math.min(last[0], held.at), Math.max(last[1], held.at)];
      else seen.push([held.at, held.at, position]);
      await tx`UPDATE partner_desk.order_intents SET positions_seen = ${tx.json(seen)} WHERE id = ${id}`;
    }
  });
}
const seenOf = (order: OrderRow): Seen[] =>
  order.positions_seen.flatMap(([from, to, held]) => {
    const position = parseAmount(held);
    return from === to
      ? [{ at: from, position }]
      : [
          { at: from, position },
          { at: to, position },
        ];
  });

const orderById = async (ctx: Context, id: string): Promise<OrderRow> =>
  sure((await ctx.sql<OrderRow[]>`SELECT * FROM partner_desk.order_intents WHERE id = ${id}`)[0]);

/** Before this moment the list of trades is not read again only because an order of this account is in doubt. */
const nextPeek = new Map<string, number>();

/** An order that was prepared and never signed: nothing was sent from here. So its state and the trades are enough, twice. */
async function confirmNeverSent(
  ctx: Context,
  { account, asked, read }: { account: string; asked: number; read: FillsRead },
): Promise<boolean> {
  const due = await ctx.sql<OrderRow[]>`
    SELECT * FROM partner_desk.order_intents
    WHERE account = ${account} AND state = 'unconfirmed' AND signed_body IS NULL AND venue_order_id IS NULL AND checked_at IS NOT NULL
      AND expires_after + ${ctx.env.ORDER_GONE_MARGIN_MS} < ${asked}
      AND (absent_since_ms IS NULL OR absent_since_ms + ${ctx.env.VENUE_LAG_MS} <= ${asked})
    ORDER BY nonce LIMIT ${ORDERS_PER_PASS}`;
  let changed = false;
  for (const order of due) {
    const known = await ctx.venue.order(account, order.cloid);
    if (known) changed = (await adopt(ctx, { order, venue: known, asked })) || changed;
    else
      changed =
        (await conclude(ctx, {
          order,
          finding: hidesOrder(read, order) ? { kind: 'against', why: 'hole' } : { kind: 'absent' },
          began: asked,
          ended: asked,
        })) || changed;
  }
  return changed;
}

/** The looks for orders that were sent and that nobody knows of. The rule is in `look.ts`, whose turn it is in `looks.ts`. */
export function looksFor(ctx: Context): Looks {
  const doubtOf = (o: OrderRow): Doubt => ({
    id: o.id,
    cloid: o.cloid,
    coin: o.coin,
    deadline: Number(o.expires_after),
    from: Number(o.prepared_ms),
    hole: o.contradiction === 'hole',
    ...(o.absent_since_ms !== null && o.signer !== null && o.signer !== o.account ? { wallet: o.signer } : {}),
  });
  return new Looks({
    room: ctx.venue,
    prices,
    now: () => performance.now(),
    pauseMs: lookGap(ctx),
    warn: ctx.warn,
    time: () => ctx.venue.time(),
    inTurn: (account, run) => inTurn(account, () => onBehalfOf({ lane: 'order', account: null, look: true }, run)),
    due: async () => {
      const now = ctx.venue.about();
      if (now === null) return [];
      const gap = gapOf(ctx, ctx.sql`order_intents`);
      const rows = await ctx.sql<OrderRow[]>`
        SELECT * FROM partner_desk.order_intents
        WHERE NOT settled AND state = 'unconfirmed' AND signed_body IS NOT NULL AND venue_order_id IS NULL AND checked_at IS NOT NULL
          AND expires_after + ${ctx.env.ORDER_GONE_MARGIN_MS} < ${now}
          AND (absent_since_ms IS NULL OR absent_since_ms + ${ctx.env.VENUE_LAG_MS} <= ${now})
          AND (contradicted_at_ms IS NULL OR contradicted_at_ms + ${gap} <= ${now})
        ORDER BY greatest(expires_after + ${ctx.env.ORDER_GONE_MARGIN_MS}, absent_since_ms + ${ctx.env.VENUE_LAG_MS}, contradicted_at_ms + ${gap}), nonce
        LIMIT 200`;
      const accounts = new Map<string, Doubt[]>();
      for (const row of rows) {
        accounts.set(row.account, [...(accounts.get(row.account) ?? []), doubtOf(row)]);
      }
      // The day of one that was called "not placed" waits for one more whole look: see `lookAgain` for when.
      const given = await ctx.sql<OrderRow[]>`
        SELECT * FROM partner_desk.order_intents WHERE state = 'not_placed' AND signed_body IS NOT NULL AND look_again_at <= now()
        ORDER BY look_again_at LIMIT 200`;
      const again = new Map<string, Doubt[]>();
      for (const row of given) {
        again.set(row.account, [...(again.get(row.account) ?? []), { ...doubtOf(row), again: true }]);
      }
      return [...accounts, ...again].flatMap(([account, orders]) => searchesFor(account, orders, ORDERS_PER_PASS));
    },
    asks: (account, orders) => {
      const ids = orders.map((o) => o.id);
      const again = orders.some((o) => o.again === true);
      const positions = () => ctx.venue.positions(account);
      const clock = async () => (await ctx.venue.stopwatch()).latest;
      return {
        status: (order) => ctx.venue.order(account, order.cloid),
        positions,
        trades: async () => {
          const { at: asked, latest } = await ctx.venue.stopwatch();
          const rows = await ctx.sql<OrderRow[]>`SELECT * FROM partner_desk.order_intents WHERE id = ANY (${ids}::uuid[])`;
          const from = Math.min(...rows.map((o) => Number(o.prepared_ms)));
          if (again) {
            // Only up to where a trade of these orders can be. That says nothing about anything else, so nothing else is concluded.
            const last = Math.max(...rows.map(lastTradeOf)) + READ_BACK_MS;
            return readTrades(ctx, { account, venueClock: latest, from, end: last < asked ? last : undefined });
          }
          const [open] = await ctx.sql<{ oldest: string | null }[]>`
            SELECT min(prepared_ms) AS oldest FROM partner_desk.order_intents
            WHERE account = ${account} AND NOT settled AND NOT size_unsure AND state <> 'prepared'`;
          const read = await readTrades(ctx, { account, venueClock: latest, from });
          await takeIn(ctx, {
            account,
            asked,
            read,
            held: await positions(),
            deep: sure(open).oldest !== null && from <= Number(sure(open).oldest),
          });
          return read;
        },
        tradesSince: async (began) => readFills(ctx, { account, venueClock: await clock(), from: began - LEAD_MS }),
        view: () => ctx.venue.wholeView(account),
        arrived: async ({ id }, at) => {
          ctx.accountWaits.clear(account);
          const now = ctx.venue.about() ?? 0;
          if (at) await adopt(ctx, { order: await orderById(ctx, id), venue: at, asked: now });
          // Nothing but that it is there. If it was called "not placed" before, that is taken back.
          else
            await ctx.sql`
              UPDATE partner_desk.order_intents
              SET state = 'unconfirmed', settled = false, look_again_at = NULL, absent_since_ms = NULL, contradiction = 'open',
                  contradicted_since_ms = CASE WHEN contradiction = 'open' THEN contradicted_since_ms ELSE ${now}::bigint END, contradicted_at_ms = ${now},
                  taken_back_ms = CASE WHEN state = 'not_placed' THEN ${now}::bigint ELSE taken_back_ms END, updated_at = now()
              WHERE id = ${id} AND state IN ('unconfirmed', 'not_placed') AND venue_order_id IS NULL`;
        },
        history: () => ctx.venue.history(account),
        openOrders: () => ctx.venue.openOrders(account),
        explained: async (order, read, { held, began }) => {
          const row = await orderById(ctx, order.id);
          const known = await knownOf(ctx, account);
          if (hidesOrder(read, row) || tradesAreGone(known, read, began)) return 'hole';
          const behind = listsAreBehind(known, read, began);
          // By now the position says nothing about this order any more: see `searched`.
          if (order.again === true) return saysOf('fits', behind);
          if (!read.whole) return 'hole';
          // Where the last trade we know of had led is no answer: the member can have traded by hand since.
          if (row.position_before_ms === null) return saysOf('unclear', behind);
          const before = await positionBefore(ctx, row);
          return saysOf(fits(await sidesNow(ctx, row, read.all), [sure(before), ...seenOf(row), ...held]), behind);
        },
      };
    },
    // Waiting does not help these. Said like this, their day waits for them as long as for any other that cannot be ruled out, and not for good.
    neverFits: async (orders) => {
      const began = ctx.venue.about();
      if (began === null) return;
      const finding: Finding = { kind: 'against', why: 'hole' };
      for (const { id, again } of orders) {
        const order = await orderById(ctx, id);
        if (again === true) await concludeAgain(ctx, { order, firstHalf: { began }, finding });
        else await conclude(ctx, { order, finding, began, ended: began });
      }
    },
    done: async (account, first, findings) => {
      const ended = (await ctx.venue.stopwatch()).latest();
      const asked = new Map<string, Promise<boolean>>();
      const elsewhere = (wallet: string) => {
        if (!asked.has(wallet)) asked.set(wallet, ctx.venue.belongsElsewhere(wallet, account));
        return sure(asked.get(wallet));
      };
      for (const { id, again, wallet } of first.orders) {
        const order = await orderById(ctx, id);
        let finding = findings.get(id);
        if (again === true) {
          await concludeAgain(ctx, { order, firstHalf: first, finding });
          continue;
        }
        // All of this was asked about this account. An order goes to the account that the wallet belongs to when it arrives.
        if (finding?.kind === 'absent' && wallet !== undefined && (await elsewhere(wallet))) finding = { kind: 'against', why: 'wallet' };
        // Found by somebody else in the meantime, or its trade was read.
        if (finding === undefined || order.state !== 'unconfirmed' || order.venue_order_id !== null) ctx.accountWaits.clear(account);
        else if (await conclude(ctx, { order, finding, began: first.began, ended })) ctx.accountWaits.clear(account);
      }
    },
  });
}

/** When an order that was given up, or never explained, is looked for the next time: after a minute at first, then ever less often. */
const nextTime = (ctx: Context) => ctx.sql`
  CASE WHEN created_at > now() - make_interval(days => ${WATCH_DAYS})
    THEN now() + make_interval(secs => least(${LOOK_AGAIN_MAX_MS / 1000}::float8, ${ctx.env.LOOK_AGAIN_MS / 1000}::float8 * power(2, least(looks + 1, 20)))) END`;

/** The order was called "not placed" before. If it turns up now, it is taken back, and the member is told: see `adopt` and `storePage`. */
export async function concludeAgain(
  ctx: Context,
  { order, firstHalf: { began }, finding }: { order: OrderRow; firstHalf: Pick<FirstHalf, 'began'>; finding: Finding | undefined },
): Promise<void> {
  if (order.state !== 'not_placed' || finding === undefined || finding.kind === 'found') {
    ctx.accountWaits.clear(order.account);
    return;
  }
  // Whether that is all that stands in the way decides how long the day waits: see `notRuledOut`.
  const hole = finding.kind === 'against' && finding.why === 'hole';
  await ctx.sql`
    UPDATE partner_desk.order_intents SET looks = looks + 1, look_again_at = ${nextTime(ctx)}, absent_ms = greatest(absent_ms, ${searched(finding, began)}::bigint),
      contradiction = CASE WHEN ${hole} THEN 'hole' WHEN ${finding.kind !== 'too_old'} THEN NULL ELSE contradiction END,
      contradicted_at_ms = CASE WHEN ${hole} THEN ${began}::bigint ELSE contradicted_at_ms END
    WHERE id = ${order.id} AND state = 'not_placed'`;
}

/**
 * Writes down what one look means for an order: see `afterLook`. Returns true when it is certain now that it was not placed.
 *
 * `order` was read a moment ago, and another copy of the service can have written something since. That it arrived stays, whatever this look
 * says. And a look without a trace only counts if nothing about the order has changed since: otherwise it would clear what the other
 * copy found, or bring back a first look that does not count any more. What speaks against the order is written down in any case.
 */
export async function conclude(
  ctx: Context,
  { order, finding, began, ended }: { order: OrderRow; finding: Finding; began: number; ended: number },
): Promise<boolean> {
  const before = { absentSince: order.absent_since_ms === null ? null : Number(order.absent_since_ms), contradiction: order.contradiction };
  const next = afterLook(before, { finding, look: { began, ended }, lagMs: ctx.env.VENUE_LAG_MS });
  // Nothing was sent of one that was never signed, so nothing is said about it either.
  const against = order.signed_body === null ? null : next.contradiction;
  const still = ctx.sql`(id = ${order.id} AND state = 'unconfirmed' AND venue_order_id IS NULL
    AND (contradiction IS DISTINCT FROM 'open' OR ${against === 'open'}))`;
  const unchanged = ctx.sql`(contradiction IS NOT DISTINCT FROM ${order.contradiction}::text AND absent_since_ms IS NOT DISTINCT FROM ${order.absent_since_ms}::bigint)`;
  if (next.notPlaced) {
    const gone = await ctx.sql`
      UPDATE partner_desk.order_intents
      SET state = 'not_placed', settled = true, looks = 0, updated_at = now(), absent_ms = ${began},
          contradiction = NULL, contradicted_at_ms = NULL, contradicted_since_ms = NULL,
          look_again_at = CASE WHEN signed_body IS NOT NULL THEN now() + make_interval(secs => ${ctx.env.LOOK_AGAIN_MS / 1000}) END
      WHERE ${still} AND ${unchanged} RETURNING id`;
    return gone.length > 0;
  }
  if (finding.kind === 'too_old') return false;
  // Only absence counts from the latest that the look can have ended. A contradiction is from when it began.
  await ctx.sql`
    UPDATE partner_desk.order_intents SET absent_since_ms = ${next.absentSince}, contradiction = ${against}, contradicted_at_ms = ${against === null ? null : began},
      contradicted_since_ms = ${against === null ? null : ctx.sql`coalesce(contradicted_since_ms, ${began}::bigint)`}
    WHERE ${still} AND (${against !== null} OR ${unchanged})`;
  return false;
}

/** Until when an order can trade. Its deadline only says until when it may enter the book: one that rests there trades much later. */
const lastTradeOf = (order: OrderRow): number =>
  order.finished_ms !== null ? Number(order.finished_ms) : order.tif === 'Ioc' ? Number(order.expires_after) : Number.POSITIVE_INFINITY;

const hidesOrder = (read: FillsRead, order: OrderRow): boolean =>
  read.holes.some((at) => at >= Number(order.prepared_ms) - LEAD_MS && at <= lastTradeOf(order) + LEAD_MS);

/**
 * Decides which finished orders are complete: when their fills add up to a size that the venue itself named. Missing fills
 * are never a reason, and neither is a fill that closed the position: it says nothing about the fills before it.
 */
async function markComplete(ctx: Context, { account, asked, whole }: { account: string; asked: number; whole: boolean }): Promise<void> {
  await ctx.sql.begin(async (tx) => {
    await ordersAlone(tx, account);
    const unsure = await tx<{ id: string }[]>`SELECT id FROM partner_desk.order_intents WHERE account = ${account} AND size_unsure`;
    const sums = tx`
      SELECT i.id, coalesce(sum(f.size), 0) AS size, coalesce(bool_or(f.closes_position), false) AS closed
      FROM partner_desk.order_intents i LEFT JOIN partner_desk.fills f ON f.order_id = i.id
      WHERE i.account = ${account} AND NOT i.settled GROUP BY i.id`;
    // Its fills add up to all of it, so it is filled, whatever the status says so far.
    await tx`
      UPDATE partner_desk.order_intents o SET state = 'filled', filled_size = f.size, finished_ms = ${asked}, updated_at = now()
      FROM (${sums}) f WHERE o.id = f.id AND o.state = 'open' AND f.size > 0 AND f.size = o.size`;
    // A reduce-only order that is not meant to rest is over once the position is zero, even if the venue shows no status for it.
    // Whether all of its fills are here is another question.
    await tx`
      UPDATE partner_desk.order_intents o SET state = 'filled', filled_size = o.size, finished_ms = ${asked}, updated_at = now()
      FROM (${sums}) f WHERE o.id = f.id AND o.state = 'open' AND o.reduce_only AND o.tif = 'Ioc' AND f.closed`;
    // The venue shrinks a reduce-only order to the position it closes and then reports a size it never filled (seen on the
    // testnet). It is complete if the fills add up to the size in the venue's own answer to our send. Without that answer,
    // see `proveByPosition`.
    await tx`
      UPDATE partner_desk.order_intents o SET settled = true, size_unsure = false, look_again_at = NULL, filled_size = f.size, updated_at = now()
      FROM (${sums}) f WHERE o.id = f.id AND o.state IN ('filled', 'canceled', 'rejected')
        AND ((f.size >= o.filled_size AND (o.state <> 'filled' OR f.size > 0)) OR (o.reduce_only AND f.size > 0 AND f.size = o.answered_size))`;
    await clearedUp(
      tx,
      unsure.map((o) => o.id),
    );
    if (whole)
      await tx`
        UPDATE partner_desk.order_intents SET size_unsure = true, looks = 0, updated_at = now(),
          look_again_at = now() + make_interval(secs => ${ctx.env.LOOK_AGAIN_MS / 1000})
        WHERE account = ${account} AND NOT settled AND NOT size_unsure AND reduce_only AND state IN ('filled', 'canceled', 'rejected')
          AND finished_ms + ${UNEXPLAINED_AFTER_MS} < ${asked}`;
  });
}

/** So far beyond a period the two readings around it reach at most, when nothing is wrong. */
const NEAR_MS = 7_200_000;
/** Closed statements name the accounts of unsure orders. For those of these orders that no longer are, they are worked out again. */
async function clearedUp(tx: Tx, unsure: readonly string[]): Promise<void> {
  if (unsure.length === 0) return;
  await tx`
    UPDATE partner_desk.statement_checks c SET next_at = now(), stirred = stirred + 1 FROM partner_desk.order_intents o
    WHERE o.id = ANY (${[...unsure]}::uuid[]) AND NOT o.size_unsure AND c.to_ms > o.prepared_ms - ${NEAR_MS}
      AND (o.finished_ms IS NULL OR c.from_ms <= o.finished_ms + ${NEAR_MS})
      -- Also the desks of others that pay one of the same addresses.
      AND c.desk_id IN (
        SELECT q.desk_id FROM partner_desk.desk_split_recipients q JOIN partner_desk.desk_split_recipients p USING (address)
        WHERE p.desk_id = o.desk_id AND p.version = o.split_version)`;
}

/**
 * For a shrunk order whose size the venue never named to us. Every trade names the position before it, so all trades of that
 * market, ours or not, have to join up from the position before the order to the one the venue holds now. Twice, with time in
 * between, because trades can be shown late. And we keep looking after that: whatever turns up later is still taken in.
 */
async function proveByPosition(
  ctx: Context,
  { account, asked, read, held }: { account: string; asked: number; read: FillsRead; held: Held },
): Promise<void> {
  const waiting = await ctx.sql<(OrderRow & { traded: string; missing: boolean })[]>`
    SELECT o.*, coalesce(f.size, 0)::text AS traded,
           o.state IN ('signed', 'sent', 'unconfirmed') OR o.filled_size > coalesce(f.size, 0) AS missing
    FROM partner_desk.order_intents o LEFT JOIN LATERAL (SELECT sum(size) AS size FROM partner_desk.fills WHERE order_id = o.id) f ON true
    WHERE o.account = ${account} AND NOT o.settled`;
  const shrunk = waiting.filter((o) => o.reduce_only && (o.state === 'filled' || o.state === 'canceled') && parseAmount(o.traded) > 0n);
  for (const order of shrunk) {
    // Another order in this market that still misses trades could be the other half of a pair that cancels out.
    const others = waiting.some((o) => o.coin === order.coin && o.missing && !shrunk.includes(o));
    // The position has to be from after the end of the order. An older one can agree with an older list of trades.
    if (held.at < Number(order.finished_ms ?? asked)) continue;
    const before = others || !read.whole ? null : await positionBefore(ctx, order);
    const now = { at: held.at, position: held.of(order.coin) };
    const joined = before !== null && fits(await sidesNow(ctx, order, read.all), [before, now]) === 'fits';
    if (!joined) {
      if (order.joined_ms !== null) await ctx.sql`UPDATE partner_desk.order_intents SET joined_ms = NULL WHERE id = ${order.id}`;
    } else if (order.joined_ms === null) await ctx.sql`UPDATE partner_desk.order_intents SET joined_ms = ${asked} WHERE id = ${order.id}`;
    else if (Number(order.joined_ms) + ctx.env.ORDER_LOOK_GAP_MS <= asked)
      await ctx.sql.begin(async (tx) => {
        await tx`
          UPDATE partner_desk.order_intents SET settled = true, size_unsure = false, filled_size = ${order.traded}, looks = 0, updated_at = now(),
            look_again_at = now() + make_interval(secs => ${ctx.env.LOOK_AGAIN_MS / 1000})
          WHERE id = ${order.id} AND NOT settled`;
        if (order.size_unsure) await clearedUp(tx, [order.id]);
      });
  }
}

/** After this long the venue will hardly list a missing trade any more. Until then it holds up everything that it can belong to. */
const NEVER_LISTED_AFTER_MS = 86_400_000;
/** Whether trades of an order `o` have been missing for that long. It then only concerns the time up to when that was noticed. */
export const neverListed = (sql: Tx, now: number) =>
  sql`(NOT o.settled AND NOT o.size_unsure AND o.unlisted_since_ms IS NOT NULL AND o.unlisted_since_ms + ${NEVER_LISTED_AFTER_MS} <= ${now})`;

const DAY_MS = 86_400_000;
/**
 * An order `o` that a whole look could not find, begun as long after its deadline as the last search has to, and that something speaks against
 * calling "not placed" all the same: it can be among more trades in one millisecond than the venue hands out, nobody knows what the account held
 * before it, the position does not fit without it, or its API wallet is somebody else's now. That can stay so for good. Always yes or no,
 * never empty: what is not certainly such an order goes on holding up its day. So does one that the venue did name.
 */
export const hidden = (ctx: Context) => ctx.sql`
  (o.state IN ('unconfirmed', 'not_placed') AND o.signed_body IS NOT NULL AND o.venue_order_id IS NULL AND coalesce(o.contradiction, 'open') <> 'open'
   AND coalesce(o.contradicted_at_ms, 0) >= o.expires_after + ${ctx.env.ORDER_SURE_GONE_MS} AND coalesce(o.absent_ms, 0) < o.expires_after + ${ctx.env.ORDER_SURE_GONE_MS})`;
/** Until when its day waits for such an order `o`: 24 hours after the day is over. */
export const waitsUntil = (ctx: Context) => ctx.sql`((o.prepared_ms / ${DAY_MS}::bigint + 2) * ${DAY_MS}::bigint)`;
/** From then on it holds up nothing, and it is named as an exception wherever its trades can be. */
export const notRuledOut = (ctx: Context, now: number) => ctx.sql`(${hidden(ctx)} AND ${waitsUntil(ctx)} <= ${now})`;

/** Writes down since when the venue names more for an order than it lists. If still more goes missing, the time starts again. */
async function noteUnlisted(ctx: Context, account: string, asked: number): Promise<void> {
  await ctx.sql.begin(async (tx) => {
    await ordersAlone(tx, account);
    await tx`
    UPDATE partner_desk.order_intents i
    SET unlisted_size = nullif(m.missing, 0),
        unlisted_since_ms = CASE WHEN m.missing = 0 THEN NULL WHEN m.missing > coalesce(i.unlisted_size, 0) THEN ${asked}::bigint ELSE i.unlisted_since_ms END
    FROM (SELECT x.id, greatest(x.filled_size - coalesce(sum(f.size), 0), 0) AS missing
          FROM partner_desk.order_intents x LEFT JOIN partner_desk.fills f ON f.order_id = x.id
          WHERE x.account = ${account} AND NOT x.settled AND x.state <> 'prepared' GROUP BY x.id) m
    WHERE i.id = m.id AND nullif(m.missing, 0) IS DISTINCT FROM i.unlisted_size`;
  });
}

/** Whether a trade `f` was stored before this order was made. Told by their numbers; older orders have none, and then by the clock. */
const storedBefore = (ctx: Context, order: OrderRow) =>
  order.prepared_no === null
    ? ctx.sql`coalesce(f.seen_ms <= ${order.submitted_ms ?? order.prepared_ms}, false)`
    : ctx.sql`coalesce(f.seen_no < ${order.prepared_no}, true)`;

/** The trades of the order's market that the venue listed, and which of them were certainly before what the account held then, or after it. */
async function sidesNow(ctx: Context, order: OrderRow, all: readonly VenueFill[]) {
  const own = await ctx.sql<{ filled_ms: string; tid: string; before: boolean; sent: string }[]>`
    SELECT f.filled_ms, f.tid, ${storedBefore(ctx, order)} AS before, coalesce(o.submitted_ms, o.prepared_ms) AS sent
    FROM partner_desk.fills f JOIN partner_desk.order_intents o ON o.id = f.order_id WHERE f.account = ${order.account} AND f.coin = ${order.coin}`;
  // Two orders can be under way at once. What counts is when the position was read, and not which of the two was submitted first.
  const read = Number(order.position_before_ms ?? order.submitted_ms ?? order.prepared_ms);
  const known = new Map<string, Side | undefined>(
    own.map((f) => [`${f.filled_ms}:${f.tid}`, f.before ? 'before' : Number(f.sent) >= read ? 'after' : undefined]),
  );
  return sidesOf(all.filter((f) => f.coin === order.coin).map(listedOf), (id) => known.get(id));
}

/** What we know ourselves about this account's trades: see `listsAreBehind`. */
async function knownOf(ctx: Context, account: string): Promise<Known> {
  const now = ctx.venue.about() ?? 0;
  // A reduce-only order can name more than it ever traded, but not in the answer to it. And what is never listed at all proves nothing.
  const orders = await ctx.sql<{ at: string; traded: string; listed: string }[]>`
    SELECT coalesce(o.answered_ms, o.checked_ms) AS at, CASE WHEN o.reduce_only THEN coalesce(o.answered_size, 0) ELSE greatest(o.filled_size, coalesce(o.answered_size, 0)) END::text AS traded,
           (SELECT coalesce(sum(f.size), 0) FROM partner_desk.fills f WHERE f.order_id = o.id)::text AS listed
    FROM partner_desk.order_intents o WHERE o.account = ${account} AND NOT o.settled AND NOT o.size_unsure AND o.venue_order_id IS NOT NULL
      AND coalesce(o.answered_ms, o.checked_ms) IS NOT NULL AND NOT ${neverListed(ctx.sql, now)}`;
  const trades = await ctx.sql<{ at: string; time: string; coin: string; tid: string }[]>`
    SELECT seen_ms AS at, filled_ms AS time, coin, tid FROM partner_desk.fills WHERE account = ${account} AND seen_ms IS NOT NULL ORDER BY filled_ms DESC LIMIT 500`;
  return {
    orders: orders.map((o) => ({ at: Number(o.at), traded: parseAmount(o.traded), listed: parseAmount(o.listed) })),
    trades: trades.map((t) => ({ at: Number(t.at), time: Number(t.time), key: `${t.time}:${t.coin}:${t.tid}` })),
  };
}

/** The position just before the order was sent: what the venue named then, or where the last trade we had seen by then had led. */
async function positionBefore(ctx: Context, order: OrderRow): Promise<Seen | null> {
  if (order.position_before !== null)
    return {
      at: Number(order.position_before_ms ?? order.submitted_ms ?? order.prepared_ms),
      position: parseAmount(order.position_before),
    };
  const [last] = await ctx.sql<{ filled_ms: string; start_position: string | null; side: string; size: string }[]>`
    SELECT filled_ms, start_position, side, size FROM partner_desk.fills f
    WHERE account = ${order.account} AND coin = ${order.coin} AND order_id <> ${order.id} AND ${storedBefore(ctx, order)}
    ORDER BY filled_ms DESC, seen_no DESC LIMIT 1`;
  if (!last || last.start_position === null) return null;
  const [start, size] = [parseAmount(last.start_position), parseAmount(last.size)];
  return { at: Number(last.filled_ms), position: last.side === 'buy' ? start + size : start - size };
}

/**
 * Reads fills page by page, up to `end` or to the newest. A page is stored in one piece, and a fill already stored is left as
 * it is. When one millisecond fills a whole page, time cannot page through it: the venue is asked for its newest fills too,
 * and the reading goes on after that millisecond, so nothing later is ever held up. What then may still be missing is
 * written down as a hole.
 */
async function readFills(
  ctx: Context,
  { account, venueClock, from, end }: { account: string; venueClock: () => number; from: number; end?: number | undefined },
): Promise<FillsRead> {
  const seen = new Set<string>();
  const all: VenueFill[] = [];
  const found: string[] = [];
  const holes: number[] = [];
  const keep = async (fills: readonly VenueFill[]) => {
    const fresh = fills.filter((f) => !seen.has(`${f.time}:${f.coin}:${f.tid}`));
    for (const f of fresh) seen.add(`${f.time}:${f.coin}:${f.tid}`);
    all.push(...fresh);
    if (fresh.length > 0) found.push(...(await storePage(ctx, { account, page: fresh, seenMs: venueClock() })));
  };
  for (let start = from; ;) {
    const page = await ctx.venue.fills(account, start, end);
    await keep(page);
    if (page.length < ctx.env.HL_FILLS_PAGE) break;
    const last = sure(page.at(-1)).time;
    if (sure(page[0]).time < last) start = last;
    else {
      const newest = await ctx.venue.newestFills(account);
      await keep(newest.filter((f) => f.time === last));
      if (newest.length >= ctx.env.HL_FILLS_PAGE && sure(newest[0]).time >= last) {
        holes.push(last);
        const noted =
          await ctx.sql`INSERT INTO partner_desk.fill_gaps (account, at_ms) VALUES (${account}, ${last}) ON CONFLICT DO NOTHING RETURNING at_ms`;
        if (noted.length > 0) ctx.warn(`${account} has more fills at ${last} than Hyperliquid hands out; some may be missing`);
      }
      start = last + 1;
    }
    await ctx.stopPoint('fills_between_pages');
  }
  return { from, to: end ?? Number.POSITIVE_INFINITY, all, found, holes, whole: holes.length === 0 };
}

/**
 * The venue's answer to this order said how much traded, and nothing can trade after it. So all its trades had happened when that answer
 * came: they are in every reading of the total that began later, whenever they are listed.
 */
const atOnce = (order: OrderRow): string | null =>
  order.answered_no !== null &&
  order.answered_size !== null &&
  (order.tif === 'Ioc' || compare(parseAmount(order.answered_size), parseAmount(order.size)) === 0)
    ? order.answered_no
    : null;

/** A fill with one of our ids is proof of that order. It is stored whatever we thought of the order before. */
export async function storePage(
  ctx: Pick<Context, 'sql' | 'stopPoint' | 'venue'>,
  { account, page, seenMs }: { account: string; page: readonly VenueFill[]; seenMs: number },
): Promise<string[]> {
  return ctx.sql.begin(async (tx) => {
    const [look] = await tx<{ no: string }[]>`SELECT nextval('partner_desk.look_no') AS no`;
    await ordersAlone(tx, account);
    const found = new Set<string>();
    let stored = 0;
    for (const f of page) {
      if (f.cloid === null) continue;
      const [order] = await tx<OrderRow[]>`
        SELECT * FROM partner_desk.order_intents WHERE account = ${account} AND cloid = ${f.cloid} FOR UPDATE`;
      if (!order) continue;
      if (order.venue_order_id === null) {
        const givenUp = order.state === 'not_placed' || order.state === 'rejected';
        await tx`
          UPDATE partner_desk.order_intents
          SET venue_order_id = ${f.oid}, state = 'open', settled = false, absent_since_ms = NULL, look_again_at = NULL, venue_says = NULL,
              taken_back_ms = ${givenUp ? f.time : null}, updated_at = now()
          WHERE id = ${order.id}`;
        found.add(order.id);
      } else if (order.venue_order_id !== f.oid) continue;
      // Version 1 trades USDC perpetuals. A fee in another token means the member sent something else under our id.
      const inUsdc = f.feeToken === 'USDC';
      const builderFee = inUsdc ? f.builderFee : 0n;
      const inserted = await tx`
        INSERT INTO partner_desk.fills (account, filled_ms, coin, tid, order_id, side, price, size, fee, builder_fee, fee_token, closes_position,
                                        start_position, seen_no, seen_ms)
        VALUES (${account}, ${f.time}, ${f.coin}, ${f.tid}, ${order.id}, ${f.side}, ${formatAmount(f.price)}, ${formatAmount(f.size)},
                ${formatAmount(inUsdc ? f.fee : 0n)}, ${formatAmount(builderFee)}, ${f.feeToken}, ${f.closesPosition},
                ${formatAmount(f.startPosition)}, ${atOnce(order) ?? sure(look).no}, ${Math.max(seenMs, f.time)})
        ON CONFLICT DO NOTHING RETURNING tid`;
      if (inserted.length === 0) continue;
      const split = await splitOf(tx, order.desk_id, order.split_version);
      // A trade without the fee that was agreed: what we believe about the approval or the fee account is wrong. Both are read again
      // before the next order.
      if (builderFee + FEE_SHORT < (mul(f.price, f.size) * BigInt(order.fee_tenths_bp ?? split.feeTenthsBp)) / 100_000n) {
        await tx`UPDATE partner_desk.members SET venue_max_read_ms = NULL WHERE account = ${account} AND left_at IS NULL`;
        ctx.venue.forgetBuilder(split.builder);
      }
      for (const s of sharesOf(builderFee, split))
        await tx`INSERT INTO partner_desk.fee_shares (account, filled_ms, coin, tid, recipient, role, share, amount)
                 VALUES (${account}, ${f.time}, ${f.coin}, ${f.tid}, ${s.address}, ${s.role}, ${s.share}, ${formatAmount(s.amount)})`;
      // Every statement compares everything up to the last reading it is judged by, so it may have been worked out without this one.
      await tx`
        UPDATE partner_desk.statement_checks SET next_at = now(), stirred = stirred + 1
        WHERE (greatest(to_ms, reach_ms) + ${LEAD_MS} >= ${f.time} OR (reach_ms IS NULL AND from_ms <= ${f.time})) AND desk_id IN (
          SELECT p.desk_id FROM partner_desk.desk_split_recipients p
          WHERE p.address IN (SELECT address FROM partner_desk.desk_split_recipients WHERE desk_id = ${order.desk_id} AND version = ${order.split_version}))`;
      // Later than an answer can be old. Then what was said to be complete was not, and it is not said any longer.
      await tx`UPDATE partner_desk.accounts SET agreed_to_ms = ${f.time - 1} WHERE account = ${account} AND agreed_to_ms >= ${f.time}`;
      stored += 1;
      if (stored === 1) await ctx.stopPoint('fills_inside_page');
    }
    await tx`UPDATE partner_desk.accounts SET fills_read_to = greatest(fills_read_to, ${sure(page.at(-1)).time}) WHERE account = ${account}`;
    return [...found];
  });
}

/**
 * Reduce-only orders whose size was never explained are looked for again: after a minute at first, then ever less often, for 30 days.
 * Whatever turns up is taken in. Orders that were called "not placed" have the same times, and `looksFor` looks for them.
 */
export async function lookAgain(ctx: Context): Promise<void> {
  const due = await ctx.sql<OrderRow[]>`
    SELECT * FROM partner_desk.order_intents WHERE look_again_at <= now() AND state <> 'not_placed' ORDER BY look_again_at LIMIT ${ORDERS_PER_PASS}`;
  for (const order of due) {
    // The next look is set first: one that always fails must not come round every pass.
    await ctx.sql`UPDATE partner_desk.order_intents SET looks = looks + 1, look_again_at = ${nextTime(ctx)} WHERE id = ${order.id}`;
    try {
      const { at: asked, latest } = await ctx.venue.stopwatch();
      const venue = order.settled ? null : await ctx.venue.order(order.account, order.venue_order_id ?? order.cloid);
      if (venue) await adopt(ctx, { order, venue, asked });
      // For a proof by position everything up to now is needed.
      const last = order.size_unsure ? Number.POSITIVE_INFINITY : lastTradeOf(order) + READ_BACK_MS;
      const read = await readFills(ctx, {
        account: order.account,
        venueClock: latest,
        from: Number(order.prepared_ms) - READ_BACK_MS,
        end: last < asked ? last : undefined,
      });
      if (!order.settled) {
        await markComplete(ctx, { account: order.account, asked, whole: false });
        await proveByPosition(ctx, { account: order.account, asked, read, held: await ctx.venue.positions(order.account) });
      }
    } catch (error) {
      ctx.warn(`looking again for order ${order.id} failed`, error);
    }
  }
}

/** Money came to this address that no trade explains. The orders that could have earned it are searched for again soon. */
export async function searchFor(ctx: Context, address: string, now: number): Promise<void> {
  const paying = ctx.sql`
    SELECT o.id, o.account FROM partner_desk.order_intents o
    JOIN partner_desk.desk_split_recipients p ON p.desk_id = o.desk_id AND p.version = o.split_version AND p.address = ${address}`;
  const waiting = await ctx.sql<{ id: string; account: string; state: OrderState; absent_ms: string | null }[]>`
    SELECT id, account, state, absent_ms FROM partner_desk.order_intents
    WHERE look_again_at > now() AND (state = 'not_placed' OR looks > 1) AND id IN (SELECT id FROM (${paying}) x)`;
  // While others trade, money comes before its trade every minute. An account with long lists is not looked through each time.
  const rest = (account: string): number => ctx.env.LOOK_AGAIN_MS * (prices.of(account, 'trades') > SHORT_LIST ? 10 : 1);
  const soon = waiting.filter((o) => o.state !== 'not_placed' || Number(o.absent_ms ?? 0) + rest(o.account) < now).map((o) => o.id);
  // One at a time: they belong to several accounts.
  for (const id of soon)
    await ctx.sql`UPDATE partner_desk.order_intents SET look_again_at = now() WHERE id = ${id} AND look_again_at > now()`;
  await ctx.sql`
    UPDATE partner_desk.accounts SET deep_read_ms = -1
    WHERE deep_read_ms > 0 AND deep_read_ms + ${ctx.env.LOOK_AGAIN_MS} < ${now} AND account IN (
      SELECT x.account FROM (${paying}) x JOIN partner_desk.order_intents i ON i.id = x.id WHERE NOT i.settled)`;
}

/** The accounts whose open orders pay one of these addresses. */
export async function accountsPaying(ctx: Context, recipients: readonly string[], before = Number.MAX_SAFE_INTEGER): Promise<string[]> {
  if (recipients.length === 0) return [];
  const rows = await ctx.sql<{ account: string }[]>`
    SELECT DISTINCT o.account FROM partner_desk.order_intents o
    JOIN partner_desk.desk_split_recipients p ON p.desk_id = o.desk_id AND p.version = o.split_version
    WHERE NOT o.settled AND NOT o.size_unsure AND o.prepared_ms < ${before} AND p.address IN ${ctx.sql([...recipients])}`;
  return rows.map((r) => r.account);
}

/** Accounts with an order that is not finished, one of each group in turn, and in a group the one that has waited longest first. */
export async function unsettledAccounts(ctx: Context): Promise<string[]> {
  const rows = await ctx.sql<{ account: string }[]>`
    SELECT account FROM (
      SELECT account, looked, row_number() OVER (PARTITION BY desk_id ORDER BY looked, account) AS turn FROM (
        SELECT account, min(desk_id::text) AS desk_id, min(coalesce(checked_at, to_timestamp(0))) AS looked
        FROM partner_desk.order_intents WHERE NOT settled AND NOT size_unsure GROUP BY account) a) b
    ORDER BY turn, looked, account`;
  return rows.map((r) => r.account);
}
