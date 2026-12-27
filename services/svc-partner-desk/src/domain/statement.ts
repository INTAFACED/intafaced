import { formatAmount, parseAmount, type Amount } from '@intafaced/money-math';
import type { StatementResult } from '@intafaced/partner-desk-contract';
import { Waits, instant, type Context, type Tx } from '../context.js';
import { Refusal } from '../errors.js';
import type { Check, FullStatement, Totals } from './full-statement.js';
import { metered, type Meter } from '../venue/client.js';
import { CLOCK_MARGIN_MS, CONDITION, CONDITION_EXCEPT, MATCHED, MATCHED_SO_FAR, judge, roundedShares, type Verdict } from './judge.js';
import { accountsPaying, hidden, neverListed, notRuledOut, searchFor, settleAccount, waitsUntil } from './settle.js';
import { sure } from '@intafaced/feature-kit';

const DAY_MS = 86_400_000;
/** How far a fill's app fee may be from the exact one before it counts as another fee. */
export const FEE_ROUNDING = '0.000002';

/**
 * One reading of the venue's running total for each address. It is numbered before anything is asked: a trade that was stored under a
 * lower number is in it. Each address stands alone: the ones that failed are returned.
 */
export async function takeReadings(ctx: Context, recipients: readonly string[]): Promise<string[]> {
  if (recipients.length === 0) return [];
  const [look] = await ctx.sql<{ no: string }[]>`SELECT nextval('partner_desk.look_no') AS no`;
  const { at: started, latest } = await ctx.venue.stopwatch();
  const totals = await Promise.allSettled(recipients.map((r) => ctx.venue.builderRewards(r)));
  const ended = latest();
  const [over] = await ctx.sql<{ no: string }[]>`SELECT nextval('partner_desk.look_no') AS no`;
  const failed: string[] = [];
  let ownShare: Refusal | null = null;
  for (const [i, recipient] of recipients.entries()) {
    const total = sure(totals[i]);
    if (total.status === 'rejected') {
      ctx.warn(`reading the fee total of ${recipient} failed`, total.reason);
      failed.push(recipient);
      if (total.reason instanceof Refusal && total.reason.code === 'account.too_many_requests') ownShare = total.reason;
    } else
      // The venue has many servers, and an answer without a time can be an old one. The judge allows for that.
      await ctx.sql`INSERT INTO partner_desk.accrual_readings (recipient, read_at, read_started, begun_no, ended_no, builder_rewards)
                    VALUES (${recipient}, ${ended}, ${started}, ${sure(look).no}, ${sure(over).no}, ${formatAmount(total.value)}) ON CONFLICT DO NOTHING`;
  }
  // Whoever has used up their own share is told that, and not that the venue is away.
  if (ownShare) throw ownShare;
  return failed;
}

/** No order is prepared before every address it pays has a starting reading. */
export async function ensureReadings(ctx: Context, recipients: readonly string[]): Promise<void> {
  const have = await ctx.sql<{ recipient: string }[]>`
    SELECT DISTINCT recipient FROM partner_desk.accrual_readings WHERE recipient IN ${ctx.sql([...recipients])}`;
  const known = new Set(have.map((r) => r.recipient));
  const missing = recipients.filter((r) => !known.has(r));
  if ((await takeReadings(ctx, missing)).length > 0)
    throw new Refusal('venue.unavailable', 'The exchange didn’t answer just now. Try again in a few seconds.');
}

/**
 * Addresses whose total should be read now, the longest unread first: a trade that pays them came after their last reading, or an order
 * that pays them waits in the book. That is once in `TOTAL_READ_EVERY_MS`, and ten times as often while a total lacks money. And once
 * after the end of a period that is closed or worked out again, whether anybody trades then or not.
 */
export async function recipientsToRead(ctx: Context): Promise<string[]> {
  const { now } = await ctx.venue.clock();
  const rows = await ctx.sql<{ recipient: string }[]>`
    WITH last AS (
      SELECT DISTINCT ON (recipient) recipient, read_at, read_started, begun_no, builder_rewards FROM partner_desk.accrual_readings ORDER BY recipient, read_at DESC
    ), traded AS (
      SELECT s.recipient, max(f.seen_no) AS seen_no, sum(trunc(s.amount, 6)) AS owed
      FROM partner_desk.fee_shares s JOIN partner_desk.fills f USING (account, filled_ms, coin, tid)
      WHERE s.role = 'recipient' AND s.amount > 0 GROUP BY s.recipient
    ), waiting AS (
      SELECT DISTINCT p.address AS recipient FROM partner_desk.order_intents o
      JOIN partner_desk.desk_split_recipients p ON p.desk_id = o.desk_id AND p.version = o.split_version
      WHERE NOT o.settled AND NOT o.size_unsure AND o.state <> 'prepared'
    ), closing AS (
      SELECT p.address AS recipient, max(c.closes_at) AS closes_at, bool_or(c.anew) AS anew
      FROM (SELECT desk_id, to_ms + CASE WHEN by_hand THEN 0 ELSE ${ctx.env.CLOSE_AFTER_MS}::bigint END AS closes_at, false AS anew
            FROM partner_desk.statements WHERE state = 'closing'
            UNION ALL SELECT desk_id, to_ms + ${ctx.env.CLOSE_AFTER_MS}::bigint, looks = 0 FROM partner_desk.statement_checks WHERE next_at IS NOT NULL) c
      JOIN partner_desk.desk_split_recipients p USING (desk_id) WHERE c.closes_at <= ${now} GROUP BY p.address
    )
    SELECT a.recipient
    FROM (SELECT recipient FROM traded UNION SELECT recipient FROM waiting UNION SELECT recipient FROM closing) a
    LEFT JOIN traded t USING (recipient) LEFT JOIN waiting w USING (recipient) LEFT JOIN closing c USING (recipient) LEFT JOIN last l USING (recipient)
    WHERE l.read_at IS NULL
       OR l.read_at <= ${now - ctx.env.TOTAL_READ_EVERY_MS} AND (w.recipient IS NOT NULL OR c.anew OR coalesce(t.seen_no > l.begun_no, t.recipient IS NOT NULL))
       OR l.read_started < c.closes_at
       OR l.read_at <= ${now - ctx.env.TOTAL_READ_EVERY_MS / 10} AND l.builder_rewards < t.owed
          AND EXISTS (SELECT 1 FROM partner_desk.fee_shares s JOIN partner_desk.fills f USING (account, filled_ms, coin, tid)
                      WHERE s.recipient = a.recipient AND s.role = 'recipient' AND f.filled_ms > ${now - 3 * confirmMs(ctx)})
    ORDER BY l.read_at NULLS FIRST`;
  return rows.map((r) => r.recipient);
}

/** A change in what is left of a total counts when it is still there after twice the time that an answer can be old. */
const confirmMs = (ctx: Context): number => 2 * ctx.env.VENUE_LAG_MS;

async function totalsOf(tx: Tx, { deskId, fromMs, toMs }: { deskId: string; fromMs: number; toMs: number }): Promise<Totals> {
  const [t] = await tx<{ orders: number; volume: string; fees: string; earned: string }[]>`
    SELECT count(DISTINCT f.order_id)::int AS orders,
           trim_scale(coalesce(sum(f.price * f.size), 0))::text AS volume,
           trim_scale(coalesce(sum(f.builder_fee), 0))::text AS fees,
           trim_scale(coalesce(sum((SELECT sum(s.amount) FROM partner_desk.fee_shares s
             WHERE (s.account, s.filled_ms, s.coin, s.tid) = (f.account, f.filled_ms, f.coin, f.tid) AND s.role = 'recipient')), 0))::text AS earned
    FROM partner_desk.fills f JOIN partner_desk.order_intents o ON o.id = f.order_id
    WHERE o.desk_id = ${deskId} AND f.filled_ms >= ${fromMs} AND f.filled_ms < ${toMs}`;
  return { orders: sure(t).orders, volume: sure(t).volume, feeCharged: sure(t).fees, earned: sure(t).earned };
}

