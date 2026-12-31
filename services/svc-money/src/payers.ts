import { Refusal } from '@intafaced/feature-kit';
import {
  toAmount,
  toUnits,
  transactionSchema,
  type DayAnswer,
  type DayLeft,
  type Leaves,
  type Left,
  type OpenPayments,
  type Receipt,
  type Receipts,
  type Ward,
  type WhatFor,
} from '@intafaced/money-contract';
import {
  billsOf,
  countedOf,
  dayNow,
  leftIn,
  NOTHING_SAID,
  receiptOf,
  takeElsewhere,
  usedAround,
  wardOf,
  withDay,
  type Counted,
  type Elsewhere,
  type Said,
} from '@intafaced/money-contract/rules';
import type { App } from './app.js';
import { keptOf, type Db, type PromiseRow } from './db.js';
import { proven } from './network-state.js';
import { notice } from './tell.js';

/** What somebody has said about their own money, and what they can read about it. */

const PAGE = 50;

/**
 * One person, one thing at a time: whoever takes a promise, counts a day or turns everything off waits for the one before. So once "off" is answered,
 * nothing that began before it can still be agreed to. It is always taken before a wallet's own lock.
 */
export const onePerson = (tx: Db, userId: string) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${`money:payer:${userId}`}, 0))`;

interface PayerRow {
  readonly off_since: Date | null;
  readonly day_units: string | null;
  readonly next_units: string | null;
  readonly next_from: Date | null;
}
const units = (text: string | null): bigint | null => (text === null ? null : BigInt(text));
const saidOf = (row: PayerRow | undefined): Said =>
  row === undefined
    ? NOTHING_SAID
    : {
        offSince: row.off_since?.toISOString() ?? null,
        day: units(row.day_units),
        next: row.next_from === null ? null : { day: units(row.next_units), from: row.next_from.toISOString() },
      };

interface Now {
  readonly said: Said;
  /** What counts for the day, and what counts for bills. */
  readonly counted: readonly Counted[];
  readonly bills: readonly Counted[];
  readonly now: number;
}
/** By the clock of the database, which is one for all of us. */
async function read(db: Db, app: App, who: string | { userId: string; but: Leaves['send'] }): Promise<Now> {
  const { userId, but } = typeof who === 'string' ? { userId: who, but: null } : who;
  const [payers, recent, elsewhere, sends, [clock]] = await Promise.all([
    db<PayerRow[]>`SELECT * FROM payers WHERE user_id = ${userId}`,
    // `countedOf` decides. These are all that it can count: what was agreed to in the last two days, and what began in them or begins later.
    db<PromiseRow[]>`
      SELECT * FROM promises WHERE user_id = ${userId} AND (ended IS NULL OR ended = 'final')
        AND (taken_at > now() - interval '2 days' OR to_timestamp(valid_from) > now() - interval '2 days')`,
    db<{ counts: Elsewhere['counts']; units: string; back: string; at: Date }[]>`
      SELECT counts, units, back, at FROM elsewhere WHERE user_id = ${userId} AND at > now() - interval '2 days'`,
    db<{ units: string; went: string | null; at: Date }[]>`
      SELECT units, went, at FROM sends WHERE user_id = ${userId} AND at > now() - interval '2 days'
        AND NOT (wallet = ${but?.wallet ?? ''} AND number = ${but?.nonce ?? -1})`,
    db<{ now: Date }[]>`SELECT clock_timestamp() AS now`,
  ]);
  const now = (clock?.now ?? new Date()).getTime();
  const beside = [
    ...elsewhere.map(({ counts, units, back, at }) => ({ counts, units: BigInt(units), back: BigInt(back), at })),
    ...sends.map(({ units, went, at }) => ({ counts: 'day' as const, units: BigInt(went ?? units), back: 0n, at })),
  ].map((one): Elsewhere => ({ ...one, at: one.at.toISOString() }));
  const kept = recent.map((row) => keptOf(row, app.network.chainId));
  return { said: saidOf(payers[0]), counted: countedOf(kept, beside, now), bills: billsOf(beside, now), now };
}

/** What they allow at all, and what of theirs counts. Read under their lock. */
export async function allowed(tx: Db, app: App, userId: string) {
  const { said, counted, now } = await read(tx, app, userId);
  return { off: said.offSince !== null, day: dayNow(said, { now, most: app.most }), counted, now };
}

/** What gave money back of these, by the payment that it gives back. */
async function receiptsOf(db: Db, app: App, rows: readonly PromiseRow[]): Promise<Receipt[]> {
  const keys = rows.map((row) => row.key);
  const back = keys.length === 0 ? [] : await db<PromiseRow[]>`SELECT * FROM promises WHERE refunds IN ${db(keys)} ORDER BY id`;
  const time = app.head?.newest.time ?? BigInt(Math.floor(Date.now() / 1000));
  return rows.map((row) =>
    receiptOf(
      keptOf(row, app.network.chainId),
      back.filter((one) => one.room === row.room && one.refunds === row.key).map((one) => keptOf(one, app.network.chainId)),
      time,
    ),
  );
}

export async function receipts(app: App, userId: string, before: string | undefined): Promise<Receipts> {
  if (before !== undefined && !/^\d{1,18}$/.test(before)) throw new Refusal('money.input_invalid', 'There is no such page.');
  const { sql } = app;
  const rows = await sql<PromiseRow[]>`
    SELECT * FROM promises WHERE user_id = ${userId} ${before === undefined ? sql`` : sql`AND id < ${before}`}
    ORDER BY id DESC LIMIT ${PAGE + 1}`;
  const page = rows.slice(0, PAGE);
  return { receipts: await receiptsOf(sql, app, page), next: rows.length > PAGE ? String(page.at(-1)?.id) : null };
}

/** One transaction that another list shows. What isn't theirs and what isn't here are the same answer. */
export async function whatFor(app: App, userId: string, transaction: string | undefined): Promise<WhatFor> {
  const { success, data: tx } = transactionSchema.safeParse(transaction);
  if (!success) throw new Refusal('money.input_invalid', 'That names no transaction.');
  const { sql } = app;
  const rows = await sql<PromiseRow[]>`
    WITH its AS (SELECT * FROM promises WHERE seen_tx = ${tx} AND (ended IS NULL OR ended = 'final'))
    SELECT * FROM its WHERE user_id = ${userId}
    UNION
    SELECT paid.* FROM its JOIN promises paid ON paid.room = its.room AND paid.key = its.refunds WHERE paid.user_id = ${userId}`;
  const all = await receiptsOf(sql, app, rows);
  const isIn = (one: Receipt): boolean => one.fact?.id.split(':')[1] === tx;
  return { paid: all.filter(isIn), refundOf: all.filter((one) => !isIn(one)) };
}

const ward = async (db: Db, app: App, userId: string): Promise<Ward> => {
  const { said, counted, now } = await read(db, app, userId);
  return wardOf(said, counted, { now, most: app.most });
};
const opened = async (db: Db, app: App, userId: string): Promise<OpenPayments> => ({
  ward: await ward(db, app, userId),
  open: await receiptsOf(
    db,
    app,
    // What can go now first, and then what begins later, the nearest first.
    await db<PromiseRow[]>`
      SELECT * FROM promises WHERE user_id = ${userId} AND ended IS NULL AND (let_go_at IS NULL OR seen IS NOT NULL)
      ORDER BY GREATEST(valid_from, extract(epoch FROM now())), id DESC`,
  ),
});
export const open = (app: App, userId: string): Promise<OpenPayments> => opened(app.sql, app, userId);

/** What was agreed to before can still go, and the answer names all of it. */
export async function off(app: App, userId: string): Promise<OpenPayments> {
  return app.sql.begin(async (tx) => {
    await onePerson(tx, userId);
    await tx`INSERT INTO payers (user_id, off_since) VALUES (${userId}, now()) ON CONFLICT (user_id) DO UPDATE SET off_since = COALESCE(payers.off_since, now())`;
    return opened(tx, app, userId);
  });
}
export async function on(app: App, userId: string): Promise<Ward> {
  return app.sql.begin(async (tx) => {
    await onePerson(tx, userId);
    const [was] = await tx<{ off_since: Date | null }[]>`SELECT off_since FROM payers WHERE user_id = ${userId}`;
    await tx`UPDATE payers SET off_since = NULL WHERE user_id = ${userId}`;
    // Whoever has their phone could press this, so its owner hears of it.
    if (was?.off_since) await notice(tx, { key: `on:${userId}:${was.off_since.getTime()}`, user_id: userId, kind: 'payments_on' });
    return ward(tx, app, userId);
  });
}
export async function day(app: App, userId: string, amount: string | null): Promise<Ward> {
  return app.sql.begin(async (tx) => {
    await onePerson(tx, userId);
    const { said, counted, now } = await read(tx, app, userId);
    const then = withDay(said, amount === null ? null : toUnits(amount), { now, most: app.most });
    const row = [then.day?.toString() ?? null, then.next?.day?.toString() ?? null, then.next?.from ?? null] as const;
    await tx`
      INSERT INTO payers (user_id, day_units, next_units, next_from) VALUES (${userId}, ${row[0]}, ${row[1]}, ${row[2]})
      ON CONFLICT (user_id) DO UPDATE SET day_units = ${row[0]}, next_units = ${row[1]}, next_from = ${row[2]}`;
    // The 24 hours until it holds are only worth something to an owner who hears of it.
    if (then.next !== null && then.next.from !== said.next?.from)
      await notice(tx, {
        key: `limit:${userId}:${then.next.from}`,
        user_id: userId,
        kind: 'higher_limit',
        units: then.next.day ?? app.most.day,
        from: new Date(then.next.from),
      });
    return wardOf(then, counted, { now, most: app.most });
  });
}

interface ElsewhereRow {
  readonly key: string;
  readonly user_id: string;
  readonly counts: Elsewhere['counts'];
  readonly units: string;
  readonly back: string;
}
const otherMove = () => new Refusal('money.key_used', 'This key stands for another move already.');
const isTimeout = (err: unknown): boolean => err instanceof Error && 'code' in err && (err.code === '55P03' || err.code === '57014');

/**
 * Something leaves their Spending, and counts from now on. Whoever asks stands at a till: it is answered at once, or said that it couldn't be, and then
 * nothing was counted.
 */
export async function takeDay(app: App, asked: Left & { counts: Elsewhere['counts']; happened: boolean }): Promise<DayAnswer> {
  const { userId, key, amount, counts, happened } = asked;
  const units = toUnits(amount);
  try {
    return await app.sql.begin(async (tx) => {
      await tx`SELECT set_config('lock_timeout', '250ms', true), set_config('statement_timeout', '400ms', true)`;
      await onePerson(tx, userId);
      const [before] = await tx<ElsewhereRow[]>`SELECT * FROM elsewhere WHERE key = ${key}`;
      if (before !== undefined && (before.user_id !== userId || BigInt(before.units) !== units)) throw otherMove();
      if (before !== undefined && before.back === before.units)
        throw new Refusal('money.over', 'All of this came back. Another try takes another key.');
      const { said, counted, bills, now } = await read(tx, app, userId);
      const [limit, all] = counts === 'day' ? [dayNow(said, { now, most: app.most }), counted] : [app.most.bills, bills];
      const asking = { limit, counted: all, units, happened, now };
      if (before !== undefined) return takeElsewhere({ ...asking, units: 0n, happened: true });
      const answer = takeElsewhere(asking);
      // Somebody else could have written the same key in the meantime: they wait at another lock than we do.
      if (answer.ok && !(await put(tx, { key, userId, counts, units }))) throw otherMove();
      return answer;
    });
  } catch (err) {
    if (isTimeout(err)) throw new Refusal('money.unseen', 'It couldn’t be counted in time, and nothing was.');
    throw err;
  }
}
const put = async (tx: Db, row: { key: string; userId: string; counts: Elsewhere['counts']; units: bigint }): Promise<boolean> => {
  const made = await tx`
    INSERT INTO elsewhere (key, user_id, counts, units) VALUES (${row.key}, ${row.userId}, ${row.counts}, ${row.units.toString()})
    ON CONFLICT DO NOTHING RETURNING key`;
  return made.length === 1;
};
/** What never left, or came back. Said before the question itself arrives, it makes the key one that counts nothing any more. */
export async function backToDay(app: App, { userId, key, amount }: Left): Promise<{ ok: true }> {
  const units = toUnits(amount);
  return app.sql.begin(async (tx) => {
    await onePerson(tx, userId);
    await put(tx, { key, userId, counts: 'day', units });
    const [row] = await tx<ElsewhereRow[]>`SELECT * FROM elsewhere WHERE key = ${key}`;
    if (row === undefined || row.user_id !== userId || units > BigInt(row.units)) throw otherMove();
    await tx`UPDATE elsewhere SET back = GREATEST(back, ${units.toString()}::numeric) WHERE key = ${key}`;
    return { ok: true };
  });
}

/**
 * A wallet that we made is about to send something by itself. Counted before it is signed. What the network shows under its number later is what counts
 * then, so whatever never left is free again, once, and never while it could still go.
 */
export async function leaves(app: App, { userId, send }: Leaves) {
  const goes = { no: null, left: null, again: null };
  return app.sql.begin(async (tx) => {
    await onePerson(tx, userId);
    const { said, counted, bills, now } = await read(tx, app, { userId, but: send?.from === 'wallet' ? send : null });
    if (said.offSince !== null) return { ...goes, no: 'off' as const };
    if (send === null || send.amount === null) return goes;
    if (send.from === 'trading')
      return paidOut(tx, { said, counted, now, bills, most: app.most }, { ...send, userId, amount: send.amount });
    const known = await proven(tx);
    if (known === null) throw new Refusal('money.unseen', 'Nobody has seen the network yet, and nothing was counted.');
    const [before] = await tx<{ user_id: string; units: string; went: string | null }[]>`
      SELECT user_id, units, went FROM sends WHERE wallet = ${send.wallet} AND number = ${send.nonce}`;
    // Its number is gone for good, so whatever is signed under it now goes nowhere.
    if (before !== undefined && before.went !== null) return goes;
    if (before !== undefined && before.user_id !== userId)
      throw new Refusal('money.input_invalid', 'This wallet belongs to somebody else here.');
    const asked = toUnits(send.amount);
    const units = before !== undefined && BigInt(before.units) > asked ? BigInt(before.units) : asked;
    const { ok, left, again } = takeElsewhere({ limit: dayNow(said, { now, most: app.most }), counted, units, happened: false, now });
    if (!ok) return { no: 'over_day' as const, left, again };
    await tx`
      INSERT INTO sends (wallet, number, user_id, units, after_block)
      VALUES (${send.wallet}, ${send.nonce}, ${userId}, ${units.toString()}, ${known.final.number})
      ON CONFLICT (wallet, number) DO UPDATE SET units = EXCLUDED.units, at = now()`;
    return { ...goes, left };
  });
}
/**
 * Trading pays somebody. The exchange takes each number of a wallet only once, so the same one asked for again is the same payment. It counts from the
 * moment it may be signed, also where the exchange turns it down later: whoever has the signature could still hand it in.
 */
async function paidOut(
  tx: Db,
  { said, counted, now, most }: Now & { readonly most: App['most'] },
  one: { userId: string; wallet: string; nonce: number; to: string; amount: string },
) {
  const { userId, wallet, nonce, to } = one;
  const units = toUnits(one.amount);
  const key = `trading:${wallet}:${nonce}:${to}`;
  const [before] = await tx<ElsewhereRow[]>`SELECT * FROM elsewhere WHERE key LIKE ${`trading:${wallet}:${nonce}:%`}`;
  if (before !== undefined && (before.user_id !== userId || before.key !== key || BigInt(before.units) !== units)) throw otherMove();
  const asking = {
    limit: dayNow(said, { now, most }),
    counted,
    units: before === undefined ? units : 0n,
    happened: before !== undefined,
    now,
  };
  const { ok, left, again } = takeElsewhere(asking);
  if (!ok) return { no: 'over_day' as const, left, again };
  if (before === undefined && !(await put(tx, { key, userId, counts: 'day', units }))) throw otherMove();
  return { no: null, left, again: null };
}

/** For the words on a page. Nothing waits for it, and it waits for nothing. */
export async function dayLeft(app: App, userId: string): Promise<{ day: DayLeft; bill: DayLeft }> {
  const { said, counted, bills, now } = await read(app.sql, app, userId);
  return { day: leftIn(dayNow(said, { now, most: app.most }), counted, now), bill: leftIn(app.most.bills, bills, now) };
}

/** What of their day is left, for the words of a no. */
export const leftOf = ({ day: limit, counted, now }: { day: bigint | null; counted: readonly Counted[]; now: number }): string => {
  const used = usedAround(counted, now);
  return limit === null || used >= limit ? '0' : toAmount(limit - used);
};
