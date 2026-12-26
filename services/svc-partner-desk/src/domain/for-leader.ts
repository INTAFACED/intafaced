import { abs, formatAmount, parseAmount, sum, type Amount } from '@intafaced/money-math';
import type { DeskView, StatementView } from '@intafaced/partner-desk-contract';
import { sure } from '@intafaced/feature-kit';
import { instant, type Context, type Tx } from '../context.js';
import { Refusal } from '../errors.js';
import type { Check, FullStatement } from './full-statement.js';
import { CONDITION, MATCHED } from './judge.js';
import { closeByHand, closeOfDay, closedByHand, nextByHand, statement } from './statement.js';

/**
 * Everything a leader is told about their desk, and the only place where it is made. The rule: their own pay to the last decimal for each closed
 * day, and of the members only a number, how far they are, and about how much they brought. A member's address, a single trade or order, its
 * market, its minute, its size and the number of somebody's trades never leave the service here, in no answer and in no sentence.
 *
 * Hyperliquid publishes every approval and every trade that pays our app fee, with its wallet and its second. So nothing here may move in such
 * a second: what members did is told by the hour or by the day. All the same it can't promise that nobody finds a wallet, and says so.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/**
 * With fewer members who traded today, even a rounded figure says what one of them just did. They are counted by the wallet they joined with:
 * a second account of the same person is nobody else.
 */
const ENOUGH_MEMBERS = 5;
const WHEN_IT_CLOSES = 'Counted when the day closes, about an hour after midnight UTC.';
const NOTHING_YET = { about: null, until: null, words: WHEN_IT_CLOSES };

/** Two digits that count, cut and never rounded up: 1290 is "about 1200", 107.75 is "about 100", and 0.03751 is "about 0.037". */
export function about(amount: Amount): string {
  const unit = 10n ** BigInt(Math.max(0, String(abs(amount)).length - 2));
  return formatAmount(amount - (amount % unit));
}

type Desk = { id: string; created_ms: string };
/** When a version closed, without its minute: that one says when something turned up. */
const hourOf = (at: string): string => instant(Math.floor(Date.parse(at) / HOUR_MS) * HOUR_MS);
const midnight = (ms: number): number => ms - (ms % DAY_MS);
/** As in the statement: a trade that is stamped before the desk's first day belongs to that day. */
const since = (desk: Desk, from: number): number => (from <= Number(desk.created_ms) ? 0 : from);

const todays = new WeakMap<Context, Map<string, { until: number; about: string | null }>>();
/** Up to the last full hour, and the same for the whole hour after it: nobody can watch it move with a trade. */
async function todayOf(ctx: Context, desk: Desk, now: number): Promise<DeskView['earned']['today']> {
  const known = todays.get(ctx) ?? new Map<string, { until: number; about: string | null }>();
  todays.set(ctx, known);
  const until = now - (now % HOUR_MS);
  let seen = known.get(desk.id);
  if (seen?.until !== until) {
    const [row] = await ctx.sql<{ members: number; earned: string }[]>`
      SELECT count(DISTINCT m.account)::int AS members, coalesce(sum(s.amount), 0)::text AS earned
      FROM partner_desk.fills f JOIN partner_desk.order_intents o ON o.id = f.order_id JOIN partner_desk.members m ON m.id = o.member_id
      JOIN partner_desk.fee_shares s ON (s.account, s.filled_ms, s.coin, s.tid) = (f.account, f.filled_ms, f.coin, f.tid)
      WHERE o.desk_id = ${desk.id} AND s.role = 'recipient' AND f.filled_ms >= ${since(desk, midnight(now))} AND f.filled_ms < ${until}`;
    seen = { until, about: sure(row).members >= ENOUGH_MEMBERS ? about(parseAmount(sure(row).earned)) : null };
    known.set(desk.id, seen);
  }
  return seen.about === null
    ? NOTHING_YET
    : {
        about: seen.about,
        until: instant(seen.until),
        words: `Rounded, up to ${instant(seen.until).slice(11, 16)} UTC. ${WHEN_IT_CLOSES}`,
      };
}

/** The closed days, each with what the leader earned in its newest version. Of a day closed by hand it is that part, until the whole day is closed. */
async function closedDays(ctx: Context, deskId: string): Promise<{ from: number; earned: Amount }[]> {
  const rows = await ctx.sql<{ from_ms: string; earned: string }[]>`
    SELECT DISTINCT ON (from_ms) from_ms, body -> 'totals' ->> 'earned' AS earned FROM partner_desk.statements
    WHERE desk_id = ${deskId} AND state = 'closed' AND to_ms - from_ms <= ${DAY_MS} ORDER BY from_ms, to_ms DESC, version DESC`;
  return rows.map((r) => ({ from: Number(r.from_ms), earned: parseAmount(r.earned) }));
}