/** Everything the judge needs to know about one address. */
async function verdictOn(
  ctx: Context,
  {
    tx,
    deskId,
    address,
    fromMs,
    toMs,
    now,
    byHand,
  }: { tx: Tx; deskId: string; address: string; fromMs: number; toMs: number; now: number; byHand: boolean },
): Promise<{ verdict: Verdict; differences: Check['differences']; elsewhere: IncompleteOrder[]; hiding: HiddenOrder[] }> {
  const readings = await tx<
    { read_at: string; read_started: string; begun_no: string | null; ended_no: string | null; builder_rewards: string }[]
  >`
    SELECT read_at, read_started, begun_no, ended_no, builder_rewards FROM partner_desk.accrual_readings WHERE recipient = ${address} ORDER BY read_at`;
  // The total holds the trades of every desk that pays this address.
  const trades = await tx<
    {
      order_id: string;
      coin: string;
      tid: string;
      filled_ms: string;
      seen_no: string | null;
      sent: string;
      sent_no: string | null;
      here: boolean;
      price: string;
      size: string;
      builder_fee: string;
      fee_tenths_bp: number;
      share: number;
      amount: string;
    }[]
  >`
    SELECT o.id AS order_id, f.coin, f.tid, s.filled_ms, f.seen_no, coalesce(o.submitted_ms, o.prepared_ms) AS sent, o.prepared_no AS sent_no, o.desk_id = ${deskId} AS here,
           f.price, f.size, f.builder_fee, coalesce(o.fee_tenths_bp, d.fee_tenths_bp) AS fee_tenths_bp, s.share, s.amount
    FROM partner_desk.fee_shares s JOIN partner_desk.fills f USING (account, filled_ms, coin, tid)
    JOIN partner_desk.order_intents o ON o.id = f.order_id
    JOIN partner_desk.desk_splits d ON d.desk_id = o.desk_id AND d.version = o.split_version
    WHERE s.recipient = ${address} AND s.role = 'recipient' AND s.amount > 0`;
  // An order whose end or whose trades are not known yet can explain money that came without a trade, and hide money that did not come.
  // A reduce-only order can name a size for good that it never traded, so those are not waited for: they are named as an exception.
  // Neither is one that was never signed: nothing was sent from here. And one whose trades the venue never lists only concerns the time
  // in which they were.
  const [order] = await tx<{ since: string | null }[]>`
    SELECT min(${outFrom(tx, byHand)}) AS since FROM partner_desk.order_intents o
    JOIN partner_desk.desk_split_recipients p ON p.desk_id = o.desk_id AND p.version = o.split_version AND p.address = ${address}
    WHERE NOT ${notRuledOut(ctx, now)} AND ((NOT o.settled AND NOT o.size_unsure AND o.state <> 'prepared' AND (o.signed_body IS NOT NULL OR o.venue_order_id IS NOT NULL)
           AND (o.state IN ('signed', 'sent', 'unconfirmed') OR o.filled_size > (SELECT coalesce(sum(f.size), 0) FROM partner_desk.fills f WHERE f.order_id = o.id))
           AND NOT (${neverListed(tx, now)} AND (o.unlisted_since_ms < ${fromMs} OR o.prepared_ms >= ${toMs})))
       OR (o.state = 'not_placed' AND o.signed_body IS NOT NULL AND coalesce(o.absent_ms, 0) < o.expires_after + ${ctx.env.ORDER_SURE_GONE_MS}))`;
  // Their money can stand in the total without a trade. What does not fit is said all the same, with them as a possible reason.
  const hiding = await tx<HiddenOrder[]>`
    SELECT o.id, o.account, o.coin, o.size, o.prepared_ms AS since, o.desk_id = ${deskId} AS this_desk,
      (SELECT coalesce(max(g.at_ms), o.expires_after) FROM partner_desk.fill_gaps g WHERE g.account = o.account AND g.at_ms >= o.prepared_ms - ${CLOCK_MARGIN_MS}
         AND (o.tif <> 'Ioc' OR g.at_ms <= o.expires_after + ${CLOCK_MARGIN_MS})) + ${CLOCK_MARGIN_MS} AS last
    FROM partner_desk.order_intents o
    JOIN partner_desk.desk_split_recipients p ON p.desk_id = o.desk_id AND p.version = o.split_version AND p.address = ${address}
    WHERE ${notRuledOut(ctx, now)} ORDER BY o.prepared_ms`;
  const incomplete = await tx<IncompleteOrder[]>`
    SELECT ${incompleteOrder(tx, now)}, x.leader = (SELECT leader FROM partner_desk.desks WHERE id = ${deskId}) AS same_leader
    FROM partner_desk.order_intents o JOIN partner_desk.desks x ON x.id = o.desk_id
    JOIN partner_desk.desk_split_recipients p ON p.desk_id = o.desk_id AND p.version = o.split_version AND p.address = ${address}
    WHERE o.size_unsure OR ${neverListed(tx, now)}`;
  const timesOf = (unsure: boolean) =>
    incomplete.filter((o) => o.size_unsure === unsure).map((o) => ({ from: Number(o.since), to: Number(o.last) }));
  const verdict = judge({
    readings: readings.map((r) => ({
      at: Number(r.read_at),
      started: Number(r.read_started),
      begunNo: r.begun_no === null ? null : Number(r.begun_no),
      endedNo: r.ended_no === null ? null : Number(r.ended_no),
      total: parseAmount(r.builder_rewards),
    })),
    trades: trades.map((t, n) => {
      const amount = parseAmount(t.amount);
      return {
        id: String(n),
        filled: Number(t.filled_ms),
        seenNo: t.seen_no === null ? null : Number(t.seen_no),
        sent: Number(t.sent),
        sentNo: t.sent_no === null ? null : Number(t.sent_no),
        here: t.here,
        shares: roundedShares({
          price: parseAmount(t.price),
          size: parseAmount(t.size),
          fee: parseAmount(t.builder_fee),
          feeTenthsBp: t.fee_tenths_bp,
          share: t.share,
          amount,
        }),
      };
    }),
    from: fromMs,
    to: toMs,
    now,
    closesAt: toMs + (byHand ? 0 : ctx.env.CLOSE_AFTER_MS),
    confirmMs: confirmMs(ctx),
    knownUpTo: (await completeUpTo(ctx, { tx, of: { address }, now, byHand })).happened,
    underWay: sure(order).since === null ? null : Number(sure(order).since),
    neverListed: timesOf(false),
    unsure: [...timesOf(true), ...hiding.map((o) => ({ from: Number(o.since), to: Number(o.last) }))],
  });
  if (verdict.contradicted !== null)
    ctx.warn(
      `${address} would have been told ${verdict.contradicted} beside a difference of ${formatAmount(verdict.difference ?? 0n)}. This is a fault of ours.`,
    );
  const differences = verdict.changes.map((c) => ({
    kind: c.kind,
    amount: formatAmount(c.amount),
    after: instant(c.after),
    by: instant(c.by),
    trades: c.trades
      .filter((t) => t.here)
      .map((t) => sure(trades[Number(t.id)]))
      .map((t) => ({
        tradeId: t.tid,
        orderId: t.order_id,
        at: instant(BigInt(t.filled_ms)),
        coin: t.coin,
        amount: formatAmount(parseAmount(t.amount)),
      })),
    tradesOfOtherDesks: c.trades.filter((t) => !t.here).length,
  }));
  const elsewhere = incomplete.filter(
    (o) => o.desk_id !== deskId && verdict.reach.to >= Number(o.since) && verdict.reach.from <= Number(o.last),
  );
  const near = hiding.filter((o) => verdict.reach.to >= Number(o.since) && verdict.reach.from <= Number(o.last));
  return { verdict, differences, elsewhere, hiding: near };
}

/** An order that cannot be ruled out, after its day has waited for it: see `notRuledOut`. */
interface HiddenOrder {
  id: string;
  account: string;
  coin: string;
  size: string;
  since: string;
  /** The latest that a trade of it can be from. */
  last: string;
  this_desk: boolean;
}

/** An order for which the venue names a larger size than its trades add up to, for good as far as we can tell. */
interface IncompleteOrder {
  id: string;
  desk_id: string;
  account: string;
  coin: string;
  venue_size: string;
  listed_size: string;
  since: string;
  /** The latest that its missing trades can be from. */
  last: string;
  size_unsure: boolean;
  same_leader?: boolean;
}
const incompleteOrder = (tx: Tx, now: number) => tx`
  o.id, o.desk_id, o.account, o.coin, o.filled_size::text AS venue_size, o.size_unsure, o.prepared_ms AS since,
  (SELECT coalesce(sum(f.size), 0) FROM partner_desk.fills f WHERE f.order_id = o.id)::text AS listed_size,
  CASE WHEN o.size_unsure THEN coalesce(o.finished_ms, ${now}::bigint) + ${CLOCK_MARGIN_MS} ELSE o.unlisted_since_ms END AS last`;
