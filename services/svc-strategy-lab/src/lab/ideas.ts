import { randomUUID } from 'node:crypto';
import {
  INTERVAL_MS,
  intervalSchema,
  type DraftReply,
  type DraftRequest,
  type IdeaReply,
  type IdeaRequest,
  type Interval,
  type NotNamed,
  type StrategyReply,
  type WayIn,
} from '@intafaced/strategy-lab-contract';
import { INTERVAL_WORDS } from '../format/read-back.js';
import { candleOf, iso, need } from '../fx.js';
import type { NoUnseen, Tried } from '../engine/trust.js';
import { draftFrom, draftOrOffers, whichLine, type Draft } from '../intake/intake.js';
import type { Coins } from '../market/coins.js';
import { AT_ONCE_MS, inWordsBefore, sourceById, storeCandleSet, within, type History, type Look, type Span } from '../market/history.js';
import { Refusal } from '../refusal.js';
import type { Stretch } from '../market/venue.js';
import { CodeProcess, roomForCode } from '../signal/code.js';
import { jsonb, lockAccount, type Db, type Sql } from '../store/db.js';

export const DAY = 86_400_000;
/** The part of the period that is set aside, and the least that makes a test worth having. */
const HELD_BACK_SHARE = 0.3;
const LEAST_CANDLES = 200;

export const intervalOf = (spanMs: number | bigint): Interval =>
  need(intervalSchema.options.find((interval) => INTERVAL_MS[interval] === Number(spanMs)));
