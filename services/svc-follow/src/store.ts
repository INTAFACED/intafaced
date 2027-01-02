import { randomUUID } from 'node:crypto';
import { overSafeLine } from '@intafaced/db';
import {
  answerSchema,
  soFarSchema,
  termsSchema,
  withoutBorrowing,
  type FollowAnswer,
  type Look,
  type SoFar,
  type Terms,
} from '@intafaced/follow-contract';
import postgres from 'postgres';
import { readingSchema, type AccountReading, type BarReading } from './source.js';
import { DAY_MS, restsOnAGuess, RULE, STOP_MOST } from '@intafaced/follow-sum';
import { formatAmount, min, parseAmount } from '@intafaced/ledger-client/money';
import { cannotAnswer, notesWithoutEnds, saysInCents } from './answer.js';
import { BAR_MS, BARS_KEPT, type BarName, type Span, type WantedBars } from './tape.js';

export type Sql = postgres.Sql;
export const openDatabase = (url: string, max: number): Sql =>
  overSafeLine(postgres(url, { max, onnotice: () => undefined, connection: { search_path: 'follow', application_name: 'svc-follow' } }));

interface LookRow {
  readonly id: string;
  readonly person: string;
  readonly address: string;
  readonly terms: unknown;
  readonly state: Look['state'];
  readonly percent: number;
  readonly quick: boolean;
  readonly why: string | null;
  readonly answer: unknown;
  readonly so_far: unknown;
  readonly asked_at: Date;
  readonly read_at: Date | null;
  readonly rule: number;
}
export interface Waiting {
  readonly id: string;
  readonly person: string;
  readonly address: string;
  readonly terms: Terms;
  readonly tries: number;
  readonly quick: boolean;
}
export interface Kept extends Span {
  readonly readAt: Date;
  readonly reading: AccountReading;
}
export interface End {
  readonly answer: FollowAnswer;
  readonly readAt: Date;
  /** How long its last round took, where all of it had to be read. */
  readonly tookMs?: number | null;
}
type Funding = NonNullable<AccountReading['funding']>;
/** The first part of what is read for a look, and as many pieces of what holding cost as are there. */
export interface Begun extends Kept {
  readonly funding: readonly Funding[];
}

/** What the first answers didn't say yet. They stay as they were given, and still open. */
const LATER: Partial<FollowAnswer> = { inBitcoin: null, unsure: [], forcedAt: null };

/**
 * An answer from before it was told what each gain rests on. Nobody established that then, so nothing in it is a sure gain any more.
 */
function told(kept: object): FollowAnswer {
  const all: Record<string, unknown> = { ...LATER, ...kept };
  const rows = (name: 'delays' | 'starts'): object[] => (Array.isArray(all[name]) ? all[name] : []);
  const isOld = [...rows('delays'), ...rows('starts')].some((row) => !('gain' in row));
  if (!isOld) return answerSchema.parse(all);
  const unsure = (name: 'delays' | 'starts') => rows(name).map((row) => ({ ...row, gain: false }));
  return answerSchema.parse({
    ...all,
    delays: unsure('delays'),
    starts: unsure('starts'),
    verdict: all.verdict === 'more' ? 'unclear' : all.verdict,
  });
}
function opened(kept: object, terms: Terms): FollowAnswer {
  const old = told(kept);
  const answer = { ...old, says: saysInCents(old) };
  if (answer.verdict === 'cannot') return { ...answer, unknown: notesWithoutEnds(answer.unknown) };
  const { money, left, between, guessed } = answer;
  if (left === null || between === null || guessed === null) return answer;
  const [least, most] = [parseAmount(between.least), parseAmount(between.most)];
  const isGuess = restsOnAGuess({
    money: parseAmount(money),
    left: parseAmount(left),
    otherLeft: parseAmount(guessed.otherLeft),
    least,
    most,
  });
  // It was told as a range before anybody knew better. The sum says now that nobody can say, and it says so of the old ones as well.
  const span = { fromMs: Date.parse(answer.from), untilMs: Date.parse(answer.until) };
  return isGuess ? { ...cannotAnswer('no_worth', terms, span), unknown: notesWithoutEnds(answer.unknown) } : answer;
}

