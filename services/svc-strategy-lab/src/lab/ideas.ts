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
import { candleOf, iso, need } from '../fx.js';
import type { Tried } from '../engine/trust.js';
import { draftFrom, type Draft } from '../intake/intake.js';
import { inWords, sourceById, storeCandleSet, type History } from '../market/history.js';
import { Refusal } from '../refusal.js';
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
  // What was deleted meanwhile has been used all the same.
  const [row] = await db<{ n: number }[]>`
    SELECT ((SELECT count(*) FROM ${db(table)} WHERE account_id = ${accountId} AND ${at} > now() - interval '1 hour')
          + (SELECT count(*) FROM ${db(`gone_${table}`)} WHERE account_id = ${accountId} AND ${at} > now() - interval '1 hour'))::int AS n`;
  if ((row?.n ?? 0) >= most) throw new Refusal('lab.busy', `at most ${most} ${table} an hour from one account. Try again later`);
}

/** One signed-in person is one account, made at the first question. The front door's own number for them is ours too. */
export async function accountOf(sql: Sql, personId: string): Promise<string> {
  await sql`INSERT INTO accounts (id) VALUES (${personId}) ON CONFLICT DO NOTHING`;
  return personId;
}

// ---- drafts and strategies ----

/** A few made-up candles, so that code with a mistake in its first lines is refused before anybody confirms it. */
async function tryCode(draft: ReturnType<typeof draftFrom>): Promise<void> {
  if (draft.strategy.signal.kind !== 'code') return;
  const process = await CodeProcess.start();
  try {
    const signal = await process.signal(draft.strategy.signal);
    for (let i = 0; i < 3; i += 1) await signal.next(candleOf([i * 60_000, '100', '102', '99', '101', '10']), 'flat');
  } finally {
    process.end();
  }
}