export const isId = (id: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
export const notFound = (what: string): Refusal => new Refusal('lab.not_found', `there is no such ${what}`);

/** Who asks, and how often an hour they may. */
export interface Asker {
  readonly accountId: string;
  readonly perHour: number;
}

/** Too much from one account in the last hour is refused, so that nobody can fill the disk or keep the processor from the others. */
export async function refuseTooMany(db: Db, table: 'drafts' | 'ideas' | 'tests', { accountId, perHour: most }: Asker): Promise<void> {
  const at = table === 'tests' ? db`started_at` : db`created_at`;
  // What was deleted meanwhile has been used all the same. There is room again once the oldest of the newest `most` is an hour old.
  const [full] = await db<{ wait: number }[]>`
    SELECT ceil(extract(epoch FROM at + interval '1 hour' - now()))::int AS wait
      FROM (SELECT ${at} AS at FROM ${db(table)} WHERE account_id = ${accountId}
            UNION ALL SELECT ${at} FROM ${db(`gone_${table}`)} WHERE account_id = ${accountId}) AS asked
     WHERE at > now() - interval '1 hour' ORDER BY at DESC OFFSET ${most - 1} LIMIT 1`;
  if (full)
    throw new Refusal('lab.hour_full', `at most ${most} ${table} an hour from one account. Try again later`, { waitSeconds: full.wait });
}

/** One signed-in person is one account, made at the first question. The front door's own number for them is ours too. */
export async function accountOf(sql: Sql, personId: string): Promise<string> {
  await sql`INSERT INTO accounts (id) VALUES (${personId}) ON CONFLICT DO NOTHING`;
  return personId;
}

// ---- drafts and strategies ----

/** A few made-up candles, so that code with a mistake in its first lines is refused before anybody confirms it. */
async function tryCode(draft: Draft): Promise<void> {
  if (draft.strategy.signal.kind !== 'code') return;
  const process = await CodeProcess.start();
  try {
    const signal = await process.signal(draft.strategy.signal);
    for (let i = 0; i < 3; i += 1) await signal.next(candleOf([i * 60_000, '100', '102', '99', '101', '10']), 'flat');
  } finally {
    process.end();
  }
}

/** A text as a draft. Where nothing but its stop is missing, the "no" says what was understood, so that nobody doubts the rest of their words. */
export function draftOf(request: DraftRequest, listed: readonly string[]): Draft {
  try {
    return draftOrOffers(request, listed);
  } catch (error) {
    if (!(error instanceof Refusal) || error.code !== 'lab.incomplete' || request.from !== 'words') throw error;
    // "Risk 2%" can be the stop or a share of the money. Then their idea isn't clear yet, and what they choose from is all they see.
    if ((error.more?.offers?.length ?? 0) > 1) throw error;
    const understood = readWithoutStop(request, listed);
    throw understood === null ? error : new Refusal(error.code, error.detail, { ...error.more, understood });
  }
}
/** What stands there whatever the stop is. Null: something else is missing too, or their words speak against any stop beside them. */
function readWithoutStop(request: DraftRequest, listed: readonly string[]): string[] | null {
  if (request.settings?.stopPercent !== undefined || whichLine(request, listed).length > 0) return null;
  try {
    const { readBack, notNamed } = draftFrom({ ...request, settings: { ...request.settings, stopPercent: '5' } }, listed);
    // What the lab filled in is no part of what they said. It is asked for before the yes.
    const ours = ['Stop:', 'One position', ...(notNamed.includes('size') ? ['Each trade'] : [])];
    return readBack.filter((line) => !ours.some((begins) => line.startsWith(begins)));
  } catch (error) {
    if (error instanceof Refusal) return null;
    throw error;
  }
}

export async function createDraft(
  {
    sql,
    history,
    coins,
  }: { readonly sql: Sql; readonly history: Pick<History, 'look' | 'span' | 'firstWait'>; readonly coins: Pick<Coins, 'listed'> },
  asker: Asker,
  request: DraftRequest,
): Promise<DraftReply> {
  await refuseTooMany(sql, 'drafts', asker);
  const draft = draftOf(request, request.from === 'words' ? await coins.listed() : []);
  if (draft.strategy.signal.kind === 'code') await roomForCode(() => tryCode(draft));
  // Reading an idea back needs no prices. What is not known of the coin by now is learned beside it, and said after the yes.
  const past = (await within(AT_ONCE_MS, pastOf(history, draft.strategy))) ?? { notes: [], known: {} };
  return {
    draftId: await storeDraft(sql, asker.accountId, { request, draft }),
    ...draft,
    notNamed: [...draft.notNamed],
    notes: [...draft.notes, ...past.notes.map((why) => ({ line: null, text: '', why }))],
    ...past.known,
  };
}

/** What a test of this will find, said before the yes. A coin that is too young is refused here, before anybody waits for anything. */
async function pastOf(
  history: Pick<History, 'look' | 'span' | 'firstWait'>,
  { coin, interval }: Pick<StrategyReply['strategy'], 'coin' | 'interval'>,
): Promise<{ readonly notes: string[]; readonly known: Pick<DraftReply, 'earliest' | 'waitSeconds'> }> {
  try {
    const look = await history.look(coin);
    const span = await history.span(look, interval);
    if (!isEnough(span, interval)) throw await tooYoung(history, look, { interval, span });
    const waitSeconds = await history.firstWait(look, span);
    // Before that hour there was nothing to trade, so this day is what decides where a test begins, and not what the exchange has forgotten.
    const isYoung = span.began !== null && span.from - span.began < DAY;
    return {
      notes: [
        ...(isYoung ? [`${coin} has been traded here since ${dayInWords(need(span.began))}. A test cannot begin before that.`] : []),
        ...(waitSeconds === 0
          ? []
          : [
              `Not all past prices of ${coin} are here yet. The first test usually waits ${inWordsBefore(waitSeconds)} for them, and only once.`,
            ]),
      ],
      known: { earliest: dayOf(span.from), waitSeconds },
    };
  } catch (error) {
    // Whoever then tests it is told that they cannot be read.
    if (error instanceof Refusal && ['lab.source_down', 'lab.source_wrong', 'lab.collecting'].includes(error.code))
      return { notes: [], known: {} };
    throw error;
  }
}
export async function storeDraft(
  db: Db,
  accountId: string,
  {
    request,
    draft,
  }: { readonly request: DraftRequest; readonly draft: Omit<Draft, 'notNamed'> & { readonly notNamed: readonly NotNamed[] | null } },
): Promise<string> {
  const id = randomUUID();
  await db`
    INSERT INTO drafts (id, account_id, way_in, source, strategy, hash, read_back, notes, not_named)
    VALUES (${id}, ${accountId}, ${request.from}, ${request.text}, ${jsonb(db, draft.strategy)}, ${draft.hash}, ${jsonb(db, draft.readBack)}, ${jsonb(db, draft.notes)}, ${draft.notNamed === null ? null : [...draft.notNamed]}::text[])`;
  return id;
}

interface StrategyRow {
  id: string;
  hash: string;
  way_in: WayIn;
  source: string;
  strategy: StrategyReply['strategy'];
  read_back: string[];
  not_named: NotNamed[] | null;
  confirmed_at: Date;
}
const strategyView = (r: StrategyRow): StrategyReply => ({
  strategyId: r.id,
  hash: r.hash,
  from: r.way_in,
  text: r.source,
  ...(r.not_named === null ? {} : { notNamed: r.not_named }),
  strategy: r.strategy,
  readBack: r.read_back,
  confirmedAt: r.confirmed_at.toISOString(),
});

/** Confirmed strategies with the text they came from. Both are this account's own: a draft is never confirmed by anybody else. */
const strategiesOf = (sql: Db, accountId: string) =>
  sql`SELECT s.*, d.source, d.not_named FROM strategies s JOIN drafts d ON d.id = s.draft_id AND d.account_id = s.account_id WHERE s.account_id = ${accountId}`;

/**
 * The trader's yes to exactly the format they were shown. Confirming the same rules again gives the same strategy back, with the words they
 * said it in this time. Rules that come as numbers, as when somebody changes one and changes it back, never take the place of words. Under the account's lock, so that a draft is not deleted halfway through.
 */
export async function confirmDraft(
  sql: Db,
  accountId: string,
  { draftId, hash }: { readonly draftId: string; readonly hash: string },
): Promise<StrategyReply> {
  if (!isId(draftId)) throw notFound('draft');
  const [draft] = await sql<{ hash: string }[]>`SELECT hash FROM drafts WHERE id = ${draftId} AND account_id = ${accountId}`;
  if (!draft) throw notFound('draft');
  if (draft.hash !== hash) throw new Refusal('lab.hash_wrong', 'this confirms something else than the draft says. Read the draft again');
  await sql`
    INSERT INTO strategies (id, account_id, hash, draft_id, way_in, strategy, read_back)
    SELECT ${randomUUID()}, account_id, hash, id, way_in, strategy, read_back FROM drafts WHERE id = ${draftId}
    ON CONFLICT (account_id, hash) DO UPDATE SET draft_id = excluded.draft_id, way_in = excluded.way_in
     WHERE excluded.way_in <> 'format' OR strategies.way_in = 'format'`;
  const [row] = await sql<StrategyRow[]>`${strategiesOf(sql, accountId)} AND s.hash = ${hash}`;
  return strategyView(need(row));
}

export async function listStrategies(sql: Sql, accountId: string): Promise<StrategyReply[]> {
  return (await sql<StrategyRow[]>`${strategiesOf(sql, accountId)} ORDER BY s.confirmed_at DESC LIMIT 100`).map(strategyView);
}

// ---- ideas ----

const dayOf = (ms: number): string => iso(ms).slice(0, 10);
const daysBetween = (from: number, to: number): string[] => Array.from({ length: (to - from) / DAY }, (_, i) => dayOf(from + i * DAY));

const dayInWords = (ms: number): string =>
  new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Where the part that is held back begins. */
function cutOf({ from, to }: Stretch, withoutHeldBack = false): number {
  return to - (withoutHeldBack ? 0 : Math.max(1, Math.round(((to - from) / DAY) * HELD_BACK_SHARE))) * DAY;
}
const isEnough = (days: Stretch, interval: Interval, withoutHeldBack = false): boolean =>
  (cutOf(days, withoutHeldBack) - days.from) / INTERVAL_MS[interval] >= LEAST_CANDLES;

/** Why this coin cannot be tested on these candles, and the length that would do. */
async function tooYoung(
  history: Pick<History, 'span'>,
  look: Look,
  { interval, span }: { readonly interval: Interval; readonly span: Span },
): Promise<Refusal> {
  const { coin } = look;
  const candles = Math.max(0, Math.floor((span.to - span.from) / INTERVAL_MS[interval]));
  let instead = 'Choose another coin, or come back later.';
  const shorter = intervalSchema.options.filter((other) => INTERVAL_MS[other] < INTERVAL_MS[interval]).reverse();
  for (const other of shorter) {
    if (!isEnough(await history.span(look, other), other)) continue;
    instead = `Say "on the ${INTERVAL_WORDS[other]} chart" instead: there are enough of those.`;
    break;
  }
  const since =
    span.began === null ? 'There are too few past prices of' : `${coin} has been traded here only since ${dayInWords(span.began)}. That is`;
  const why = `${since}${span.began === null ? ` ${coin}:` : ''} ${candles} candles of ${INTERVAL_WORDS[interval]}. An honest test needs ${LEAST_CANDLES}, and after them the days that are kept back for the final check. ${instead}`;
  return new Refusal('lab.period_too_short', why, { problems: [{ line: null, text: '', why }] });
}

function periodOf(request: IdeaRequest): { from: number; cut: number; to: number } {
  const [from, to] = [Date.parse(`${request.from}T00:00:00Z`), Date.parse(`${request.to}T00:00:00Z`)];
  if (Number.isNaN(from) || Number.isNaN(to) || dayOf(from) !== request.from || dayOf(to) !== request.to || to <= from) {
    throw new Refusal('lab.period_invalid', 'give two UTC days, the first before the last');
  }
  const cut = cutOf({ from, to }, request.withoutHeldBack);
  if (!isEnough({ from, to }, request.interval, request.withoutHeldBack)) {
    throw new Refusal(
      'lab.period_too_short',
      `the part that is tested needs at least ${LEAST_CANDLES} candles. Start earlier, or use shorter candles`,
    );
  }
  return { from, cut, to };
}

export interface IdeaParts {
  readonly sql: Sql;
  readonly history: Pick<History, 'look' | 'span' | 'read'>;
}
export async function createIdea(parts: IdeaParts, asker: Asker, request: IdeaRequest): Promise<IdeaReply> {
  const store = await readPeriod(parts, asker, request);
  return readIdea(parts.sql, asker.accountId, await parts.sql.begin(store));
}

/** Asks everything that can say no and reads the candles, but stores nothing. What comes back stores the idea, in the caller's transaction. */
export async function readPeriod(
  { sql, history }: IdeaParts,
  asker: Asker,
  request: IdeaRequest & { readonly forMarkets?: boolean },
): Promise<(tx: Db) => Promise<string>> {
  const { accountId } = asker;
  const { coin, interval, withoutHeldBack, givesUp } = request;
  // Results of several markets are only compared over the same days, so there no other days are offered.
  const days = { accountId, coin, givesUp, interval: request.forMarkets === true ? null : interval };
  const asked = periodOf(request);
  await refuseTooMany(sql, 'ideas', asker);
  const look = await history.look(coin);
  const span = await history.span(look, interval);
  // Its last day was over only minutes ago, and its candles may still change. So the period ends a day earlier, and the answer says so.
  const isTooFresh = asked.to - span.to === DAY && look.time >= asked.to && request.forMarkets !== true;
  const to = isTooFresh ? span.to : asked.to;
  // Nobody could trade the coin before, so the period begins where it can. The answer says so.
  const from = span.began !== null && asked.from < span.began ? Math.max(asked.from, Math.ceil(span.began / DAY) * DAY) : asked.from;
  if (from !== asked.from && request.forMarkets === true)
    throw new Refusal(
      'lab.period_too_early',
      `${coin} has been traded here only since ${dayInWords(need(span.began))}, so its first whole day is ${dayOf(from)}. This test begins on ${request.from}, and results of other days cannot be compared with it`,
    );
  if ((from !== asked.from || to !== asked.to) && !isEnough({ from, to }, interval, withoutHeldBack))
    throw await tooYoung(history, look, { interval, span: { ...span, from, to } });
  const cut = cutOf({ from, to }, withoutHeldBack);
  await refuseSeen(sql, days, { from, cut, to });
  const sets = await history.read(look, interval, cut === to ? [from, to] : [from, cut, to]);
  const [test, held] = sets;
  return async (tx) => {
    const id = randomUUID();
    await lockAccount(tx, accountId);
    // Asked again under the lock: other ideas may have been made while the candles were read.
    await refuseTooMany(tx, 'ideas', asker);
    await refuseSeen(tx, days, { from, cut, to });
    for (const set of sets) await storeCandleSet(tx, set);
    await tx`
      INSERT INTO ideas (id, account_id, name, coin, span_ms, test_from, test_to, held_to, test_set, held_set, tries_elsewhere, for_markets)
      VALUES (${id}, ${accountId}, ${request.name}, ${request.coin}, ${INTERVAL_MS[request.interval]}, ${dayOf(from)}, ${dayOf(cut)}, ${dayOf(to)}, ${need(test).id}, ${held?.id ?? null}, ${request.triesElsewhere ?? 0}, ${request.forMarkets ?? false})`;
    await markSeen(tx, { ...days, ideaId: id }, daysBetween(from, cut));
    return id;
  };
}

/** The days of one market, as one person has or has not seen them. */
interface Days {
  readonly accountId: string;
  readonly coin: string;
}

/** Days that are already seen stay as they are. */
async function markSeen(tx: Db, { accountId, coin, ideaId }: Days & { readonly ideaId: string }, days: readonly string[]): Promise<void> {
  await tx`
    INSERT INTO seen_days (account_id, coin, day, how, idea_id)
    SELECT ${accountId}, ${coin}, d::date, 'test', ${ideaId} FROM unnest(${[...days]}::text[]) AS d
    ON CONFLICT DO NOTHING`;
}

/**
 * The days on which the same can be tested so that nobody loses anything: what is tested ends where the first idea still keeps its own days closed, and
 * what is kept back for this one lies among those. Null: too few candles would be left.
 */
function daysUpTo(
  end: number,
  { from, cut, to }: ReturnType<typeof periodOf>,
  interval: Interval,
): { readonly from: string; readonly to: string } | null {
  const withoutHeldBack = cut === to;
  let last = end;
  while (last < to && cutOf({ from, to: last }, withoutHeldBack) < end) last += DAY;
  const days = { from, to: last };
  return end > from && isEnough(days, interval, withoutHeldBack) ? { from: dayOf(from), to: dayOf(last) } : null;
}

async function refuseSeen(
  db: Db,
  { accountId, coin, givesUp = [], interval }: Days & Pick<IdeaRequest, 'givesUp'> & { readonly interval: Interval | null },
  { from, cut, to }: ReturnType<typeof periodOf>,
): Promise<void> {
  if (to > cut) {
    const [seen] = await db<{ day: string }[]>`
      SELECT max(day)::text AS day FROM seen_days WHERE account_id = ${accountId} AND coin = ${coin} AND day >= ${dayOf(cut)}::date AND day < ${dayOf(to)}::date HAVING count(*) > 0`;
    if (seen) {
      throw new Refusal(
        'lab.held_back_seen',
        `the last days of this period would be held back, but you have already seen ${coin} up to ${seen.day}, so they would prove nothing. Choose a later period, another market, or test without a held-back part`,
      );
    }
  }
  const guarded = await db<{ id: string; name: string; test_to: string; held_to: string }[]>`
    SELECT i.id, i.name, i.test_to::text, i.held_to::text FROM ideas i
     WHERE i.account_id = ${accountId} AND i.coin = ${coin} AND i.held_to > i.test_to
       AND i.test_to < ${dayOf(cut)}::date AND i.held_to > ${dayOf(from)}::date
       AND NOT EXISTS (SELECT 1 FROM seen_days s WHERE s.account_id = i.account_id AND s.coin = i.coin AND s.day >= i.test_to AND s.day < i.held_to)
     ORDER BY i.test_to, i.created_at`;
  const [first] = guarded;
  // All of them or none: one that was made meanwhile is named first, and not lost with the others.
  if (first && !guarded.every((one) => givesUp.includes(one.id))) {
    const others = guarded.length === 1 ? '' : ` ${guarded.length - 1} more of your ideas would lose theirs too.`;
    const costsNothing = interval && daysUpTo(Date.parse(`${first.test_to}T00:00:00Z`), { from, cut, to }, interval);
    throw new Refusal(
      'lab.held_back_protected',
      `this period would show you days that "${first.name}" still holds back (${first.test_to} to ${first.held_to}).${others} Test only the days before ${first.test_to}, open that held-back period first, or give it up`,
      { wouldLose: guarded.map(({ id, name }) => ({ ideaId: id, name })), ...(costsNothing ? { costsNothing } : {}) },
    );
  }
}

export interface IdeaRow {
  id: string;
  account_id: string;
  name: string;
  coin: string;
  span_ms: bigint;
  test_from: string;
  test_to: string;
  held_to: string;
  test_set: string;
  held_set: string | null;
  tries_elsewhere: number;
  for_markets: boolean;
}
export async function ideaRow(db: Db, accountId: string, id: string): Promise<IdeaRow> {
  if (!isId(id)) throw notFound('idea');
  const [row] = await db<IdeaRow[]>`
    SELECT id, account_id, name, coin, span_ms, test_from::text, test_to::text, held_to::text, test_set, held_set, tries_elsewhere, for_markets
      FROM ideas WHERE id = ${id} AND account_id = ${accountId}`;
  if (!row) throw notFound('idea');
  return row;
}

/** The code of a test that broke on our side. Nobody has learned anything from it, so it is no try and no final check. */
export const OURS = 'lab.failed';
/** Tests `t` that count. */
export const counts = (db: Db) => db`t.failure_code IS DISTINCT FROM ${OURS}`;

/** All tries of an account on a market, over every idea and those it deleted, with what it says it tried elsewhere, and its opened held-back periods on all markets. */
export async function triesOn(db: Db, accountId: string, coin: string): Promise<{ here: number; elsewhere: number } & Tried> {
  // In the order they ended, so that a later one only ever adds to the list.
  const [tests] = await db<{ n: number; sharpes: number[] | null }[]>`
    SELECT count(*)::int AS n, array_agg(daily ORDER BY finished_at, id) FILTER (WHERE daily IS NOT NULL) AS sharpes FROM (
      SELECT t.id, t.finished_at, t.sharpe * sqrt(${DAY} / i.span_ms::double precision) AS daily
        FROM tests t JOIN ideas i ON i.id = t.idea_id WHERE t.account_id = ${accountId} AND t.coin = ${coin} AND t.kind = 'try' AND ${counts(db)}
      UNION ALL
      SELECT id, finished_at, daily_sharpe FROM gone_tests WHERE account_id = ${accountId} AND coin = ${coin} AND kind = 'try') AS every`;
  const [ideas] = await db<{ n: number }[]>`
    SELECT coalesce(sum(tries_elsewhere), 0)::int AS n FROM (
      SELECT tries_elsewhere FROM ideas WHERE account_id = ${accountId} AND coin = ${coin}
      UNION ALL SELECT tries_elsewhere FROM gone_ideas WHERE account_id = ${accountId} AND coin = ${coin}) AS every`;
  const [finals] = await db<{ n: number }[]>`
    SELECT ((SELECT count(*) FROM tests t WHERE t.account_id = ${accountId} AND t.kind = 'final' AND ${counts(db)})
          + (SELECT count(*) FROM gone_tests WHERE account_id = ${accountId} AND kind = 'final'))::int AS n`;
  const [here, elsewhere] = [tests?.n ?? 0, ideas?.n ?? 0];
  return { here, elsewhere, tries: Math.max(1, here + elsewhere), sharpes: tests?.sharpes ?? [], finals: finals?.n ?? 0 };
}

/** What became of the days an idea keeps back. */
async function heldBackOf(db: Db, idea: IdeaRow): Promise<Pick<IdeaReply['heldBack'], 'state' | 'openedAt'>> {
  if (idea.held_set === null) return { state: 'none', openedAt: null };
  const [final] = await db<
    { started_at: Date }[]
  >`SELECT t.started_at FROM tests t WHERE t.idea_id = ${idea.id} AND t.kind = 'final' AND ${counts(db)}`;
  if (final) return { state: 'opened', openedAt: final.started_at.toISOString() };
  const seen = await db`
    SELECT 1 FROM seen_days WHERE account_id = ${idea.account_id} AND coin = ${idea.coin} AND day >= ${idea.test_to}::date AND day < ${idea.held_to}::date LIMIT 1`;
  return { state: seen.length > 0 ? 'spoiled' : 'closed', openedAt: null };
}
/** Why the tries of an idea can never be checked on days nobody has seen. One made to look at another market has its final check at home. */
export async function noUnseenOf(db: Db, accountId: string, ideaId: string): Promise<NoUnseen | null> {
  const idea = await ideaRow(db, accountId, ideaId);
  if (idea.for_markets) return null;
  const { state } = await heldBackOf(db, idea);
  return state === 'spoiled' ? 'lost' : state === 'none' ? 'none' : null;
}

export async function readIdea(db: Db, accountId: string, id: string): Promise<IdeaReply> {
  const idea = await ideaRow(db, accountId, id);
  const [own] = await db<
    { n: number }[]
  >`SELECT count(*)::int AS n FROM tests t WHERE t.idea_id = ${id} AND t.kind = 'try' AND ${counts(db)}`;
  const { state, openedAt } = await heldBackOf(db, idea);
  const tries = await triesOn(db, accountId, idea.coin);
  const start = (day: string): string => `${day}T00:00:00.000Z`;
  return {
    ideaId: idea.id,
    name: idea.name,
    coin: idea.coin,
    interval: intervalOf(idea.span_ms),
    test: { from: start(idea.test_from), to: start(idea.test_to), data: await sourceById(db, idea.test_set) },
    heldBack: {
      from: start(idea.test_to),
      to: start(idea.held_to),
      state,
      openedAt,
    },
    tries: { thisIdea: own?.n ?? 0, thisMarket: tries.here, elsewhere: tries.elsewhere },
  };
}

export async function listIdeas(sql: Sql, accountId: string): Promise<IdeaReply[]> {
  const rows = await sql<{ id: string }[]>`SELECT id FROM ideas WHERE account_id = ${accountId} ORDER BY created_at DESC LIMIT 50`;
  return Promise.all(rows.map((r) => readIdea(sql, accountId, r.id)));
}
