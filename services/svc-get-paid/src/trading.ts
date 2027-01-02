import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import { hexOf, messageOf, Refusal } from '@intafaced/feature-kit';
import { FIND_LASTS_SECONDS, tradingData, tradingSchema, type MyTrading, type Trading as Shown } from '@intafaced/get-paid-contract';
import { formatAmount, parseUnboundedAmount, SCALE } from '@intafaced/money-math';
import { RECORD_DELETE, RECORD_READ, RECORDS_CREATE, type FailureCode, type RecordResult } from '@intafaced/trader-record-contract';
import type { Address } from 'viem';
import type { z } from 'zod';
import type { App } from './app.js';
import type { Db, Sql } from './db.js';
import { signedBy } from './network.js';
import type { Who } from './people.js';

/** After this long it is read again. */
const EVERY_DAYS = 7;
/** What is older than this is no answer to how somebody trades, so it stands on no page. */
const STALE_DAYS = 14;
const DAY_MS = 86_400_000,
  HOUR_MS = 3_600_000;
/** So often somebody can begin anew in an hour. Everybody here shares what the exchange lets us read. */
const MOST_AN_HOUR = 5;
/** These say something about the wallet and not about this moment, so tomorrow is soon enough. */
const FOR_TODAY: ReadonlySet<FailureCode> = new Set(['trader_record.nothing_found', 'trader_record.too_new']);

interface Row {
  readonly user_id: string;
  readonly address: string;
  readonly request_key: string | null;
  readonly asked_id: string | null;
  readonly asked_key: string | null;
  readonly shown: unknown;
  readonly says: string | null;
  readonly minutes_left: number | null;
}

const CENT = SCALE / 100n;
/** Whole cents, cut and never rounded up, as the record itself writes them. */
export function centsOf(exact: string): string {
  const value = parseUnboundedAmount(exact);
  return formatAmount(value - (value % CENT));
}

/** What stands on a page. Null: something in it could not be checked, so it says nothing about how somebody trades. */
export function shownOf({ id, address, result }: { id: string; address: string; result: RecordResult }): Shown | null {
  if (!result.signable) return null;
  return {
    address,
    from: result.from,
    to: result.to,
    whole: result.completeness === 'complete',
    made: centsOf(result.totals.perps.together),
    record: id,
    madeUp: false,
  };
}
/** The example that the record's own page shows, on the page of the made-up leader. */
export const EXAMPLE_TRADING: Shown = {
  address: '0x9f3e61c7a25d4b08e1f7430ab8d6c92e57a4d07a',
  from: '2026-08-08T09:14:00.000Z',
  to: '2026-12-26T00:00:00.000Z',
  whole: true,
  made: '828.97',
  record: 'example',
  madeUp: true,
};

class No extends Error {
  constructor(readonly status: number) {
    super(`the record was refused with ${status}`);
  }
}

/**
 * A leader shows what they made with the wallet they trade with. The wallet signs that it is theirs, svc-trader-record reads all of it from the
 * exchange, and it stands on their page with its losses until they take it off. It is read again every week, so nobody shows an old good month.
 */
export class Trading {
  private readonly over = new AbortController();
  private work: Promise<void> = Promise.resolve();
  private readonly began = new Map<string, number[]>();
  constructor(
    private readonly parts: Pick<App, 'log' | 'settings'> & { readonly sql: Sql },
    private readonly url: string,
  ) {}

  start(): void {
    this.work = this.walk();
  }
  async stop(): Promise<void> {
    this.over.abort();
    await this.work;
  }

  // ---- what its leader does