const inWordsOf = (o: IncompleteOrder) => ({
  orderId: o.id,
  coin: o.coin,
  venueSize: formatAmount(parseAmount(o.venue_size)),
  listedSize: formatAmount(parseAmount(o.listed_size)),
  at: instant(Number(o.since)),
});

/**
 * The earliest that an order `o` can have traded. Where a day is closed by hand there is one exchange with one clock, and it only gets what this
 * service sends it. So there it is the moment it was sent: whatever leaves after the press belongs to the time after the press.
 */
const outFrom = (tx: Tx, byHand: boolean) => (byHand ? tx`coalesce(o.submitted_ms, o.prepared_ms)` : tx`o.prepared_ms`);
/**
 * Prepared, and nothing of an order `o` ever left. On the practice exchange it can't become a trade by any other way, and its signature is stored
 * before it goes out: see `submitOnce`. At a real exchange its owner could send it themselves, so there it counts like every other one.
 */
const neverLeft = (tx: Tx) => tx`(o.signed_body IS NULL AND o.venue_order_id IS NULL AND NOT o.placed_elsewhere)`;

/**
 * Up to when every trade is certainly here, of this desk, or of all desks that pay this address. An account without an order that could
 * still trade has none that is missing. For the others, two looks at the lists have to agree, further apart than an answer can be old:
 * see `noteLook`. `carried` goes by the time that a trade carries, which can be a little early, and `happened` by when it was.
 *
 * Two lists can agree and both not show a trade of an order that was signed and that nobody knows of. So `carried` stays before such an
 * order, until it is cleared up or `notRuledOut`. Comparing the money has a rule of its own for it: see `underWay`.
 *
 * `byHand`: an order that never left is no trade there, and one that left later is none of the time before.
 */
async function completeUpTo(
  ctx: Context,
  { tx, of, now, byHand }: { tx: Tx; of: { deskId: string } | { address: string }; now: number; byHand: boolean },
): Promise<{ carried: number; happened: number }> {
  const whose =
    'deskId' in of
      ? tx`o.desk_id = ${of.deskId}`
      : tx`EXISTS (SELECT 1 FROM partner_desk.desk_split_recipients p WHERE p.desk_id = o.desk_id AND p.version = o.split_version AND p.address = ${of.address})`;
  const out = outFrom(tx, byHand);
  const [open] = await tx<{ carried: string | null; happened: string | null }[]>`
    SELECT min(carried) AS carried, min(happened) AS happened FROM (
      SELECT least(greatest(a.agreed_to_ms, min(${out}) - 1),
                   min(${out}) FILTER (WHERE o.signed_body IS NOT NULL AND o.venue_order_id IS NULL AND o.state IN ('signed', 'sent', 'unconfirmed', 'not_placed')) - 1) AS carried,
             greatest(a.agreed_to_ms + ${CLOCK_MARGIN_MS}, min(${out}) - 1) AS happened
      FROM partner_desk.order_intents o JOIN partner_desk.accounts a USING (account)
      WHERE ${whose} AND NOT ${notRuledOut(ctx, now)} ${byHand ? tx`AND NOT ${neverLeft(tx)}` : tx``} AND ((NOT o.settled AND NOT o.size_unsure AND NOT (${neverListed(tx, now)} AND o.state <> 'open'))
        OR (o.state = 'not_placed' AND o.signed_body IS NOT NULL AND coalesce(o.absent_ms, 0) < o.expires_after + ${ctx.env.ORDER_SURE_GONE_MS}))
      GROUP BY a.account) x`;
  return {
    // The exchange that people practise on is one program of ours. It has no second server that could be behind, and one clock.
    carried: Math.min(byHand ? now : now - ctx.env.VENUE_LAG_MS - CLOCK_MARGIN_MS, Number(sure(open).carried ?? Number.POSITIVE_INFINITY)),
    happened: Number(sure(open).happened ?? Number.POSITIVE_INFINITY),
  };
}

/**
 * Every address that an order of this desk could pay in this period: those of each split in force during it, and those of
 * older splits whose orders could still trade. Not only the newest split's.
 */
async function addressesOf(tx: Tx, { deskId, fromMs, toMs }: { deskId: string; fromMs: number; toMs: number }): Promise<string[]> {
  const rows = await tx<{ address: string }[]>`
    WITH versions AS (
      SELECT version, since, lead(since) OVER (ORDER BY version) AS until
      FROM (SELECT version, coalesce(since_ms, extract(epoch FROM created_at)::bigint * 1000) AS since FROM partner_desk.desk_splits WHERE desk_id = ${deskId}) s
    )
    SELECT p.address FROM partner_desk.desk_split_recipients p
    WHERE p.desk_id = ${deskId} AND (
      p.version IN (SELECT version FROM versions WHERE (since < ${toMs} OR version = 1) AND (until IS NULL OR until >= ${fromMs - CLOCK_MARGIN_MS}))
      OR p.version IN (
        SELECT o.split_version FROM partner_desk.order_intents o
        WHERE o.desk_id = ${deskId} AND o.prepared_ms < ${toMs} AND (
          NOT o.settled OR o.finished_ms >= ${fromMs - CLOCK_MARGIN_MS}
          OR (o.state = 'not_placed' AND o.signed_body IS NOT NULL AND (o.tif <> 'Ioc' OR o.expires_after >= ${fromMs - CLOCK_MARGIN_MS})))))
    GROUP BY p.address ORDER BY max(p.version) DESC, min(p.position)`;
  return rows.map((r) => r.address);
}

type Asked = Pick<FullStatement, 'venue_reached' | 'venue_missed' | 'venue_asked'>;

const minute = (ms: string | null): string => `${instant(Number(ms)).slice(0, 16).replace('T', ' ')} UTC`;
/** Other services look for this text. Keep it as it is, until they read `venue_missed` instead. */
const NOT_ASKED = 'Hyperliquid could not be asked just now. This is what was known before.';
const WORST: readonly StatementResult[] = ['mismatch', 'fee_missing', 'not_checkable', 'pending', 'adds_up', 'matched'];

/** What a leader can do about a difference. */
function nextStep(ctx: Context, v: Verdict, now: number): string | null {
  if (v.changes.every((c) => c.unlisted)) return null;
  const until = Math.max(...v.changes.map((c) => c.by)) + ctx.env.CLOSE_AFTER_MS;
  if (now < until)
    return `Wait until ${instant(until + 59_999).slice(11, 16)} UTC: a trade that Hyperliquid lists late can still explain it. If it still stands here then, download the statement and send it to us.`;
  return v.changes.some((c) => c.kind === 'less')
    ? 'Look at the trades named here, then download the statement and send it to us.'
    : 'If you know who paid this address, nothing is missing. Otherwise download the statement and send it to us.';
}

/** What the result of the whole statement means. The answer for each address stands beside it. */
const MEANING: Record<StatementResult, string> = {
  matched: `${MATCHED} ${CONDITION}`,
  adds_up: MATCHED_SO_FAR,
  not_checkable: 'The total at Hyperliquid could not be compared.',
  fee_missing: 'At least one order reached Hyperliquid without the agreed app fee.',
  mismatch: 'The exchange credited more or less than the trades add up to.',
  pending: 'Not everything is known yet.',
};