export async function createDraft(
  { sql, history }: { readonly sql: Sql; readonly history: Pick<History, 'firstWait'> },
  asker: Asker,
  request: DraftRequest,
): Promise<DraftReply> {
  await refuseTooMany(sql, 'drafts', asker);
  const draft = draftFrom(request);
  if (draft.strategy.signal.kind === 'code') await roomForCode(() => tryCode(draft));
  const { coin, interval } = draft.strategy;
  const waitSeconds = await history.firstWait(coin, interval);
  const why = `Not all past prices of ${coin} are here yet. The first test waits up to ${inWords(waitSeconds)} for them, and only once.`;
  return {
    draftId: await storeDraft(sql, asker.accountId, { request, draft }),
    ...draft,
    notNamed: [...draft.notNamed],
    notes: waitSeconds === 0 ? draft.notes : [...draft.notes, { line: null, text: '', why }],
    waitSeconds,
  };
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
 * said it in this time. Under the account's lock, so that a draft is not deleted halfway through.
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
    ON CONFLICT (account_id, hash) DO UPDATE SET draft_id = excluded.draft_id, way_in = excluded.way_in`;
  const [row] = await sql<StrategyRow[]>`${strategiesOf(sql, accountId)} AND s.hash = ${hash}`;
  return strategyView(need(row));
}

export async function listStrategies(sql: Sql, accountId: string): Promise<StrategyReply[]> {
  return (await sql<StrategyRow[]>`${strategiesOf(sql, accountId)} ORDER BY s.confirmed_at DESC LIMIT 100`).map(strategyView);
}

// ---- ideas ----

const dayOf = (ms: number): string => iso(ms).slice(0, 10);
const daysBetween = (from: number, to: number): string[] => Array.from({ length: (to - from) / DAY }, (_, i) => dayOf(from + i * DAY));

function periodOf(request: IdeaRequest): { from: number; cut: number; to: number } {
  const [from, to] = [Date.parse(`${request.from}T00:00:00Z`), Date.parse(`${request.to}T00:00:00Z`)];
  if (Number.isNaN(from) || Number.isNaN(to) || dayOf(from) !== request.from || dayOf(to) !== request.to || to <= from) {
    throw new Refusal('lab.period_invalid', 'give two UTC days, the first before the last');
  }
  const days = (to - from) / DAY;
  const held = request.withoutHeldBack === true ? 0 : Math.max(1, Math.round(days * HELD_BACK_SHARE));
  const cut = to - held * DAY;
  if ((cut - from) / INTERVAL_MS[request.interval] < LEAST_CANDLES) {
    throw new Refusal(
      'lab.period_too_short',
      `the part that is tested needs at least ${LEAST_CANDLES} candles. Start earlier, or use shorter candles`,
    );
  }
  return { from, cut, to };
}

export interface IdeaParts {
  readonly sql: Sql;
  readonly history: Pick<History, 'read'>;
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
  const days = { accountId, coin: request.coin };
  const { from, cut, to } = periodOf(request);
  await refuseTooMany(sql, 'ideas', asker);
  await refuseSeen(sql, days, { from, cut, to });
  const sets = await history.read(request.coin, request.interval, cut === to ? [from, to] : [from, cut, to]);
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

async function refuseSeen(db: Db, { accountId, coin }: Days, { from, cut, to }: ReturnType<typeof periodOf>): Promise<void> {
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
  const [guarded] = await db<{ name: string; test_to: string; held_to: string }[]>`
    SELECT i.name, i.test_to::text, i.held_to::text FROM ideas i
     WHERE i.account_id = ${accountId} AND i.coin = ${coin} AND i.held_to > i.test_to
       AND i.test_to < ${dayOf(cut)}::date AND i.held_to > ${dayOf(from)}::date
       AND NOT EXISTS (SELECT 1 FROM seen_days s WHERE s.account_id = i.account_id AND s.coin = i.coin AND s.day >= i.test_to AND s.day < i.held_to)
     LIMIT 1`;
  if (guarded) {
    throw new Refusal(
      'lab.held_back_protected',
      `this period would show you days that "${guarded.name}" still holds back (${guarded.test_to} to ${guarded.held_to}). End the period on ${guarded.test_to}, or open that held-back period first`,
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
}
export async function ideaRow(db: Db, accountId: string, id: string): Promise<IdeaRow> {
  if (!isId(id)) throw notFound('idea');
  const [row] = await db<IdeaRow[]>`
    SELECT id, account_id, name, coin, span_ms, test_from::text, test_to::text, held_to::text, test_set, held_set, tries_elsewhere
      FROM ideas WHERE id = ${id} AND account_id = ${accountId}`;
  if (!row) throw notFound('idea');
  return row;
}

/** All tries of an account on a market, over every idea and those it deleted, with what it says it tried elsewhere, and its opened held-back periods on all markets. */
export async function triesOn(db: Db, accountId: string, coin: string): Promise<{ here: number; elsewhere: number } & Tried> {
  // In the order they ended, so that a later one only ever adds to the list.
  const [tests] = await db<{ n: number; sharpes: number[] | null }[]>`
    SELECT count(*)::int AS n, array_agg(daily ORDER BY finished_at, id) FILTER (WHERE daily IS NOT NULL) AS sharpes FROM (
      SELECT t.id, t.finished_at, t.sharpe * sqrt(${DAY} / i.span_ms::double precision) AS daily
        FROM tests t JOIN ideas i ON i.id = t.idea_id WHERE t.account_id = ${accountId} AND t.coin = ${coin} AND t.kind = 'try'
      UNION ALL
      SELECT id, finished_at, daily_sharpe FROM gone_tests WHERE account_id = ${accountId} AND coin = ${coin} AND kind = 'try') AS every`;
  const [ideas] = await db<{ n: number }[]>`
    SELECT coalesce(sum(tries_elsewhere), 0)::int AS n FROM (
      SELECT tries_elsewhere FROM ideas WHERE account_id = ${accountId} AND coin = ${coin}
      UNION ALL SELECT tries_elsewhere FROM gone_ideas WHERE account_id = ${accountId} AND coin = ${coin}) AS every`;
  const [finals] = await db<{ n: number }[]>`
    SELECT ((SELECT count(*) FROM tests WHERE account_id = ${accountId} AND kind = 'final')
          + (SELECT count(*) FROM gone_tests WHERE account_id = ${accountId} AND kind = 'final'))::int AS n`;
  const [here, elsewhere] = [tests?.n ?? 0, ideas?.n ?? 0];
  return { here, elsewhere, tries: Math.max(1, here + elsewhere), sharpes: tests?.sharpes ?? [], finals: finals?.n ?? 0 };
}

export async function readIdea(db: Db, accountId: string, id: string): Promise<IdeaReply> {
  const idea = await ideaRow(db, accountId, id);
  const [own] = await db<{ n: number }[]>`SELECT count(*)::int AS n FROM tests WHERE idea_id = ${id} AND kind = 'try'`;
  const [final] = await db<{ started_at: Date }[]>`SELECT started_at FROM tests WHERE idea_id = ${id} AND kind = 'final'`;
  const [seen] = await db<{ n: number }[]>`
    SELECT count(*)::int AS n FROM seen_days WHERE account_id = ${accountId} AND coin = ${idea.coin} AND day >= ${idea.test_to}::date AND day < ${idea.held_to}::date`;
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
      state: idea.held_set === null ? 'none' : final ? 'opened' : (seen?.n ?? 0) > 0 ? 'spoiled' : 'closed',
      openedAt: final?.started_at.toISOString() ?? null,
    },
    tries: { thisIdea: own?.n ?? 0, thisMarket: tries.here, elsewhere: tries.elsewhere },
  };
}

export async function listIdeas(sql: Sql, accountId: string): Promise<IdeaReply[]> {
  const rows = await sql<{ id: string }[]>`SELECT id FROM ideas WHERE account_id = ${accountId} ORDER BY created_at DESC LIMIT 50`;
  return Promise.all(rows.map((r) => readIdea(sql, accountId, r.id)));
}