  async show(app: App, who: Who, { wallet, at, signature }: { wallet: Address; at: number; signature: string }): Promise<MyTrading> {
    if (Math.abs(Date.now() / 1000 - at) > FIND_LASTS_SECONDS)
      throw new Refusal('get_paid.over', 'This took too long, or the clock of this device is off. Try again.');
    const { handle } = await app.people.me(who, true);
    if (handle === null) throw new Refusal('get_paid.names_unavailable', 'We can’t look you up right now. Try again in a moment.');
    const { chainId, token } = app.network.at;
    const asked = tradingData({ wallet, leader: handle, at, network: { chainId, token, name: '', coin: '' } });
    if (!(await signedBy(wallet, asked, hexOf(signature))))
      throw new Refusal('get_paid.signature_wrong', 'The signature doesn’t fit. Nothing was shown.');
    const [mine] = await app.sql<Row[]>`SELECT * FROM trading WHERE user_id = ${who.id}`;
    if (mine?.address === wallet && (mine.shown !== null || mine.says === null)) return this.read(who.id);
    const lately = (this.began.get(who.id) ?? []).filter((then) => Date.now() - then < HOUR_MS);
    if (lately.length >= MOST_AN_HOUR)
      throw new Refusal('get_paid.too_many', 'You changed this a few times just now. Come back in an hour.');
    if (this.began.size > 10_000) this.began.clear();
    this.began.set(who.id, [...lately, Date.now()]);
    await app.sql.begin(async (tx) => {
      // Whoever has the wallet now decides whose page it stands on.
      await this.forget(tx, tx`user_id = ${who.id} OR address = ${wallet}`);
      await tx`INSERT INTO trading (user_id, address) VALUES (${who.id}, ${wallet})
        ON CONFLICT (user_id) DO NOTHING`;
    });
    return this.read(who.id);
  }
  async hide(user: string): Promise<MyTrading> {
    await this.parts.sql.begin((tx) => this.forget(tx, tx`user_id = ${user}`));
    return this.read(user);
  }
  private async forget(tx: Db, which: ReturnType<Db>): Promise<void> {
    await tx`
      WITH gone AS (DELETE FROM trading WHERE ${which} RETURNING asked_id, asked_key, shown_id, shown_key)
      INSERT INTO trading_over (id, delete_key)
      SELECT asked_id, asked_key FROM gone WHERE asked_id IS NOT NULL UNION SELECT shown_id, shown_key FROM gone WHERE shown_id IS NOT NULL
      ON CONFLICT DO NOTHING`;
  }

  // ---- what others see

  private fresh(shown: unknown): Shown | null {
    const is = tradingSchema.safeParse(shown);
    return is.success && Date.now() - Date.parse(is.data.to) < STALE_DAYS * DAY_MS ? is.data : null;
  }
  async read(user: string): Promise<MyTrading> {
    const { sql } = this.parts;
    const [row] = await sql<Row[]>`SELECT * FROM trading WHERE user_id = ${user}`;
    const [me] = await sql<{ handle: string | null }[]>`SELECT handle FROM people WHERE user_id = ${user}`;
    const leader = me?.handle ?? null;
    if (!row) return { state: 'none', leader, address: null, says: null, minutesLeft: null, shown: null };
    const shown = this.fresh(row.shown);
    return {
      state: shown !== null ? 'shown' : row.says === null || row.request_key !== null ? 'reading' : 'failed',
      leader,
      address: row.address,
      says: row.says,
      minutesLeft: row.minutes_left,
      shown,
    };
  }
  async of(user: string): Promise<Shown | null> {
    const [row] = await this.parts.sql<Pick<Row, 'shown'>[]>`SELECT shown FROM trading WHERE user_id = ${user}`;
    return row ? this.fresh(row.shown) : null;
  }

  // ---- reading it

  private async walk(): Promise<void> {
    const { sql, log, settings } = this.parts;
    while (!this.over.signal.aborted) {
      try {
        for (const row of await sql<Row[]>`SELECT * FROM trading WHERE look_at <= now() ORDER BY look_at LIMIT 20`) await this.next(row);
        for (const one of await sql<{ id: string; delete_key: string }[]>`SELECT * FROM trading_over WHERE look_at <= now() LIMIT 20`)
          await this.end(one);
      } catch (err) {
        log.warn({ err: messageOf(err) }, 'the trading records could not be read');
      }
      await sleep(settings.GET_PAID_POLL_MS * 2, undefined, { signal: this.over.signal }).catch(() => undefined);
    }
  }
  private async ask<T>(
    call: ProcedureRecord & { readonly output: z.ZodType<T> },
    { id = '', body, key }: { id?: string; body?: unknown; key?: string },
  ): Promise<T> {
    if (call.transport !== 'http') throw new Error('not an http call');
    const answer = await fetch(`${this.url.replace(/\/$/, '')}${call.path.replace(':id', id)}`, {
      method: call.method,
      signal: AbortSignal.any([this.over.signal, AbortSignal.timeout(10_000)]),
      ...(body === undefined
        ? {}
        : {
            body: JSON.stringify(body),
            headers: { 'content-type': 'application/json', ...(key === undefined ? {} : { 'idempotency-key': key }) },
          }),
    });
    const said: unknown = await answer.json().catch(() => null);
    if (!answer.ok) throw new No(answer.status);
    return call.output.parse(said);
  }