async function computeFrom(
  ctx: Context,
  {
    tx,
    now,
    deskId,
    period,
    shownFrom,
    toMs,
    state,
    asked,
    byHand,
  }: {
    tx: Tx;
    now: number;
    deskId: string;
    period: string;
    shownFrom: number;
    toMs: number;
    state: 'open' | 'closed';
    asked: Asked;
    byHand: boolean;
  },
): Promise<Computed & { tooMuch: string[] }> {
  // A trade can carry a time that is a little early. One from before the desk's first day belongs to that day: it has no other.
  const [desk] = await tx<{ created_ms: string }[]>`SELECT created_ms FROM partner_desk.desks WHERE id = ${deskId}`;
  const fromMs = shownFrom <= Number(sure(desk).created_ms) ? 0 : shownFrom;
  const [check] = await tx<
    { stirred: string }[]
  >`SELECT stirred FROM partner_desk.statement_checks WHERE desk_id = ${deskId} AND period = ${period}`;
  const lines = await tx<
    {
      account: string;
      filled_ms: string;
      coin: string;
      tid: string;
      order_id: string;
      split_version: number;
      side: 'buy' | 'sell';
      price: string;
      size: string;
      builder_fee: string;
      shares: { address: string; role: 'recipient' | 'intafaced'; amount: string }[];
    }[]
  >`
    SELECT f.account, f.filled_ms, f.coin, f.tid, f.order_id, o.split_version, f.side, f.price, f.size, f.builder_fee,
      (SELECT jsonb_agg(jsonb_build_object('address', s.recipient, 'role', s.role, 'amount', trim_scale(s.amount)::text) ORDER BY s.role DESC, s.recipient)
       FROM partner_desk.fee_shares s WHERE (s.account, s.filled_ms, s.coin, s.tid) = (f.account, f.filled_ms, f.coin, f.tid)) AS shares
    FROM partner_desk.fills f JOIN partner_desk.order_intents o ON o.id = f.order_id
    WHERE o.desk_id = ${deskId} AND f.filled_ms >= ${fromMs} AND f.filled_ms < ${toMs} ORDER BY f.filled_ms, f.account, f.coin, f.tid`;
  const totals = await totalsOf(tx, { deskId, fromMs, toMs });
  const earned = new Map<string, Amount>((await addressesOf(tx, { deskId, fromMs, toMs })).map((address) => [address, 0n]));
  let intafaced = 0n;
  for (const line of lines)
    for (const s of line.shares) {
      if (s.role === 'intafaced') intafaced += parseAmount(s.amount);
      else earned.set(s.address, (earned.get(s.address) ?? 0n) + parseAmount(s.amount));
    }
  const recipients: FullStatement['recipients'] = [];
  let final = true;
  const tooMuch: string[] = [];
  // What is compared reaches from the reading before this period to the one after it. Every order in that time concerns it.
  let [reachFrom, reachTo] = [fromMs, toMs];
  let except = false;
  const ofOtherDesks: NonNullable<FullStatement['unsureOrdersOfOtherDesks']> = [];
  const hiding = new Map<string, HiddenOrder>();
  for (const [address, amount] of earned) {
    const {
      verdict: v,
      differences,
      elsewhere,
      hiding: near,
    } = await verdictOn(ctx, {
      tx,
      deskId,
      address,
      fromMs,
      toMs,
      now,
      byHand,
    });
    recipients.push({
      address,
      earned: formatAmount(amount),
      check: {
        result: v.result,
        reason:
          v.result === 'mismatch' && near.length > 0 && v.changes.some((c) => c.kind === 'more')
            ? `${v.reason} One possible reason: we could not rule out that an order named here was filled without Hyperliquid showing it.`
            : v.reason,
        from: v.from === null ? null : instant(v.from),
        to: v.to === null ? null : instant(v.to),
        earned: formatAmount(v.earned),
        earnedFromOtherDesks: formatAmount(v.earnedElsewhere),
        creditedByVenue: v.credited === null ? null : formatAmount(v.credited),
        difference: v.difference === null ? null : formatAmount(v.difference),
        differences,
        next: nextStep(ctx, v, now),
        othersPaid: v.othersPaid,
        readings: v.readings,
      },
    });
    final &&= v.final;
    [reachFrom, reachTo] = [Math.min(reachFrom, v.reach.from), Math.max(reachTo, v.reach.to)];
    except ||= v.except;
    // Of an order of somebody else's desk only what concerns this address is said, not who made it.
    for (const o of elsewhere)
      ofOtherDesks.push({ address, account: o.same_leader ? o.account : null, ...inWordsOf(o), orderId: o.same_leader ? o.id : null });
    for (const o of near) hiding.set(o.id, o);
    if (v.tooMuch) tooMuch.push(address);
  }
  const neverShown = tx`(state = 'not_placed' AND NOT excepted AND signed_body IS NOT NULL AND coalesce(absent_ms, 0) < expires_after + ${ctx.env.ORDER_SURE_GONE_MS}
        AND expires_after + ${CLOCK_MARGIN_MS} >= ${fromMs})`;
  const [open] = await tx<
    {
      to_come: number;
      holes: number;
      unsure: number;
      given_up: number;
      given_up_since: string | null;
      hidden: number;
      searched: number;
      hidden_since: string | null;
      hidden_until: string | null;
    }[]
  >`
    SELECT
      count(*) FILTER (WHERE ${neverShown})::int AS given_up,
      min(expires_after) FILTER (WHERE ${neverShown}) AS given_up_since,
      count(*) FILTER (WHERE hides AND NOT excepted)::int AS hidden,
      count(*) FILTER (WHERE ${neverShown} AND NOT hides)::int AS searched,
      min(prepared_ms) FILTER (WHERE hides AND NOT excepted) AS hidden_since,
      max(waits_until) FILTER (WHERE hides AND NOT excepted) AS hidden_until,
      count(*) FILTER (WHERE incomplete AND NOT size_unsure)::int AS to_come,
      count(*) FILTER (WHERE incomplete AND filled_size > listed AND NOT ${neverListed(tx, now)} AND EXISTS (
        SELECT 1 FROM partner_desk.fill_gaps g WHERE g.account = o.account AND g.at_ms >= o.prepared_ms - ${CLOCK_MARGIN_MS}))::int AS holes,
      count(*) FILTER (WHERE size_unsure AND finished_ms >= ${fromMs})::int AS unsure
    FROM (SELECT i.*, ${hidden(ctx)} AS hides, ${notRuledOut(ctx, now)} AS excepted, ${waitsUntil(ctx)} AS waits_until,
            (SELECT coalesce(sum(size), 0) FROM partner_desk.fills f WHERE f.order_id = i.id) AS listed,
            NOT i.settled AND NOT ${notRuledOut(ctx, now)} AND NOT (i.unlisted_since_ms IS NOT NULL AND i.unlisted_since_ms < ${fromMs} AND ${neverListed(tx, now)}) AND (i.state IN ('signed', 'sent') OR (i.state = 'unconfirmed' AND i.signed_body IS NOT NULL)
            OR i.filled_size > (SELECT coalesce(sum(size), 0) FROM partner_desk.fills f WHERE f.order_id = i.id)) AS incomplete
          FROM partner_desk.order_intents i JOIN partner_desk.order_intents o ON o.id = i.id WHERE i.desk_id = ${deskId} AND ${outFrom(tx, byHand)} < ${toMs}) o`;
  const { to_come: toCome, holes, unsure, given_up: givenUp, given_up_since: since } = sure(open);
  // External: the venue rounds an app fee down to 6 decimals. Anything further off is not the fee that was agreed.
  const without = await tx<{ id: string; account: string; volume: string; agreed: string; charged: string }[]>`
    SELECT o.id, o.account, trim_scale(sum(f.price * f.size))::text AS volume,
           trim_scale(round(sum(f.price * f.size * coalesce(o.fee_tenths_bp, s.fee_tenths_bp) / 100000), 6))::text AS agreed, trim_scale(sum(f.builder_fee))::text AS charged
    FROM partner_desk.fills f JOIN partner_desk.order_intents o ON o.id = f.order_id
    JOIN partner_desk.desk_splits s ON s.desk_id = o.desk_id AND s.version = o.split_version
    WHERE o.desk_id = ${deskId} AND f.filled_ms >= ${fromMs} AND f.filled_ms < ${toMs}
    GROUP BY o.id HAVING bool_or(abs(f.price * f.size * coalesce(o.fee_tenths_bp, s.fee_tenths_bp) / 100000 - f.builder_fee) > ${FEE_ROUNDING}::numeric) ORDER BY o.prepared_ms`;
  const results: StatementResult[] = recipients.map((r) => r.check.result);
  if (without.length > 0) results.push('fee_missing');
  const complete = (await completeUpTo(ctx, { tx, of: { deskId }, now, byHand })).carried;
  // While trades are still to come, nothing is called matched, however well the money fits.
  const missing = toCome > 0 || givenUp > 0 || (state === 'closed' && complete < toMs);
  if (missing) results.push('pending');
  const result = WORST.find((r) => results.includes(r)) ?? 'matched';
  // No address says more than the statement can.
  if (missing || result === 'pending')
    for (const { check: c } of recipients)
      if (c.result === 'matched' || c.result === 'adds_up') {
        c.result = 'pending';
        c.reason = missing
          ? 'What was read so far adds up, but trades of this time can still be missing.'
          : 'What was read of this address so far adds up, but another address of this group is not certain yet.';
      }
  // By account, so that whoever reads this can tell whom it concerns, and each order with both sizes.
  const incomplete = (
    await tx<IncompleteOrder[]>`
      SELECT ${incompleteOrder(tx, now)} FROM partner_desk.order_intents o
      WHERE o.desk_id = ${deskId} AND (o.size_unsure OR ${neverListed(tx, now)}) ORDER BY o.account, o.prepared_ms`
  ).filter((o) => reachTo >= Number(o.since) && reachFrom <= Number(o.last));
  const unsureOrders = [...new Set(incomplete.map((o) => o.account))].map((account) => {
    const named = incomplete.filter((o) => o.account === account).map(inWordsOf);
    return { account, orders: named.length, since: sure(named[0]).at, named };
  });
  const warnings: string[] = [];
  if (holes > 0)
    warnings.push(
      `${holes} order(s) are missing trades: more happened in one millisecond than Hyperliquid hands out. This statement is not complete and will not be closed.`,
    );
  if (unsure > 0)
    warnings.push(
      `For ${unsure} reduce-only order(s) Hyperliquid names a larger size than its trades add up to. The trades are what is counted here.`,
    );
  const unlisted = incomplete.filter((o) => !o.size_unsure).length;
  if (unlisted > 0)
    warnings.push(
      `For ${unlisted} order(s) Hyperliquid has not listed all trades for more than a day. They are named here. This statement stays open until it does. Other days are not held up by it.`,
    );
  if (givenUp > 0)
    warnings.push(
      `${givenUp} order(s) were sent, but Hyperliquid has never shown them.${
        sure(open).searched > 0
          ? ` This statement stays open until one more full search has ended that began at least ${Math.round(ctx.env.ORDER_SURE_GONE_MS / 60_000)} minutes after they could last arrive. It has been waiting since ${minute(since)}.`
          : ''
      }`,
    );
  if (sure(open).hidden > 0)
    warnings.push(
      `We could not rule out that ${sure(open).hidden} order(s) were filled without Hyperliquid showing it. This statement has been waiting for them since ${minute(sure(open).hidden_since)}. If nothing turns up, it stops waiting at ${minute(sure(open).hidden_until)} and names them.`,
    );
  if (hiding.size > 0)
    warnings.push(
      `We could not rule out that ${hiding.size} order(s), named here, were filled without Hyperliquid showing it. If one of them turns up later, this statement gets a new version.`,
    );
  if (without.length > 0) warnings.push(`${without.length} order(s) reached Hyperliquid without the agreed app fee.`);
  if (asked.venue_reached === false) warnings.push(NOT_ASKED);
  const view: FullStatement = {
    deskId,
    period,
    from: instant(shownFrom),
    to: instant(toMs),
    state,
    version: 0,
    versions: [],
    result,
    meaning: except ? MEANING[result].replace(CONDITION, CONDITION_EXCEPT) : MEANING[result],
    totals,
    intafaced: formatAmount(intafaced),
    recipients,
    fills: lines.map((f) => ({
      at: instant(BigInt(f.filled_ms)),
      account: f.account,
      orderId: f.order_id,
      splitVersion: f.split_version,
      coin: f.coin,
      side: f.side,
      tradeId: f.tid,
      price: formatAmount(parseAmount(f.price)),
      size: formatAmount(parseAmount(f.size)),
      appFee: formatAmount(parseAmount(f.builder_fee)),
      shares: f.shares,
    })),
    ordersWithFillsToCome: toCome,
    unsureOrders,
    unsureOrdersOfOtherDesks: ofOtherDesks,
    ordersMissingTrades: holes,
    ordersNeverShown: givenUp,
    ordersNotRuledOut: [...hiding.values()].map((o) => ({
      orderId: o.this_desk ? o.id : null,
      account: o.this_desk ? o.account : null,
      coin: o.coin,
      size: formatAmount(parseAmount(o.size)),
      at: instant(Number(o.since)),
    })),
    ordersWithoutAgreedFee: without.map((o) => ({
      orderId: o.id,
      account: o.account,
      volume: o.volume,
      agreedFee: o.agreed,
      chargedFee: o.charged,
    })),
    ...asked,
    venue_read_at: instant(complete),
    warnings,
  };
  return {
    view,
    final: final && toCome === 0 && holes === 0 && givenUp === 0 && complete >= toMs,
    stirred: check === undefined ? null : check.stirred,
    tooMuch,
  };
}