/** A page asks for the look it shows every second and a half (`apps/customer/src/next/live/follow`). After so long without that nobody looks. */
const LOOKS_MS = 8_000;
/** While the program that reads starts again nothing is wrong with a look, so that is no try, for this long after somebody asked. */
const AWAY = '2 hours';
/** What comes sooner needs no notice: they are still there. */
const WAITED = '20 seconds';

/** The looks at traders that were drawn by lot belong to nobody, and everybody may read them. No person has this id. */
export const FOR_ALL = '00000000-0000-4000-8000-000000000a11';
/** They come after everybody's own, however many rounds those have had. */
const LAST = 1_000_000;

const plain = (value: unknown): postgres.JSONValue => JSON.parse(JSON.stringify(value));

/** What was asked before a copy had only its own money is asked today with that and with the farthest stop there is. */
function termsOf(kept: unknown): Terms {
  const { stop, ...others } = Object(kept);
  return withoutBorrowing(
    termsSchema.parse(typeof stop === 'string' ? { ...others, stop: formatAmount(min(parseAmount(stop), STOP_MOST)) } : others),
  );
}
const isOld = ({ state, rule }: Pick<LookRow, 'state' | 'rule'>): boolean => state === 'ready' && rule < RULE;

/** All that is kept. Every question about a look or a trader names the person, so nobody meets another one's. */
export class Store {
  /** When its person last asked for a look that was still being read. */
  private readonly looksAt = new Map<string, number>();

  constructor(private readonly sql: Sql) {}

  /** The same question, asked again since `sinceMs`, is the same look. */
  async same(person: string, { address, terms, since }: { address: string; terms: Terms; since: Date }): Promise<Look | null> {
    const [row] = await this.sql<LookRow[]>`
      SELECT * FROM looks WHERE person = ${person} AND address = ${address} AND terms = ${this.sql.json(plain(terms))}
        AND (state = 'reading' OR (state = 'ready' AND rule = ${RULE} AND asked_at > ${since})) ORDER BY asked_at DESC LIMIT 1`;
    return row ? this.shown(row) : null;
  }