export async function earnedFor(ctx: Context, desk: Desk, now: number): Promise<DeskView['earned']> {
  const days = await closedDays(ctx, desk.id);
  const day = new Date(now);
  const month = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1);
  const last = days.at(-1);
  // Closed by hand, today stands among the days already. Its hours would tell it twice, and what came between that press and the next hour.
  const isClosed = (await closeOfDay(ctx, desk.id, midnight(now))) !== null;
  return {
    today: isClosed ? NOTHING_YET : await todayOf(ctx, desk, now),
    month: formatAmount(sum(days.filter((d) => d.from >= month).map((d) => d.earned))),
    total: formatAmount(sum(days.map((d) => d.earned))),
    closedDays: days.length,
    lastClosedDay: last ? instant(last.from).slice(0, 10) : null,
  };
}

const asItStands = (tx: Tx, hour: number) => tx`
  told_hour_ms = ${hour}, told_here = m.left_at IS NULL,
  told_signed = m.left_at IS NULL AND m.accepted_version = (SELECT max(version) FROM partner_desk.desk_splits s WHERE s.desk_id = m.desk_id)
    AND CASE WHEN m.venue_max_read_ms IS NULL THEN m.told_signed ELSE m.venue_max_tenths_bp IS NOT DISTINCT FROM m.agreed_max_tenths_bp END`;

/**
 * Keeps for each full hour what the leader is told of the members until the next one. The service does this by itself: taken when somebody
 * looks, two looks just before and just after the hour would show what happened in the seconds between them. While it is not known whether
 * Hyperliquid still holds the fee, what was told before stays.
 */
export async function keepTheHour(ctx: Context, now: number): Promise<void> {
  const hour = now - (now % HOUR_MS);
  await ctx.sql`
    UPDATE partner_desk.members m SET ${asItStands(ctx.sql, hour)}
    WHERE m.told_hour_ms IS DISTINCT FROM ${hour} AND (m.left_at IS NULL OR m.told_here OR m.told_hour_ms IS NULL) AND extract(epoch FROM m.joined_at) * 1000 < ${hour}`;
}

/** In practice alone, see `closeByHand`: the day so far with its exact pay, and the members as they stand at the same moment. */
export async function closeToday(ctx: Context, desk: Desk): Promise<StatementView> {
  const { dayMs, closed } = await closeByHand(
    ctx,
    desk.id,
    (tx, now) => tx`UPDATE partner_desk.members m SET ${asItStands(tx, now - (now % HOUR_MS))} WHERE m.desk_id = ${desk.id}`,
  );
  return closed ? closedFor(closed) : openFor(desk.id, { from: dayMs, to: dayMs + DAY_MS }, BEING_CLOSED);
}
const BEING_CLOSED = 'It is being closed. A trade that is still on its way is waited for, and then the exact amount stands here.';

/** How the leader's own close of today stands. Null where a day only closes by itself. */
export async function closeOfToday(ctx: Context, deskId: string, now: number): Promise<DeskView['closeToday']> {
  if (ctx.env.PARTNER_DESK_PRACTICE !== 'on') return null;
  const today = await closeOfDay(ctx, deskId, midnight(now));
  const next = instant(await nextByHand(ctx, deskId, now)).slice(0, 10);
  return today === null
    ? { state: 'ready', upTo: null, next }
    : { state: today.isClosed ? 'closed' : 'closing', upTo: instant(today.upTo), next };
}