interface Computed {
  readonly view: FullStatement;
  /** Nothing is missing any more, so it can be closed. */
  readonly final: boolean;
  /** How often this period had been stirred by a late trade, at the moment the statement is from. */
  readonly stirred: string | null;
}

/**
 * Works a statement out. Everything in it is read from one and the same state of the database, so a trade that is stored meanwhile is in
 * all of it or in nothing of it: the list, the sums, the comparison and the moment up to which it is complete.
 */
async function compute(
  ctx: Context,
  {
    deskId,
    period,
    fromMs,
    toMs,
    state,
    asked,
    byHand = false,
  }: {
    deskId: string;
    period: string;
    fromMs: number;
    toMs: number;
    state: 'open' | 'closed';
    asked: Asked;
    /** Closed by the leader's hand, in practice: nothing is waited for that only a real exchange needs. All else is the same. */
    byHand?: boolean | undefined;
  },
): Promise<Computed> {
  const { now } = await ctx.venue.clock();
  const { tooMuch, ...computed } = await ctx.sql.begin('ISOLATION LEVEL REPEATABLE READ READ ONLY', (tx) =>
    computeFrom(ctx, { tx, now, deskId, period, shownFrom: fromMs, toMs, state, asked, byHand: byHand && isPractice(ctx) }),
  );
  for (const address of tooMuch) await searchFor(ctx, address, now);
  return computed;
}

const EDGE = /^20\d\d-\d\d-\d\d(T\d\d:\d\d:\d\d(\.\d{3})?Z)?$/;
function edgeOf(value: string | undefined, name: string): number | null {
  if (value === undefined || value === '') return null;
  const ms = EDGE.test(value) ? Date.parse(value.length === 10 ? `${value}T00:00:00.000Z` : value) : Number.NaN;
  if (Number.isNaN(ms) || !instant(ms).startsWith(value.slice(0, 19)))
    throw new Refusal('statement.period_invalid', `"${name}" must be a UTC date (2026-12-01) or a UTC time like 2026-12-01T00:00:00Z.`);
  return ms;
}

const refreshed = new Map<string, { at: number; done: Promise<Reached> }>();

/** Asks the venue for the totals, and then for every trade up to that moment. At most once in a while per desk, and it says which. */
async function refresh(ctx: Context, deskId: string, closes?: number): Promise<Asked> {
  const last = refreshed.get(deskId);
  if (last && performance.now() - last.at < ctx.env.STATEMENT_READ_GAP_MS) return { ...(await last.done), venue_asked: 'stored' };
  const done = refreshNow(ctx, deskId, closes);
  refreshed.set(deskId, { at: performance.now(), done });
  return { ...(await done), venue_asked: 'now' };
}

type Reached = Omit<Asked, 'venue_asked'>;
async function refreshNow(ctx: Context, deskId: string, closes?: number): Promise<Reached> {
  const meter: Meter = { points: 0 };
  if (await metered(meter, () => readAgain(ctx, deskId, closes))) return { venue_reached: true, venue_missed: null };
  return { venue_reached: false, venue_missed: missed(ctx, meter) };
}
/** Somebody else can have asked for us at the same time. Then an answer from just now says that Hyperliquid can be reached. */
const missed = (ctx: Context, { unanswered, turnedAway }: Meter): 'not_reachable' | 'no_room' =>
  !unanswered && (turnedAway || ctx.venue.answersNow) ? 'no_room' : 'not_reachable';

async function readAgain(ctx: Context, deskId: string, closes?: number): Promise<boolean> {
  try {
    const rows = await ctx.sql<
      { address: string }[]
    >`SELECT DISTINCT address FROM partner_desk.desk_split_recipients WHERE desk_id = ${deskId}`;
    const addresses = rows.map((r) => r.address);
    // The trades first: a total can only be compared when those before it are here. Orders of other desks that pay one of the same
    // addresses count too.
    // A period only closes on the lists themselves.
    const lists = new Set(closes === undefined ? [] : await accountsPaying(ctx, addresses, closes));
    const settled = await Promise.allSettled(
      (await accountsPaying(ctx, addresses)).map((account) => settleAccount(ctx, account, lists.has(account))),
    );
    // Every address this desk has ever paid.
    const failed = await takeReadings(ctx, addresses);
    return failed.length === 0 && settled.every((r) => r.status === 'fulfilled');
  } catch (error) {
    ctx.warn(`refreshing desk ${deskId} failed`, error);
    return false;
  }
}