  /** Null: they asked for as many as one person may in an hour. Two requests at once can't both be the last one. */
  async add(
    person: string,
    { address, terms, perHour, freshSince, again }: { address: string; terms: Terms; perHour: number; freshSince: Date; again: boolean },
  ): Promise<Look | null> {
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`follow:${person}`}, 0))`;
      const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM looks WHERE person = ${person} AND asked_at > now() - interval '1 hour'`;
      if (n >= perHour) return null;
      // Only now that it is read anew.
      if (again) await tx`DELETE FROM readings WHERE person = ${person} AND address = ${address}`;
      const [row] = await tx<LookRow[]>`
        INSERT INTO looks (id, person, address, terms, state, quick)
        VALUES (${randomUUID()}, ${person}, ${address}, ${tx.json(plain(terms))}, 'reading', EXISTS (SELECT 1 FROM readings
          WHERE person = ${person} AND address = ${address} AND read_at > ${freshSince} AND until_ms - from_ms >= ${terms.days * DAY_MS})) RETURNING *`;
      return row ? this.shown(row, tx) : null;
    });
  }

  async read(person: string, id: string): Promise<Look | null> {
    const [row] = await this.sql<(LookRow & { tell: boolean })[]>`SELECT * FROM looks WHERE person = ${person} AND id = ${id}`;
    if (!row) return null;
    // What was drawn is read again by itself (`nextDrawn`), and until then it isn't there.
    if (isOld(row) && person === FOR_ALL) return null;
    // They look at it themselves, so nobody has to tell them.
    if (row.state === 'reading') this.looksAt.set(id, Date.now());
    else if (row.tell) await this.told(id);
    return this.shown(row);
  }

  /** Whether its answer was worked out by an older rule and is read again now: whoever opens it gets the one of today, and sees meanwhile that it is read. */
  async anew(person: string, id: string): Promise<boolean> {
    const [row] = await this.sql<{ terms: unknown }[]>`
      SELECT terms FROM looks WHERE person = ${person} AND id = ${id} AND state = 'ready' AND rule < ${RULE}`;
    if (!row) return false;
    await this.sql`
      UPDATE looks SET state = 'reading', terms = ${this.sql.json(plain(termsOf(row.terms)))}, percent = 0, quick = false, why = NULL, answer = NULL,
        so_far = NULL, read_at = NULL, asked_at = now(), begun_at = NULL, tries = 0, try_at = NULL, rounds = 0, spent_ms = 0, tell = false
      WHERE id = ${id} AND state = 'ready' AND rule < ${RULE}`;
    return true;
  }

  async list(person: string): Promise<Look[]> {
    const rows = await this.sql<LookRow[]>`SELECT * FROM looks WHERE person = ${person} ORDER BY asked_at DESC LIMIT 50`;
    return Promise.all(rows.map((row) => this.shown(row)));
  }

  /** The first one of them without an answer that is newer than that. Null: all have one, or one is being read. What was read for the others goes. */
  async nextDrawn(drawn: readonly string[], againMs: number): Promise<string | null> {
    if ((await this.sql`SELECT 1 FROM looks WHERE person = ${FOR_ALL} AND state = 'reading' LIMIT 1`).length > 0) return null;
    await this.sql`DELETE FROM readings WHERE person = ${FOR_ALL}`;
    const done = await this.sql<{ address: string }[]>`
      SELECT address FROM looks WHERE person = ${FOR_ALL} AND asked_at > now() - make_interval(secs => ${againMs / 1_000}::float8) AND (state <> 'ready' OR rule = ${RULE})`;
    return drawn.find((address) => !done.some((one) => one.address === address)) ?? null;
  }
  async askDrawn(address: string, terms: Terms): Promise<void> {
    await this.sql`INSERT INTO looks (id, person, address, terms, state, rounds)
      VALUES (${randomUUID()}, ${FOR_ALL}, ${address}, ${this.sql.json(plain(terms))}, 'reading', ${LAST})`;
  }
  /** The newest answer about each of them, in the order of the lot. */
  async drawn(drawn: readonly string[]): Promise<Look[]> {
    const rows = await this.sql<LookRow[]>`
      SELECT DISTINCT ON (address) * FROM looks WHERE person = ${FOR_ALL} AND state = 'ready' AND rule = ${RULE} ORDER BY address, asked_at DESC`;
    const known = new Map(rows.map((row) => [row.address, row]));
    return Promise.all(drawn.flatMap((address) => known.get(address) ?? []).map((row) => this.shown(row)));
  }

  /** Every look of this person at the trader of this one, and what was read for them: which ones went. Null: there is no such look of theirs. */
  async forget(person: string, id: string): Promise<readonly string[] | null> {
    const gone = await this.sql.begin(async (tx) => {
      const [row] = await tx<{ address: string }[]>`SELECT address FROM looks WHERE person = ${person} AND id = ${id}`;
      if (!row) return null;
      await tx`DELETE FROM readings WHERE person = ${person} AND address = ${row.address}`;
      return (await tx<{ id: string }[]>`DELETE FROM looks WHERE person = ${person} AND address = ${row.address} RETURNING id`).map(
        (one) => one.id,
      );
    });
    for (const one of gone ?? []) this.looksAt.delete(one);
    return gone;
  }

  async forgetOld(days: number): Promise<void> {
    await this.sql.begin(async (tx) => {
      await tx`DELETE FROM looks WHERE asked_at < now() - make_interval(days => ${days})`;
      await tx`DELETE FROM took WHERE at < now() - interval '1 day'`;
      await tx`DELETE FROM readings r WHERE NOT EXISTS (SELECT 1 FROM looks l WHERE l.person = r.person AND l.address = r.address)`;
    });
  }

  /**
   * Whoever has the fewest looks before their own goes first, so a person with ten of them holds up nobody with one, and a trader on a hundred
   * markets is read in rounds. One that could not be read just now steps aside until its next try.
   */
  async next(quick: boolean): Promise<Waiting | null> {
    const [row] = await this.sql<(LookRow & { tries: number })[]>`
      SELECT * FROM (SELECT *, row_number() OVER (PARTITION BY person ORDER BY asked_at, id) AS turn
        FROM looks WHERE state = 'reading' AND quick = ${quick}) w WHERE try_at IS NULL OR try_at <= now() ORDER BY rounds, turn, asked_at, id LIMIT 1`;
    return row ? { ...waitingOf(row), quick } : null;
  }

  /**
   * The next one of whose trader nothing has been told yet, in the order of the line. Not one whose trader is read already or stands in the line
   * before it for the same person: those need nothing new.
   */
  async untold(freshSince: Date): Promise<Waiting | null> {
    const [row] = await this.sql<(LookRow & { tries: number })[]>`
      SELECT * FROM (SELECT *, row_number() OVER (PARTITION BY person ORDER BY asked_at, id) AS turn
        FROM looks WHERE state = 'reading' AND NOT quick) w
      WHERE so_far IS NULL AND try_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM readings r WHERE r.person = w.person AND r.address = w.address AND r.read_at > ${freshSince})
        AND NOT EXISTS (SELECT 1 FROM looks o WHERE o.person = w.person AND o.address = w.address AND o.state = 'reading'
          AND (o.asked_at, o.id) < (w.asked_at, w.id))
      ORDER BY rounds, turn, asked_at, id LIMIT 1`;
    return row ? { ...waitingOf(row), quick: false } : null;
  }

  async progress(id: string, percent: number): Promise<void> {
    await this.sql`UPDATE looks SET percent = ${percent} WHERE id = ${id} AND state = 'reading'`;
  }
  async soFar(id: string, known: SoFar): Promise<void> {
    await this.sql`UPDATE looks SET so_far = ${this.sql.json(plain(known))} WHERE id = ${id} AND state = 'reading'`;
  }
  /** It could not be read. Two lines that waited for the same answer are one try. Null: it was counted already, or nobody wants it any more. */
  async tried(id: string, { againMs, isAway }: { readonly againMs: number; readonly isAway: boolean }): Promise<number | null> {
    const [row] = await this.sql<{ tries: number }[]>`
      UPDATE looks SET tries = tries + CASE WHEN ${isAway} AND asked_at > now() - ${AWAY}::interval THEN 0 ELSE 1 END, try_at = now() + make_interval(secs => ${againMs / 1_000}::float8 * power(2, tries))
      WHERE id = ${id} AND state = 'reading' AND (try_at IS NULL OR try_at <= now()) RETURNING tries`;
    return row?.tries ?? null;
  }
  /** How long until one of this line that stepped aside is tried again. Below zero: its time came just now. Null: none of them waits. */
  async nextTryMs(quick: boolean): Promise<number | null> {
    const [row] = await this.sql<{ ms: number | null }[]>`
      SELECT (extract(epoch FROM min(try_at) - now()) * 1000)::float8 AS ms FROM looks WHERE state = 'reading' AND quick = ${quick}`;
    return row?.ms ?? null;
  }
  async finish(id: string, { answer, readAt, tookMs = null }: End): Promise<void> {
    // Whoever asked another question about the same trader meanwhile needs no turn of their own any more.
    await this.sql`
      WITH let_go AS (DELETE FROM first_readings WHERE look = ${id}), done AS (UPDATE looks SET state = 'ready', percent = 100, tell = ${this.isTold(id)} AND person <> ${FOR_ALL} AND asked_at < now() - ${WAITED}::interval, answer = ${this.sql.json(plain(answer))}, read_at = ${readAt}, rule = ${RULE}
        WHERE id = ${id} AND state = 'reading' RETURNING person, address, spent_ms),
        told AS (INSERT INTO took (ms) SELECT spent_ms + ${tookMs}::int FROM done WHERE ${tookMs}::int IS NOT NULL)
      UPDATE looks l SET quick = true FROM done WHERE l.person = done.person AND l.address = done.address AND l.state = 'reading' AND l.id <> ${id}`;
  }
  /** Whether its person has to be told that it is over: they waited, and don't have it before them. */
  private isTold(id: string): boolean {
    const at = this.looksAt.get(id);
    this.looksAt.delete(id);
    return at === undefined || Date.now() - at > LOOKS_MS;
  }
  /** The oldest look that is over and whose person doesn't know it yet. */
  async toTell(): Promise<{ readonly id: string; readonly person: string; readonly state: Look['state']; readonly askedAt: Date } | null> {
    const [row] = await this.sql<LookRow[]>`SELECT * FROM looks WHERE tell ORDER BY asked_at LIMIT 1`;
    return row ? { id: row.id, person: row.person, state: row.state, askedAt: row.asked_at } : null;
  }
  async told(id: string): Promise<void> {
    await this.sql`UPDATE looks SET tell = false WHERE id = ${id}`;
  }
  /** How long it was read, without what it waited for others. */
  async spent(id: string, ms: number): Promise<void> {
    await this.sql`UPDATE looks SET spent_ms = spent_ms + ${ms} WHERE id = ${id}`;
  }
  /** It goes on after everybody who has had fewer rounds. */
  async letOthersGo(id: string): Promise<void> {
    await this.sql`UPDATE looks SET rounds = rounds + 1 WHERE id = ${id}`;
  }
  /** Something has to be read for it after all. */
  async needsReading(id: string): Promise<void> {
    await this.sql`UPDATE looks SET quick = false WHERE id = ${id}`;
  }
  async fail(id: string, why: string): Promise<void> {
    await this.sql`
      WITH let_go AS (DELETE FROM first_readings WHERE look = ${id})
      UPDATE looks SET state = 'failed', why = ${why}, tell = ${this.isTold(id)} AND person <> ${FOR_ALL} AND asked_at < now() - ${WAITED}::interval WHERE id = ${id} AND state = 'reading'`;
  }
  async isWanted(id: string): Promise<boolean> {
    return (await this.sql`SELECT 1 FROM looks WHERE id = ${id} AND state = 'reading'`).length > 0;
  }

  async kept(person: string, address: string): Promise<Kept | null> {
    const [row] = await this.sql<{ from_ms: string; until_ms: string; read_at: Date; reading: string }[]>`
      SELECT * FROM readings WHERE person = ${person} AND address = ${address}`;
    if (!row) return null;
    const reading = readingSchema.safeParse(JSON.parse(row.reading));
    return reading.success
      ? { fromMs: Number(row.from_ms), untilMs: Number(row.until_ms), readAt: row.read_at, reading: reading.data }
      : null;
  }
  async begun(id: string): Promise<Begun | null> {
    const [row] = await this.sql<{ from_ms: string; until_ms: string; read_at: Date; reading: string; funding: unknown }[]>`
      SELECT * FROM first_readings WHERE look = ${id}`;
    if (!row) return null;
    const reading = readingSchema.safeParse(JSON.parse(row.reading));
    const funding = readingSchema.shape.funding.unwrap().array().safeParse(row.funding);
    return reading.success && funding.success
      ? { fromMs: Number(row.from_ms), untilMs: Number(row.until_ms), readAt: row.read_at, reading: reading.data, funding: funding.data }
      : null;
  }
  /** When its first reading began: now, or lately, if that one was stopped in the middle. */
  async beginsAt(id: string, now: Date, goesOnMs: number): Promise<Date> {
    const [row] = await this.sql<{ begun_at: Date }[]>`
      UPDATE looks SET begun_at = CASE WHEN begun_at > ${new Date(now.getTime() - goesOnMs)} THEN begun_at ELSE ${now} END
      WHERE id = ${id} RETURNING begun_at`;
    return row?.begun_at ?? now;
  }
  /** Only while somebody still wants it. */
  async begin(id: string, { fromMs, untilMs, readAt, reading }: Kept): Promise<void> {
    await this.sql.begin(async (tx) => {
      if ((await tx`SELECT 1 FROM looks WHERE id = ${id} AND state = 'reading' FOR UPDATE`).length === 0) return;
      await tx`
        INSERT INTO first_readings (look, from_ms, until_ms, read_at, reading) VALUES (${id}, ${fromMs}, ${untilMs}, ${readAt}, ${JSON.stringify(reading)})
        ON CONFLICT (look) DO UPDATE SET from_ms = excluded.from_ms, until_ms = excluded.until_ms, read_at = excluded.read_at,
          reading = excluded.reading, funding = '[]'`;
    });
  }
  async paidPiece(id: string, rows: Funding): Promise<void> {
    await this.sql`UPDATE first_readings SET funding = funding || ${this.sql.json(plain([rows]))} WHERE look = ${id}`;
  }
  /** Only while somebody still wants it: a look that was deleted while it was read leaves nothing behind. */
  async keep(look: Pick<Waiting, 'id' | 'person' | 'address'>, { fromMs, untilMs, readAt, reading }: Kept): Promise<void> {
    await this.sql.begin(async (tx) => {
      if ((await tx`SELECT 1 FROM looks WHERE id = ${look.id} FOR UPDATE`).length === 0) return;
      await tx`
        INSERT INTO readings (person, address, from_ms, until_ms, read_at, reading)
        VALUES (${look.person}, ${look.address}, ${fromMs}, ${untilMs}, ${readAt}, ${JSON.stringify(reading)})
        ON CONFLICT (person, address) DO UPDATE SET from_ms = excluded.from_ms, until_ms = excluded.until_ms, read_at = excluded.read_at,
          reading = excluded.reading`;
    });
  }

  async bars(coin: string, bar: BarName): Promise<(Span & { readonly rows: readonly BarReading[] }) | null> {
    const [row] = await this.sql<{ from_ms: string; until_ms: string; rows: string }[]>`
      SELECT * FROM bars WHERE coin = ${coin} AND bar = ${bar}`;
    return row ? { fromMs: Number(row.from_ms), untilMs: Number(row.until_ms), rows: JSON.parse(row.rows) } : null;
  }
  async keepBars(coin: string, bar: BarName, { fromMs, untilMs, rows }: Span & { readonly rows: readonly BarReading[] }): Promise<void> {
    await this.sql`
      INSERT INTO bars (coin, bar, from_ms, until_ms, rows) VALUES (${coin}, ${bar}, ${fromMs}, ${untilMs}, ${JSON.stringify(rows)})
      ON CONFLICT (coin, bar) DO UPDATE SET from_ms = excluded.from_ms, until_ms = excluded.until_ms, rows = excluded.rows`;
  }

  private async shown(row: LookRow, sql: postgres.ISql = this.sql): Promise<Look> {
    let before = 0;
    let lately: NonNullable<Look['progress']>['lately'] = null;
    if (row.state === 'reading') {
      // How many go first is told, and never whose they are.
      const [{ n } = { n: 0 }] = await sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM (SELECT id, asked_at, rounds, row_number() OVER (PARTITION BY person ORDER BY asked_at, id) AS turn
          FROM looks WHERE state = 'reading' AND quick = ${row.quick}) w
        WHERE (w.rounds, w.turn, w.asked_at, w.id) < (SELECT o.rounds, o.turn, o.asked_at, o.id FROM (SELECT id, asked_at, rounds,
          row_number() OVER (PARTITION BY person ORDER BY asked_at, id) AS turn FROM looks WHERE state = 'reading' AND quick = ${row.quick}) o WHERE o.id = ${row.id})`;
      before = n;
      // As little is told of the last ones: how long they took, and never whose they were. Another question about a trader who is read takes a moment.
      if (!row.quick)
        [lately = null] = await sql<NonNullable<typeof lately>[]>`
          SELECT count(*)::int AS looks, min(ms) / 1000 AS least, ceil(max(ms) / 1000.0)::int AS most
          FROM (SELECT ms FROM took WHERE at > now() - interval '1 day' ORDER BY at DESC LIMIT 5) t HAVING count(*) > 0`;
    }
    const terms = termsOf(row.terms);
    const answer = row.answer === null || isOld(row) ? null : opened(Object(row.answer), terms);
    return {
      id: row.id,
      address: row.address,
      terms,
      state: row.state,
      ...(isOld(row) ? { isOld: true } : {}),
      progress:
        row.state === 'reading'
          ? {
              percent: row.percent,
              before,
              lately,
              words:
                before > 0 && row.percent === 0
                  ? `Waiting for ${before === 1 ? 'one look' : `${before} looks`} before this one.`
                  : row.percent < TRADES_READ
                    ? 'Reading their trades.'
                    : row.percent < 40
                      ? 'Reading what holding them cost.'
                      : 'Reading the prices of that time.',
            }
          : null,
      soFar:
        row.so_far !== null && (row.state === 'reading' || answer?.verdict === 'cannot')
          ? soFarSchema.parse({ madeSince: Object(row.so_far).from, ...Object(row.so_far) })
          : null,
      why: row.why,
      answer,
      askedAt: row.asked_at.toISOString(),
      readAt: row.read_at?.toISOString() ?? null,
    };
  }
}

const waitingOf = ({ id, person, address, terms, tries }: LookRow & { readonly tries: number }): Omit<Waiting, 'quick'> => ({
  id,
  person,
  address,
  terms: termsOf(terms),
  tries,
});
/** So far a look is once the trades are there. What holding them cost is read from here to 40. */
export const TRADES_READ = 10;

/** One stretch and what is missing from it, joined to the stretch that is kept. */
export function gapsIn(kept: Span | null, wanted: Span, bar: BarName): { readonly ask: readonly Span[]; readonly restart: boolean } {
  if (kept === null) return { ask: [wanted], restart: true };
  // Hours between two stretches cost next to nothing, so they are read as well and the one that is there stays.
  const between = Math.max(wanted.untilMs, kept.untilMs) - Math.min(wanted.fromMs, kept.fromMs);
  const apart = wanted.fromMs > kept.untilMs || wanted.untilMs < kept.fromMs;
  if (apart && (bar !== '1h' || between > BARS_KEPT * BAR_MS[bar])) return { ask: [wanted], restart: true };
  const ask: Span[] = [];
  if (wanted.fromMs < kept.fromMs) ask.push({ fromMs: wanted.fromMs, untilMs: kept.fromMs });
  if (wanted.untilMs > kept.untilMs) ask.push({ fromMs: kept.untilMs, untilMs: wanted.untilMs });
  return { ask: ask.filter(({ fromMs, untilMs }) => untilMs - fromMs >= BAR_MS[bar]), restart: false };
}

/** Past prices are everybody's, so only what nobody has asked for before is read. */
export async function keptBars(
  store: Pick<Store, 'bars' | 'keepBars'>,
  { coin, bar, fromMs, untilMs }: WantedBars,
  read: (span: {
    readonly coin: string;
    readonly interval: BarName;
    readonly startMs: number;
    readonly endMs: number;
  }) => Promise<readonly BarReading[]>,
): Promise<readonly BarReading[]> {
  const kept = await store.bars(coin, bar);
  const { ask, restart } = gapsIn(kept, { fromMs, untilMs }, bar);
  let rows = restart || !kept ? [] : [...kept.rows];
  let known = restart || !kept ? { fromMs, untilMs } : { fromMs: kept.fromMs, untilMs: kept.untilMs };
  for (const span of ask) {
    const startMs = Math.max(span.fromMs, span.untilMs - BARS_KEPT * BAR_MS[bar]);
    const got = await read({ coin, interval: bar, startMs, endMs: span.untilMs });
    const once = new Map([...rows, ...got].map((row) => [row[0], row]));
    rows = [...once.values()].sort(([a], [b]) => a - b);
    known = { fromMs: Math.min(span.fromMs, known.fromMs), untilMs: Math.max(span.untilMs, known.untilMs) };
    await store.keepBars(coin, bar, { ...known, rows });
  }
  return rows.filter(([openMs]) => openMs >= fromMs - BAR_MS[bar] && openMs < untilMs);
}