/** One line for each person, also when they left and came back. Their number goes by who came first. */
export async function membersFor(ctx: Context, desk: Desk): Promise<Pick<DeskView, 'members' | 'group' | 'joinedFrom'>> {
  const rows = await ctx.sql<{ here: boolean; signed: boolean; brought: string; trades: boolean }[]>`
    SELECT bool_or(m.told_here) AS here, bool_or(m.told_here AND m.told_signed) AS signed,
      coalesce(max(b.brought), 0)::text AS brought, coalesce(max(b.trades), 0) > 0 AS trades
    FROM partner_desk.members m LEFT JOIN (
      SELECT p.account, sum(s.amount) AS brought, count(*) AS trades
      FROM partner_desk.fills f JOIN partner_desk.order_intents o ON o.id = f.order_id JOIN partner_desk.members p ON p.id = o.member_id
      JOIN partner_desk.fee_shares s ON (s.account, s.filled_ms, s.coin, s.tid) = (f.account, f.filled_ms, f.coin, f.tid)
      WHERE o.desk_id = ${desk.id} AND s.role = 'recipient' AND EXISTS (
        SELECT 1 FROM partner_desk.statements d WHERE d.desk_id = ${desk.id} AND d.state = 'closed' AND d.to_ms - d.from_ms <= ${DAY_MS}
          AND f.filled_ms < d.to_ms AND (f.filled_ms >= d.from_ms OR d.from_ms <= ${desk.created_ms}))
      GROUP BY p.account
    ) b USING (account)
    WHERE m.desk_id = ${desk.id} AND m.told_hour_ms IS NOT NULL GROUP BY account ORDER BY min(m.joined_at), account`;
  const members = rows.map((r, n) => ({
    member: n + 1,
    here: r.here,
    feeSigned: r.signed,
    trades: r.trades,
    broughtAbout: about(parseAmount(r.brought)),
  }));
  const here = members.filter((m) => m.here);
  // By the post they first came by. Somebody who joined since the last full hour is not in it yet, as they are not among the members.
  const joinedFrom = await ctx.sql<{ trade: string | null; joined: number }[]>`
    SELECT came_by AS trade, count(*)::int AS joined
    FROM (SELECT DISTINCT ON (account) account, came_by FROM partner_desk.members
          WHERE desk_id = ${desk.id} AND told_hour_ms IS NOT NULL ORDER BY account, joined_at) m
    GROUP BY came_by ORDER BY joined DESC, came_by`;
  return {
    members,
    joinedFrom: [...joinedFrom],
    group: { members: here.length, feeSigned: here.filter((m) => m.feeSigned).length, trading: here.filter((m) => m.trades).length },
  };
}

const usdc = (amount: string): string => `${formatAmount(abs(parseAmount(amount)))} USDC`;
const aboutOf = (amount: string): string => about(parseAmount(amount));

/** What the outcome means. The service's own sentences name times and orders, so none of them is passed on. */
function wordsFor(full: FullStatement, result: StatementView['result'], difference: string | null): string {
  if (result === 'matched') {
    const named = (full.unsureOrders ?? []).length + (full.unsureOrdersOfOtherDesks ?? []).length + (full.ordersNotRuledOut ?? []).length;
    return named === 0
      ? `${MATCHED} ${CONDITION}`
      : `${MATCHED} ${CONDITION} One exception: we could not rule out that something was traded that Hyperliquid does not show in full. If it turns up, this gets a new version.`;
  }
  if (result === 'fee_missing') return 'Something reached Hyperliquid without the agreed app fee, so less came in than was agreed.';
  if (result === 'mismatch') {
    if (difference === null || parseAmount(difference) === 0n) return 'The exchange credited more or less than the trades add up to.';
    return `The exchange credited ${usdc(difference)} ${parseAmount(difference) > 0n ? 'more' : 'less'} than the trades add up to.`;
  }
  return "Hyperliquid's own total could not be compared for this time. What you earned is what the trades add up to.";
}

function nextFor({ result, difference }: Check): string | null {
  if (result !== 'mismatch') return null;
  return difference !== null && parseAmount(difference) > 0n
    ? 'If you know who paid this address, nothing is missing. Otherwise download the statement and send it to us.'
    : 'Download the statement and send it to us.';
}

/**
 * The outcome of a closed statement. Written out field by field, so that something new in the full one stays here until somebody decides.
 * The sums of an older version are cut to two digits: beside the newest one, exact ones would name the amount that came late, and that can
 * be one member's single trade.
 */
export function closedFor(full: FullStatement): StatementView {
  const isOld = full.versions.some((v) => v.version > full.version);
  const told = (amount: string): string => (isOld ? aboutOf(amount) : amount);
  const part =
    Date.parse(full.to) % DAY_MS === 0
      ? ''
      : 'This is the day up to the moment you closed it. What was traded after that is counted when the whole day closes. ';
  const before = isOld
    ? `This is version ${full.version}, with rounded sums. A newer one holds. `
    : full.version > 1
      ? `Version ${full.version}: something turned up at Hyperliquid after this had closed, and it is in these sums now. `
      : '';
  return {
    deskId: full.deskId,
    period: full.period,
    from: full.from,
    to: full.to,
    state: 'closed',
    version: full.version,
    versions: full.versions.map(({ version, result, closedAt }) => ({ version, result, closedAt: hourOf(closedAt) })),
    result: full.result,
    words: `${part}${before}${wordsFor(full, full.result, null)}`,
    earned: told(full.totals.earned),
    recipients: full.recipients.map(({ address, earned, check }) => ({
      address,
      earned: told(earned),
      // Not the venue's own sum: that goes from one reading to another, and can hold a few minutes of the next day.
      credited: check.difference === null ? null : told(formatAmount(parseAmount(earned) + parseAmount(check.difference))),
      difference: check.difference === null ? null : told(check.difference),
      result: check.result,
      words: wordsFor(full, check.result, check.difference === null ? null : told(check.difference)),
      next: nextFor(check),
    })),
  };
}