/** One whole UTC day, or one whole calendar month, also the one in which the desk began. Only these are closed and kept. */
function isBookPeriod(fromMs: number, toMs: number): boolean {
  if (fromMs % DAY_MS !== 0) return false;
  const from = new Date(fromMs);
  return toMs - fromMs === DAY_MS || (from.getUTCDate() === 1 && toMs === Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
}

/**
 * The statement for `from` (included) to `to` (not included), inside the life of the desk. A finished day or month is closed:
 * worked out, stored, and never changed. If it turns out wrong, a new version is added. Anything else is worked out when asked.
 */
export async function statement(
  ctx: Context,
  desk: { id: string; created_ms: string },
  query: { from?: string | undefined; to?: string | undefined; version?: string | undefined },
): Promise<FullStatement> {
  // One clock for the whole answer. If it cannot be asked, that is said, and what is known is shown all the same.
  const clockMeter: Meter = { points: 0 };
  const clock = await metered(clockMeter, () => ctx.venue.clock());
  const created = Number(desk.created_ms);
  const firstDay = created - (created % DAY_MS);
  const wantedTo = edgeOf(query.to, 'to');
  const wantedFrom = edgeOf(query.from, 'from');
  const book = wantedFrom !== null && wantedTo !== null && wantedTo > created && isBookPeriod(wantedFrom, wantedTo);
  const fromMs = book ? wantedFrom : Math.max(wantedFrom ?? firstDay, firstDay);
  const until = Math.min(wantedTo ?? Number.POSITIVE_INFINITY, clock.now + 1);
  if (until <= created)
    throw new Refusal('statement.period_invalid', `This group began on ${instant(created).slice(0, 10)}. There is nothing before that.`);
  if (fromMs >= until)
    throw new Refusal(
      'statement.period_invalid',
      '"from" must be before "to", and not in the future. The day named in "to" is not included.',
    );
  // The venue gets time to list the last trades before a period is closed.
  if (book && wantedTo + ctx.env.CLOSE_AFTER_MS < clock.now)
    return close(ctx, {
      deskId: desk.id,
      period: `${instant(fromMs)}/${instant(wantedTo)}`,
      fromMs,
      toMs: wantedTo,
      version: query.version === undefined ? undefined : Number(query.version),
    });
  if (query.version !== undefined) throw new Refusal('statement.version_unknown', 'Only a closed day or month has versions.');
  const asked = await refresh(ctx, desk.id);
  // What was read just now is in the totals and in the comparison, or in neither.
  const [newest] = await ctx.sql<{ at: string | null }[]>`
    SELECT max(f.filled_ms) AS at FROM partner_desk.fills f JOIN partner_desk.order_intents o ON o.id = f.order_id WHERE o.desk_id = ${desk.id}`;
  const after = asked.venue_asked === 'now' && asked.venue_reached ? await ctx.venue.clock() : clock;
  const toMs = Math.min(wantedTo ?? Number.POSITIVE_INFINITY, Math.max(after.now, Number(sure(newest).at ?? 0)) + 1);
  const { view } = await compute(ctx, {
    deskId: desk.id,
    period: `${instant(fromMs)}/${instant(toMs)}`,
    fromMs,
    toMs,
    state: 'open',
    asked: {
      ...asked,
      venue_reached: asked.venue_reached && clock.reached,
      venue_missed: asked.venue_reached && !clock.reached ? missed(ctx, clockMeter) : asked.venue_missed,
    },
  });
  return view;
}

type NewFields =
  | 'venue_reached'
  | 'venue_asked'
  | 'venue_read_at'
  | 'meaning'
  | 'unsureOrders'
  | 'unsureOrdersOfOtherDesks'
  | 'ordersMissingTrades'
  | 'ordersNeverShown'
  | 'ordersNotRuledOut'
  | 'venue_missed';
type StoredBody = Omit<FullStatement, NewFields> & Partial<Pick<FullStatement, NewFields>>;

type Unsure = NonNullable<FullStatement['unsureOrders']>[number];
const namedIn = ({ named }: Partial<Unsure>): Unsure['named'] => named ?? [];

/** For versions that were closed before the result was put into words. */
const meaningThen = (result: StatementResult, isNewer: boolean): string =>
  `This version is from before 24 December 2026.${result === 'matched' ? ` It found that the exchange had credited exactly what the trades add up to. ${CONDITION}` : ''}${isNewer ? ' A newer version stands beside it, and that one counts.' : ''}`;

async function closedVersion(
  ctx: Context,
  { deskId, period, version }: { deskId: string; period: string; version?: number | undefined },
): Promise<FullStatement | null> {
  const rows = await ctx.sql<{ version: number; result: StatementResult; closed_at: Date; body: StoredBody }[]>`
    SELECT version, result, closed_at, body FROM partner_desk.statements
    WHERE desk_id = ${deskId} AND period = ${period} AND state = 'closed' ORDER BY version`;
  const row = version === undefined ? rows.at(-1) : rows.find((r) => r.version === version);
  if (!row) {
    if (version !== undefined) throw new Refusal('statement.version_unknown', 'This statement has no such version.');
    return null;
  }
  return {
    ...row.body,
    // Versions closed before these fields existed do not say.
    venue_reached: row.body.venue_asked === undefined && row.body.venue_reached === true ? null : (row.body.venue_reached ?? null),
    meaning: row.body.meaning ?? meaningThen(row.result, row !== rows.at(-1)),
    // Versions of 24 December 2026 named the accounts only.
    unsureOrders: row.body.unsureOrders?.map((o) => ({ ...o, named: namedIn(o) })) ?? null,
    unsureOrdersOfOtherDesks: row.body.unsureOrdersOfOtherDesks ?? null,
    ordersMissingTrades: row.body.ordersMissingTrades ?? null,
    ordersNeverShown: row.body.ordersNeverShown ?? null,
    ordersNotRuledOut: row.body.ordersNotRuledOut ?? null,
    venue_missed: row.body.venue_missed ?? null,
    venue_asked: row.body.venue_asked ?? null,
    venue_read_at: row.body.venue_read_at ?? null,
    recipients: row.body.recipients.map((r) => ({
      ...r,
      check: {
        ...r.check,
        reason:
          row.body.meaning === undefined && r.check.result === 'matched' && !r.check.reason.includes(CONDITION)
            ? `${r.check.reason} ${CONDITION}`
            : r.check.reason,
        differences: r.check.differences ?? [],
        next: r.check.next ?? null,
        othersPaid: r.check.othersPaid ?? null,
        readings: r.check.readings ?? 0,
      },
    })),
    version: row.version,
    versions: rows.map((r) => ({ version: r.version, result: r.result, closedAt: instant(r.closed_at) })),
  };
}

const RECHECK_FIRST_MS = 600_000;
/** The last reading that a statement is judged by. A trade from before it wakes it up, also when it is dated after its end. */
const reachOf = (view: FullStatement): number =>
  Math.max(...[view.to, ...view.recipients.map((x) => x.check.to ?? view.to)].map(Date.parse));
const RECHECKS = 14;

/** Whether a late trade came for this period since it was worked out. Until the transaction ends, no other one can leave its mark. */
async function stirredSince(
  tx: Tx,
  { deskId, period, stirred }: { deskId: string; period: string; stirred: string | null },
): Promise<boolean> {
  const [now] = await tx<{ stirred: string }[]>`
    SELECT stirred FROM partner_desk.statement_checks WHERE desk_id = ${deskId} AND period = ${period} FOR UPDATE`;
  return now?.stirred !== stirred;
}

/** Both together, so that from now on every late trade leaves its mark. */
async function meanToClose(
  ctx: Context,
  { deskId, period, fromMs, toMs }: { deskId: string; period: string; fromMs: number; toMs: number },
): Promise<void> {
  await ctx.sql.begin(async (tx) => {
    await tx`INSERT INTO partner_desk.statements (desk_id, period, from_ms, to_ms, state) VALUES (${deskId}, ${period}, ${fromMs}, ${toMs}, 'closing') ON CONFLICT DO NOTHING`;
    await tx`INSERT INTO partner_desk.statement_checks (desk_id, period, from_ms, to_ms) VALUES (${deskId}, ${period}, ${fromMs}, ${toMs}) ON CONFLICT DO NOTHING`;
  });
}

/** Can be cut off anywhere and started again: until the last step nothing but the intent is stored. */
async function close(
  ctx: Context,
  {
    deskId,
    period,
    fromMs,
    toMs,
    version,
    byHand,
  }: { deskId: string; period: string; fromMs: number; toMs: number; version?: number | undefined; byHand?: boolean | undefined },
): Promise<FullStatement> {
  const done = await closedVersion(ctx, { deskId, period, version });
  if (done) return done;
  if (!byHand) await meanToClose(ctx, { deskId, period, fromMs, toMs });
  await ctx.stopPoint('statement_started');
  const asked = await refresh(ctx, deskId, toMs);
  const { view, final, stirred } = await compute(ctx, { deskId, period, fromMs, toMs, state: 'closed', asked, byHand });
  await ctx.stopPoint('statement_computed');
  // Not everything is known yet: the period stays open, and the next pass tries again.
  if (!final) return { ...view, state: 'open' };
  const closed = await ctx.sql.begin(async (tx) => {
    // A trade that came meanwhile is not in it. Then it does not close, and the next pass works it out with that trade.
    if (await stirredSince(tx, { deskId, period, stirred })) return false;
    await tx`UPDATE partner_desk.statements SET state = 'closed', result = ${view.result}, body = ${ctx.sql.json(view)}, closed_at = now()
             WHERE desk_id = ${deskId} AND period = ${period} AND state = 'closing'`;
    // Whatever is not a clean match is worked out again for a while. A late trade asks for it at any time.
    await tx`UPDATE partner_desk.statement_checks SET next_at = ${view.result === 'matched' ? null : new Date(Date.now() + RECHECK_FIRST_MS)}, reach_ms = ${reachOf(view)}
             WHERE desk_id = ${deskId} AND period = ${period}`;
    return true;
  });
  if (!closed) return { ...view, state: 'open' };
  return sure(await closedVersion(ctx, { deskId, period }));
}

const differencesIn = ({ differences }: Partial<Check>): unknown => differences?.map((d) => [d.kind, d.amount]) ?? 'before';

/**
 * What a reader of the statement would call its content. The compared window may move without any of this changing. Field by
 * field: the database gives an object back with its fields in another order.
 */
const contentOf = (
  v: Pick<FullStatement, 'result' | 'totals' | 'intafaced' | 'recipients' | 'fills' | 'ordersWithoutAgreedFee'> &
    Partial<Pick<FullStatement, 'unsureOrders' | 'unsureOrdersOfOtherDesks' | 'ordersNotRuledOut'>>,
): string =>
  JSON.stringify([
    v.result,
    [v.totals.orders, v.totals.volume, v.totals.feeCharged, v.totals.earned],
    v.intafaced,
    v.recipients.map((r) => [
      r.address,
      r.earned,
      r.check.result,
      // Versions from before 24 December 2026 have no list of differences: "matched" meant something else then.
      differencesIn(r.check),
    ]),
    v.fills.map((f) => [f.at, f.coin, f.tradeId, f.shares.map((x) => [x.address, x.amount])]),
    v.ordersWithoutAgreedFee.map((o) => [o.orderId, o.agreedFee, o.chargedFee]),
    // Whoever reads this holds these accounts back. Old versions do not say.
    (v.unsureOrders ?? []).map((o) => [o.account, o.orders]),
    (v.unsureOrdersOfOtherDesks ?? []).length,
    (v.ordersNotRuledOut ?? []).length,
  ]);

/** Works a closed statement out again. If it was wrong, the right one becomes a new version beside it. */
async function recheck(
  ctx: Context,
  row: { desk_id: string; period: string; from_ms: string; to_ms: string; looks: number; by_hand: boolean },
): Promise<void> {
  // It asks nothing itself: it works with what the service has read since, and the new version says so.
  const { view, final, stirred } = await compute(ctx, {
    deskId: row.desk_id,
    period: row.period,
    fromMs: Number(row.from_ms),
    toMs: Number(row.to_ms),
    state: 'closed',
    asked: {
      venue_reached: null,
      venue_missed: null,
      venue_asked: 'not_asked',
    },
    byHand: row.by_hand,
  });
  const wait = final ? RECHECK_FIRST_MS * 2 ** Math.min(row.looks, 7) : Math.min(RECHECK_FIRST_MS, ctx.env.TOTAL_READ_EVERY_MS);
  const again = !final || (view.result !== 'matched' && row.looks < RECHECKS);
  await ctx.sql.begin(async (tx) => {
    // A trade that came meanwhile has already asked for the next look. That stays, and this one counts for nothing.
    if (await stirredSince(tx, { deskId: row.desk_id, period: row.period, stirred })) return;
    const [last] = await tx<{ version: number; body: FullStatement }[]>`
      SELECT version, body FROM partner_desk.statements
      WHERE desk_id = ${row.desk_id} AND period = ${row.period} AND state = 'closed' ORDER BY version DESC LIMIT 1`;
    if (final && last && contentOf(last.body) !== contentOf(view))
      await tx`INSERT INTO partner_desk.statements (desk_id, period, version, from_ms, to_ms, state, result, body, closed_at, by_hand)
               VALUES (${row.desk_id}, ${row.period}, ${last.version + 1}, ${row.from_ms}, ${row.to_ms}, 'closed', ${view.result}, ${ctx.sql.json(view)}, now(), ${row.by_hand})
               ON CONFLICT DO NOTHING`;
    await tx`UPDATE partner_desk.statement_checks SET next_at = ${again ? new Date(Date.now() + wait) : null}, looks = looks + ${final ? 1 : 0},
               reach_ms = ${final ? tx`${reachOf(view)}` : tx`reach_ms`}
             WHERE desk_id = ${row.desk_id} AND period = ${row.period}`;
  });
}

const statementWaits = new Map<Context, Waits>();

const lastLook = new WeakMap<Context, number>();
/** As many as one pass begins. The rest have their turn in the next ones, so that midnight does not ask for every desk at once. */
const BEGIN_AT_ONCE = 3;
/** The whole days with trades that were over by then and that nobody has begun to close. Of one desk: also those that are being closed. */
const daysNotClosed = (ctx: Context, { over, deskId }: { over: number; deskId?: string }) => ctx.sql<
  { desk_id: string; from_ms: string }[]
>`
    SELECT desk_id, from_ms::text FROM (
      SELECT DISTINCT o.desk_id, greatest(f.filled_ms, d.created_ms) / ${DAY_MS}::bigint * ${DAY_MS}::bigint AS from_ms
      FROM partner_desk.fills f JOIN partner_desk.order_intents o ON o.id = f.order_id JOIN partner_desk.desks d ON d.id = o.desk_id
      ${deskId === undefined ? ctx.sql`` : ctx.sql`WHERE d.id = ${deskId}`}
    ) t
    WHERE from_ms + ${DAY_MS} < ${over}
      AND NOT EXISTS (SELECT 1 FROM partner_desk.statements s WHERE s.desk_id = t.desk_id AND s.from_ms = t.from_ms AND s.to_ms = t.from_ms + ${DAY_MS}
        ${deskId === undefined ? ctx.sql`` : ctx.sql`AND s.state = 'closed'`})
    ORDER BY from_ms, desk_id LIMIT ${BEGIN_AT_ONCE}`;

/**
 * Every day with trades closes by itself, whether its leader looks or not: what they are told of their pay and of their members comes from
 * closed days alone. Here only the intent is stored, and `finishClosing` does the work.
 */
async function beginClosing(ctx: Context): Promise<void> {
  const passed = performance.now() - (lastLook.get(ctx) ?? Number.NEGATIVE_INFINITY);
  if (passed < Math.min(ctx.env.TOTAL_READ_EVERY_MS, 60_000)) return;
  const { now } = await ctx.venue.clock();
  const days = await daysNotClosed(ctx, { over: now - ctx.env.CLOSE_AFTER_MS });
  for (const { desk_id: deskId, from_ms } of days) {
    const [fromMs, toMs] = [Number(from_ms), Number(from_ms) + DAY_MS];
    await meanToClose(ctx, { deskId, period: `${instant(fromMs)}/${instant(toMs)}`, fromMs, toMs });
  }
  if (days.length < BEGIN_AT_ONCE) lastLook.set(ctx, performance.now());
}

/** Each statement stands alone: one that fails, or has to wait, comes back later and holds up no other. */
export async function finishClosing(ctx: Context): Promise<void> {
  await beginClosing(ctx);
  const waits = statementWaits.get(ctx) ?? new Waits(ctx.env.SYNC_EVERY_MS, 600_000);
  statementWaits.set(ctx, waits);
  const closing = await ctx.sql<{ desk_id: string; period: string; from_ms: string; to_ms: string; by_hand: boolean }[]>`
    SELECT desk_id, period, from_ms, to_ms, by_hand FROM partner_desk.statements WHERE state = 'closing' ORDER BY started_at`;
  for (const r of closing) {
    const key = `${r.desk_id} ${r.period}`;
    // Somebody sits in front of one that was closed by hand, so it has its turn in every pass.
    if (!r.by_hand && !waits.due(key)) continue;
    waits.longer(key);
    try {
      const { state } = await close(ctx, {
        deskId: r.desk_id,
        period: r.period,
        fromMs: Number(r.from_ms),
        toMs: Number(r.to_ms),
        byHand: r.by_hand,
      });
      if (state === 'closed') waits.clear(key);
    } catch (error) {
      ctx.warn(`closing ${key} failed`, error);
    }
  }
  const due = await ctx.sql<{ desk_id: string; period: string; from_ms: string; to_ms: string; looks: number; by_hand: boolean }[]>`
    SELECT desk_id, period, from_ms, to_ms, looks,
      (SELECT bool_or(s.by_hand) FROM partner_desk.statements s WHERE s.desk_id = c.desk_id AND s.period = c.period) AS by_hand
    FROM partner_desk.statement_checks c WHERE next_at <= now()
      AND EXISTS (SELECT 1 FROM partner_desk.statements s WHERE s.desk_id = c.desk_id AND s.period = c.period AND s.state = 'closed')
    ORDER BY next_at LIMIT 50`;
  for (const r of due) {
    // Moved on first, so one that always fails does not come round every pass.
    await ctx.sql`UPDATE partner_desk.statement_checks SET next_at = now() + interval '10 minutes' WHERE desk_id = ${r.desk_id} AND period = ${r.period}`;
    await recheck(ctx, r).catch((error: unknown) => ctx.warn(`working ${r.desk_id} ${r.period} out again failed`, error));
  }
}

const isPractice = (ctx: Context): boolean => ctx.env.PARTNER_DESK_PRACTICE === 'on';

/** How the leader's own close of this day stands. Null: they have not asked for it. */
export async function closeOfDay(ctx: Context, deskId: string, dayMs: number): Promise<{ upTo: number; isClosed: boolean } | null> {
  const [row] = await ctx.sql<{ to_ms: string; state: string }[]>`
    SELECT to_ms, state FROM partner_desk.statements
    WHERE desk_id = ${deskId} AND from_ms = ${dayMs} AND to_ms % ${DAY_MS}::bigint <> 0 ORDER BY version DESC LIMIT 1`;
  return row ? { upTo: Number(row.to_ms), isClosed: row.state === 'closed' } : null;
}

/** What the leader closed by hand of this day: the whole of it, or else the part up to their press. Null: nothing yet. */
export async function closedByHand(
  ctx: Context,
  { deskId, dayMs, version }: { deskId: string; dayMs: number; version?: number | undefined },
): Promise<FullStatement | null> {
  const [row] = await ctx.sql<{ period: string }[]>`
    SELECT period FROM partner_desk.statements
    WHERE desk_id = ${deskId} AND from_ms = ${dayMs} AND by_hand AND state = 'closed' AND to_ms - from_ms <= ${DAY_MS}
    ORDER BY to_ms DESC LIMIT 1`;
  return row ? closedVersion(ctx, { deskId, period: row.period, version }) : null;
}

/** The day that a close by hand is about: one with trades that is over and still waits for its hour comes before today. */
export async function nextByHand(ctx: Context, deskId: string, now: number): Promise<number> {
  const [waiting] = await daysNotClosed(ctx, { over: now, deskId });
  return waiting ? Number(waiting.from_ms) : now - (now % DAY_MS);
}

/**
 * In practice alone: closes now what would close at night, by the same count, so that somebody who tries it sees the pay arrive. A day that is
 * over and still waits for its hour comes first, whole. Otherwise it is today up to this moment, once for each desk and UTC day; what is
 * traded after that is counted when the whole day closes, and that statement takes the place of this one. `tell` runs together with the
 * intent, so what the leader is told of their members is from the same moment.
 *
 * Asked again, it goes on with the one that was asked for. It never says that nobody has traded: whoever asks every second would learn
 * the second of the first trade.
 */
export async function closeByHand(
  ctx: Context,
  deskId: string,
  tell: (tx: Tx, now: number) => Promise<unknown>,
): Promise<{ dayMs: number; toMs: number; closed: FullStatement | null }> {
  if (!isPractice(ctx))
    throw new Refusal(
      'statement.closes_by_itself',
      'A day closes by itself, about an hour after midnight UTC. It can be closed by hand only where the money isn’t real.',
    );
  const now = await ctx.venue.time();
  const fromMs = await nextByHand(ctx, deskId, now);
  const waiting = fromMs + DAY_MS <= now;
  const wanted = waiting ? fromMs + DAY_MS : Math.max(now, fromMs + 1);
  await ctx.sql.begin(async (tx) => {
    const period = `${instant(fromMs)}/${instant(wanted)}`;
    const [begun] = waiting
      ? await tx`INSERT INTO partner_desk.statements (desk_id, period, from_ms, to_ms, state, by_hand) VALUES (${deskId}, ${period}, ${fromMs}, ${wanted}, 'closing', true)
                 ON CONFLICT (desk_id, period, version) DO UPDATE SET by_hand = true WHERE statements.state = 'closing' RETURNING period`
      : await tx`INSERT INTO partner_desk.statements (desk_id, period, from_ms, to_ms, state, by_hand) VALUES (${deskId}, ${period}, ${fromMs}, ${wanted}, 'closing', true)
                 ON CONFLICT DO NOTHING RETURNING period`;
    if (!begun) return;
    await tx`INSERT INTO partner_desk.statement_checks (desk_id, period, from_ms, to_ms) VALUES (${deskId}, ${period}, ${fromMs}, ${wanted}) ON CONFLICT DO NOTHING`;
    await tell(tx, now);
  });
  const toMs = waiting ? wanted : sure(await closeOfDay(ctx, deskId, fromMs)).upTo;
  // What was asked just before the press is from before it.
  refreshed.delete(deskId);
  const full = await close(ctx, { deskId, period: `${instant(fromMs)}/${instant(toMs)}`, fromMs, toMs, byHand: true });
  return { dayMs: fromMs, toMs, closed: full.state === 'closed' ? full : null };
}

/** A full search for an order that nobody knows of takes at most this long, as a rule. */
const SEARCH_TAKES_MS = 240_000;
/**
 * Whether a close by hand up to `toMs` still waits for an order that went out before it and that the exchange has not answered about, and by when
 * it is certain what became of it. That comes from the moment of the press and from our own waits, never from the order: its minute is nobody's
 * business. An order of another group counts when it pays one of the same addresses, because the exchange only names one sum for each address.
 */
export async function certainBy(ctx: Context, deskId: string, toMs: number): Promise<number | null> {
  const { now } = await ctx.venue.clock();
  const [order] = await ctx.sql`
    SELECT 1 FROM partner_desk.order_intents o
    WHERE NOT ${neverLeft(ctx.sql)} AND ${outFrom(ctx.sql, true)} < ${toMs} AND NOT ${notRuledOut(ctx, now)}
      AND EXISTS (SELECT 1 FROM partner_desk.desk_split_recipients p JOIN partner_desk.desk_split_recipients d USING (address)
                  WHERE p.desk_id = o.desk_id AND p.version = o.split_version AND d.desk_id = ${deskId})
      AND (o.state IN ('signed', 'sent', 'unconfirmed')
        OR (NOT o.settled AND NOT o.size_unsure AND o.filled_size > (SELECT coalesce(sum(f.size), 0) FROM partner_desk.fills f WHERE f.order_id = o.id))
        OR (o.state = 'not_placed' AND o.signed_body IS NOT NULL AND coalesce(o.absent_ms, 0) < o.expires_after + ${ctx.env.ORDER_SURE_GONE_MS}))
    LIMIT 1`;
  return order ? toMs + ctx.env.ORDER_TTL_MS + ctx.env.ORDER_SURE_GONE_MS + SEARCH_TAKES_MS : null;
}