  /** One step of one of them. Each is written down for the reading it belongs to, so what was taken off meanwhile stays off. */
  private async next(row: Row): Promise<void> {
    const { log } = this.parts;
    try {
      if (row.request_key === null) await this.begin(row, randomBytes(32).toString('hex'));
      else if (row.asked_id === null) await this.begin(row, row.request_key);
      else await this.look(row, row.request_key, row.asked_id);
    } catch (err) {
      if (this.over.signal.aborted) return;
      // Deleted there, or never made. The next question makes a new one.
      if (err instanceof No && err.status === 404 && row.asked_id !== null) return this.anew(row, { says: null, inMs: 0 });
      log.info({ err: messageOf(err) }, 'a trading record has to wait');
      // It limits how many are made in an hour, and the others may be waiting for the same exchange.
      await this.later(row, err instanceof No ? 60_000 : 10_000, { says: 'We can’t read the exchange right now. We keep trying.' });
    }
  }
  private async begin(row: Row, key: string): Promise<void> {
    const { sql } = this.parts;
    const [mine] = await sql`
      UPDATE trading SET request_key = ${key} WHERE user_id = ${row.user_id} AND address = ${row.address} AND request_key IS NOT DISTINCT FROM ${row.request_key}
      RETURNING 1`;
    if (!mine) return;
    // All of it, from the first day on: whoever could choose the start would leave out what went wrong.
    const { id, deleteKey } = await this.ask(RECORDS_CREATE, { body: { address: row.address }, key });
    const [kept] = await sql`
      UPDATE trading SET asked_id = ${id}, asked_key = ${deleteKey}, look_at = now() WHERE user_id = ${row.user_id} AND request_key = ${key} RETURNING 1`;
    if (!kept) await this.drop(sql, id, deleteKey);
  }
  private async look(row: Row, key: string, id: string): Promise<void> {
    const { sql, settings } = this.parts;
    const now = await this.ask(RECORD_READ, { id });
    if (now.state === 'reading') return this.later(row, settings.GET_PAID_POLL_MS * 5, { minutes: now.progress.minutesLeft });
    if (now.state === 'failed' || now.result === null) {
      const code = now.failure?.code ?? 'trader_record.internal';
      return this.anew(row, { says: now.failure?.says ?? 'It could not be read.', inMs: FOR_TODAY.has(code) ? DAY_MS : HOUR_MS });
    }
    const shown = shownOf({ id, address: row.address, result: now.result });
    if (shown === null) return this.anew(row, { says: now.result.says.replace(/^NOT SIGNED\. /, ''), inMs: DAY_MS });
    await sql.begin(async (tx) => {
      const [was] = await tx<{ shown_id: string | null; shown_key: string | null }[]>`
        SELECT shown_id, shown_key FROM trading WHERE user_id = ${row.user_id} AND request_key = ${key} FOR UPDATE`;
      if (!was) return;
      if (was.shown_id !== null && was.shown_key !== null) await this.drop(tx, was.shown_id, was.shown_key);
      await tx`
        UPDATE trading SET shown = ${tx.json({ ...shown })}, shown_id = asked_id, shown_key = asked_key, asked_id = NULL, asked_key = NULL,
          request_key = NULL, says = NULL, minutes_left = NULL, look_at = now() + ${EVERY_DAYS} * interval '1 day' WHERE user_id = ${row.user_id}`;
    });
  }
  private async later(
    { user_id, address }: Row,
    ms: number,
    { says = null, minutes = null }: { says?: string | null; minutes?: number | null },
  ): Promise<void> {
    await this.parts.sql`
      UPDATE trading SET look_at = now() + ${ms} * interval '1 millisecond', says = ${says}, minutes_left = ${minutes}
      WHERE user_id = ${user_id} AND address = ${address}`;
  }
  /** Nothing came of this one. What was shown before stays until it is too old. */
  private async anew(row: Row, { says, inMs }: { says: string | null; inMs: number }): Promise<void> {
    await this.parts.sql.begin(async (tx) => {
      const [was] = await tx`
        UPDATE trading SET asked_id = NULL, asked_key = NULL, request_key = NULL, says = ${says}, minutes_left = NULL, look_at = now() + ${inMs} * interval '1 millisecond'
        WHERE user_id = ${row.user_id} AND request_key = ${row.request_key} RETURNING 1`;
      if (was && row.asked_id !== null && row.asked_key !== null) await this.drop(tx, row.asked_id, row.asked_key);
    });
  }
  private async drop(tx: Db, id: string, key: string): Promise<void> {
    await tx`INSERT INTO trading_over (id, delete_key) VALUES (${id}, ${key}) ON CONFLICT DO NOTHING`;
  }
  private async end({ id, delete_key }: { id: string; delete_key: string }): Promise<void> {
    const { sql } = this.parts;
    const isGone = await this.ask(RECORD_DELETE, { id, body: { deleteKey: delete_key } }).then(
      () => true,
      (err: unknown) => err instanceof No && err.status === 404,
    );
    if (isGone) await sql`DELETE FROM trading_over WHERE id = ${id}`;
    else await sql`UPDATE trading_over SET look_at = now() + interval '10 minutes' WHERE id = ${id}`;
  }
}