/** No number, and no hint of one: whoever could ask for it again and again would see each trade come in. */
const openFor = (deskId: string, { from, to }: { from: number; to: number }, words: string): StatementView => ({
  deskId,
  period: `${instant(from)}/${instant(to)}`,
  from: instant(from),
  to: instant(to),
  state: 'open',
  version: 0,
  versions: [],
  result: null,
  words,
  earned: null,
  recipients: [],
});

const DATE = /^20\d\d-\d\d-\d\d$/;
function dayOf(value: string | undefined, name: string): number | null {
  if (value === undefined || value === '') return null;
  const ms = DATE.test(value) ? Date.parse(`${value}T00:00:00.000Z`) : Number.NaN;
  if (Number.isNaN(ms) || instant(ms).slice(0, 10) !== value)
    throw new Refusal('statement.period_invalid', `"${name}" must be a UTC date like 2026-12-01.`);
  return ms;
}

/** One whole day or one whole month. With any other piece of time a leader could cut a day down to a single trade. */
function periodOf(query: { from?: string | undefined; to?: string | undefined }, desk: Desk, now: number): { from: number; to: number } {
  const firstDay = midnight(Number(desk.created_ms));
  const [from, to] = [dayOf(query.from, 'from'), dayOf(query.to, 'to')];
  if (from === null && to === null) {
    const day = Math.max(midnight(now) - DAY_MS, firstDay);
    return { from: day, to: day + DAY_MS };
  }
  if (from === null || to === null)
    throw new Refusal('statement.period_invalid', 'Name both "from" and "to". The day named in "to" is not included.');
  const day = new Date(from);
  const isMonth = day.getUTCDate() === 1 && to === Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1);
  if (to - from !== DAY_MS && !isMonth)
    throw new Refusal(
      'statement.period_invalid',
      'Ask for one whole day or one whole calendar month. The day named in "to" is not included.',
    );
  if (to <= Number(desk.created_ms))
    throw new Refusal('statement.period_invalid', `This group began on ${instant(firstDay).slice(0, 10)}. There is nothing before that.`);
  if (from > now) throw new Refusal('statement.period_invalid', 'That time has not come yet.');
  return { from, to };
}

export async function statementFor(
  ctx: Context,
  desk: Desk,
  query: { from?: string | undefined; to?: string | undefined; version?: string | undefined },
): Promise<StatementView> {
  const { now } = await ctx.venue.clock();
  const period = periodOf(query, desk, now);
  const isDay = period.to - period.from === DAY_MS;
  const byHand = async (version?: number) => (isDay ? closedByHand(ctx, { deskId: desk.id, dayMs: period.from, version }) : null);
  // Nothing is worked out or asked for a time that cannot close yet.
  if (period.to + ctx.env.CLOSE_AFTER_MS >= now) {
    const soFar = await byHand(query.version === undefined ? undefined : Number(query.version));
    if (soFar) return closedFor(soFar);
    if (query.version !== undefined) throw new Refusal('statement.version_unknown', 'Only a closed day or month has versions.');
    return openFor(desk.id, period, isDay ? WHEN_IT_CLOSES : 'Counted when the month closes, about an hour after its last midnight UTC.');
  }
  const full = await statement(ctx, desk, { from: instant(period.from), to: instant(period.to), version: query.version });
  if (full.state === 'closed') return closedFor(full);
  const part = await byHand();
  if (part) return closedFor(part);
  return openFor(
    desk.id,
    period,
    `It is over and not closed yet: Hyperliquid can still show something that belongs to it.${full.venue_reached === false ? ' It could not be asked just now.' : ''} We keep looking, and it closes by itself.`,
  );
}

export function statementCsv(view: StatementView): string {
  const rows: string[][] = [
    ['from', 'to', 'version', 'paid_to', 'earned', 'credited_by_hyperliquid', 'difference', 'result', 'what_it_means', 'what_to_do_now'],
  ];
  const time = [view.from, view.to, String(view.version)];
  for (const r of view.recipients)
    rows.push([...time, r.address, r.earned, r.credited ?? '', r.difference ?? '', r.result, r.words, r.next ?? '']);
  rows.push([...time, 'all', view.earned ?? '', '', '', view.result ?? view.state, view.words, '']);
  // External: RFC 4180. A cell with a comma, a quote or a line break stands in quotes.
  const cell = (text: string): string => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
  return `${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
