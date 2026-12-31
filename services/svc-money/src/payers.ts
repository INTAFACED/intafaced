import { Refusal } from '@intafaced/feature-kit';
import {
  toAmount,
  toInstant,
  toSeconds,
  toUnits,
  transactionSchema,
  type DayAnswer,
  type DayLeft,
  type Leaves,
  type Left,
  type OpenPayments,
  type Receipt,
  type Receipts,
  type SignedAlone,
  type SignedPayment,
  type Ward,
  type WhatFor,
} from '@intafaced/money-contract';
import {
  billsOf,
  canGo,
  countedOf,
  DAY_MS,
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
/** What is being asked about counts as what is asked, and not beside it as what stood there before. */
interface But {
  readonly wallet: string;
  /** Of a transaction. */
  readonly number?: number;
  /** Of signed payments. */
  readonly nonces?: readonly string[];
  /** Also as it was promised. */
  readonly andPromised?: boolean;
  /** Of a move that nobody here can look up. */
  readonly key?: string;
}
interface BesideRow {
  readonly counts: Elsewhere['counts'];
  readonly units: string;
  readonly back: string;
  readonly at: Date;
  readonly until: Date | null;
}
/** By the clock of the database, which is one for all of us. */
async function read(db: Db, app: App, { userId, but }: { userId: string; but?: But }): Promise<Now> {
  const [payers, recent, elsewhere, sends, signatures, [clock]] = await Promise.all([
    db<PayerRow[]>`SELECT * FROM payers WHERE user_id = ${userId}`,
    // `countedOf` decides. These are all that it can count: whatever can still go, however long ago it was agreed to, and what went in the last two days.
    db<PromiseRow[]>`
      SELECT * FROM promises WHERE user_id = ${userId}
        AND (ended IS NULL OR (ended = 'final' AND to_timestamp(seen_at) > now() - interval '2 days'))
        AND NOT (wallet = ${but?.wallet ?? ''} AND nonce = ANY (${but?.andPromised ? (but.nonces ?? []) : []}) AND room <> 'save')`,
    db<BesideRow[]>`
      SELECT counts, units, back, at, until FROM elsewhere
      WHERE user_id = ${userId} AND COALESCE(until, at) > now() - interval '2 days' AND key <> ${but?.key ?? ''}`,
    // Nothing says until when one can go that nobody has seen yet. It counts as if it went now, for as long as that is so. The clock of the network can be
    // some seconds ahead of ours.
    db<BesideRow[]>`
      SELECT 'day' AS counts, COALESCE(went, units) AS units, 0 AS back,
        CASE WHEN went IS NULL THEN now() ELSE LEAST(now(), COALESCE(to_timestamp(went_at), at)) END AS at, NULL::timestamptz AS until
      FROM sends WHERE user_id = ${userId} AND (went IS NULL OR COALESCE(to_timestamp(went_at), at) > now() - interval '2 days')
        AND NOT (wallet = ${but?.wallet ?? ''} AND number = ${but?.number ?? -1})`,
    // Whatever a promise for the same number doesn't count already: all of it, or what was signed for more than was promised. One that gives money back
    // counts nothing, and one that can't go at every moment at which this can doesn't count at all of them, so neither speaks for it.
    db<BesideRow[]>`
      SELECT 'day' AS counts, 0 AS back,
        CASE WHEN s.went IS NULL THEN GREATEST(now(), to_timestamp(s.valid_from + 1)) ELSE LEAST(now(), to_timestamp(s.went_at)) END AS at,
        CASE WHEN s.went IS NULL THEN to_timestamp(s.dies_at - 1) END AS until,
        CASE
          WHEN s.gives_back OR p.ended = 'final' THEN 0
          WHEN s.went IS NOT NULL THEN s.went
          WHEN p.id IS NULL OR p.refunds IS NOT NULL OR COALESCE(p.valid_from, 0) > COALESCE(s.valid_from, 0) OR p.dies_at < s.dies_at THEN s.units
          WHEN p.ended IS NULL THEN GREATEST(s.units - p.most, 0)
          WHEN p.ended = 'ran_out' THEN 0
          ELSE s.units END AS units
      FROM signatures s
      LEFT JOIN LATERAL (
        SELECT id, ended, refunds, valid_from, dies_at, (SELECT max(one) FROM unnest(signed) one) AS most FROM promises
        WHERE wallet = s.wallet AND nonce = s.nonce AND room <> 'save') p ON true
      WHERE s.user_id = ${userId} AND s.over_at IS NULL AND to_timestamp(COALESCE(s.went_at, s.dies_at)) > now() - interval '2 days'
        AND NOT (s.wallet = ${but?.wallet ?? ''} AND s.nonce = ANY (${but?.nonces ?? []}))`,
    db<{ now: Date }[]>`SELECT clock_timestamp() AS now`,
  ]);
  const now = (clock?.now ?? new Date()).getTime();
  const beside = [...elsewhere, ...sends, ...signatures].map(({ counts, units, back, at, until }): Elsewhere => ({
    counts,
    units: BigInt(units),
    back: BigInt(back),
    at: at.toISOString(),
    ...(until && { until: until.toISOString() }),
  }));
  const kept = recent.map((row) => keptOf(row, app.network.chainId));
  return { said: saidOf(payers[0]), counted: countedOf(kept, beside, now), bills: billsOf(beside, now), now };
}

/** What they allow at all, and what of theirs counts. Read under their lock. `but`: what is about to be promised. */
export async function allowed(tx: Db, app: App, { userId, but }: { userId: string; but: But }) {
  const { said, counted, now } = await read(tx, app, { userId, but });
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
  const { said, counted, now } = await read(db, app, { userId });
  return wardOf(said, counted, { now, most: app.most });
};
/**
 * What was signed and can still go, and stands in no line of a promise: there is none for its number, or one that is for less, for somebody else, for later
 * or for a shorter time. What nobody can hand in any more isn't here.
 */
async function signedAlone(db: Db, userId: string): Promise<SignedAlone[]> {
  const rows = await db<
    { wallet: string; nonce: string; pay_to: string; units: string; valid_from: bigint | null; dies_at: bigint; at: Date }[]
  >`
    SELECT s.wallet, s.nonce, s.pay_to, s.units, s.valid_from, s.dies_at, s.at FROM signatures s
    WHERE s.user_id = ${userId} AND s.went IS NULL AND s.over_at IS NULL AND to_timestamp(s.dies_at) > now()
      AND NOT EXISTS (
        SELECT 1 FROM promises p WHERE p.wallet = s.wallet AND p.nonce = s.nonce AND p.room <> 'save' AND (
          p.ended = 'final' OR (
            p.ended IS NULL AND (p.let_go_at IS NULL OR p.seen IS NOT NULL) AND p.pay_to = s.pay_to AND p.dies_at >= s.dies_at
            AND COALESCE(p.valid_from, 0) <= COALESCE(s.valid_from, 0) AND (SELECT max(one) FROM unnest(p.signed) one) >= s.units)))
    ORDER BY GREATEST(s.valid_from, extract(epoch FROM now())), s.at DESC, s.nonce`;
  return rows.map((one) => ({
    id: `signed/${one.wallet}:${one.nonce}`,
    wallet: one.wallet,
    to: one.pay_to,
    amount: toAmount(BigInt(one.units)),
    validFrom: one.valid_from === null ? null : toInstant(one.valid_from),
    diesAt: toInstant(one.dies_at),
    signedAt: one.at.toISOString(),
  }));
}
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
  signed: await signedAlone(db, userId),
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
    const { said, counted, now } = await read(tx, app, { userId });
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
export async function takeDay(
  app: App,
  asked: Left & { counts: Elsewhere['counts']; happened: boolean; lookup?: true | undefined },
): Promise<DayAnswer> {
  const { userId, key, amount, counts, happened } = asked;
  const units = toUnits(amount);
  try {
    return await app.sql.begin(async (tx) => {
      await tx`SELECT set_config('lock_timeout', '250ms', true), set_config('statement_timeout', '400ms', true)`;
      await onePerson(tx, userId);
      const [before] = await tx<ElsewhereRow[]>`SELECT * FROM elsewhere WHERE key = ${key}`;
      if (asked.lookup && before === undefined) throw new Refusal('money.not_found', 'No amount was counted under this name.');
      if (before !== undefined && (before.user_id !== userId || BigInt(before.units) !== units)) throw otherMove();
      if (before !== undefined && before.back === before.units)
        throw new Refusal('money.over', 'All of this came back. Another try takes another key.');
      const { said, counted, bills, now } = await read(tx, app, { userId });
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
interface Move {
  readonly key: string;
  readonly userId: string;
  readonly counts: Elsewhere['counts'];
  readonly units: bigint;
  /** Left out: it goes now. */
  readonly goes?: { readonly at: number; readonly last: number };
}
const put = async (tx: Db, row: Move): Promise<boolean> => {
  const [at, until] = [row.goes && new Date(row.goes.at), row.goes && new Date(row.goes.last)];
  const made = await tx`
    INSERT INTO elsewhere (key, user_id, counts, units, at, until)
    VALUES (${row.key}, ${row.userId}, ${row.counts}, ${row.units.toString()}, ${at ?? tx`now()`}, ${until ?? null})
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
  const isSeen = send !== null && (send.from === 'trading' || send.coin === null || app.network.isOurs(send.coin));
  return app.sql.begin(async (tx) => {
    await onePerson(tx, userId);
    const { said, counted, bills, now } = await read(tx, app, {
      userId,
      ...(send && { but: isSeen ? itself(send) : { wallet: '', key: unseenKey(send) } }),
    });
    if (said.offSince !== null) return { ...goes, no: 'off' as const };
    if (send === null || send.amount === null) return goes;
    if (!isSeen) return outOfSight(tx, { said, counted, now, bills, most: app.most }, { ...send, userId, amount: send.amount });
    if (send.from === 'signature') return signedFor(tx, { said, counted, now, bills, most: app.most }, { ...send, userId });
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
const itself = ({ from, wallet, nonce }: NonNullable<Leaves['send']>): But =>
  from === 'wallet' ? { wallet, number: nonce } : from === 'signature' ? { wallet, nonces: [nonce], andPromised: true } : { wallet };
/**
 * A payment that others hand in. It counts from the moment it may be signed, whoever takes a promise for it later or doesn't: whoever has the signature can
 * hand it in without us. The highest that was asked for under its number counts, once, until the network shows that nobody can take it any more.
 */
async function signedFor(
  tx: Db,
  { said, counted, now, most }: Now & { readonly most: App['most'] },
  { userId, wallet, nonce, ...one }: SignedPayment & { userId: string },
) {
  const [before] = await tx<
    {
      user_id: string;
      units: string;
      valid_from: bigint | null;
      dies_at: bigint;
      pay_to: string;
      gives_back: boolean;
      went: string | null;
    }[]
  >`
    SELECT user_id, units, valid_from, dies_at, pay_to, gives_back, went FROM signatures WHERE wallet = ${wallet} AND nonce = ${nonce}`;
  if (before !== undefined && before.user_id !== userId)
    throw new Refusal('money.input_invalid', 'This wallet belongs to somebody else here.');
  const [promised] = await tx<{ most: string | null; ended: string | null }[]>`
    SELECT (SELECT max(one) FROM unnest(signed) one) AS most, ended FROM promises WHERE wallet = ${wallet} AND nonce = ${nonce} AND room <> 'save'`;
  // Its number is used up for good, so whatever is signed under it now goes nowhere.
  if (promised?.ended === 'final' || (before !== undefined && before.went !== null)) return { no: null, left: null, again: null };
  const highest = (...all: readonly (string | bigint | null | undefined)[]) =>
    all.map((each) => BigInt(each ?? 0)).reduce((a, b) => (a > b ? a : b));
  const units = highest(toUnits(one.amount), before?.units);
  // One that can go at once can go before one for a later day.
  const from = one.validFrom === null || before?.valid_from === null ? null : toSeconds(one.validFrom);
  const validFrom = from !== null && before?.valid_from != null && before.valid_from < from ? before.valid_from : from;
  const limit = dayNow(said, { now, most });
  // The same number can have been signed for somebody else before, and that one can still go.
  const isOnlyBack = before === undefined || (before.gives_back && before.pay_to === one.to);
  const givesBack = isOnlyBack && units <= (await notGivenBack(tx, { wallet, to: one.to, nonce }));
  const asked = toSeconds(one.diesAt);
  const diesAt = before !== undefined && before.dies_at > asked ? before.dies_at : asked;
  const { ok, left, again } = takeElsewhere({
    limit,
    counted,
    units: givesBack ? 0n : highest(units, promised?.most),
    happened: givesBack,
    now,
    goes: canGo({ validFrom: validFrom === null ? null : toInstant(validFrom), diesAt: toInstant(diesAt) }, now),
  });
  if (!ok) return { no: 'over_day' as const, left, again };
  await tx`
    INSERT INTO signatures (wallet, nonce, user_id, units, valid_from, dies_at, pay_to, gives_back)
    VALUES (${wallet}, ${nonce}, ${userId}, ${units.toString()}, ${validFrom}, ${diesAt}, ${one.to}, ${givesBack})
    ON CONFLICT (wallet, nonce) DO UPDATE SET units = EXCLUDED.units, valid_from = EXCLUDED.valid_from,
      dies_at = EXCLUDED.dies_at, at = now(), over_at = NULL,
      pay_to = EXCLUDED.pay_to, gives_back = EXCLUDED.gives_back`;
  return { no: null, left, again: null };
}
/** How much of what somebody paid to this wallet, for good, hasn't gone back to them, been promised or been signed for it. A limit never stands in its way. */
async function notGivenBack(tx: Db, { wallet, to, nonce }: { wallet: string; to: string; nonce: string }): Promise<bigint> {
  const [row] = await tx<{ units: string }[]>`
    SELECT COALESCE((SELECT sum(seen_units) FROM promises WHERE wallet = ${to} AND pay_to = ${wallet} AND ended = 'final'), 0)
      - COALESCE((SELECT sum((SELECT max(one) FROM unnest(signed) one)) FROM promises
          WHERE wallet = ${wallet} AND pay_to = ${to} AND refunds IS NOT NULL AND nonce <> ${nonce} AND (ended IS NULL OR ended = 'final')
            AND NOT EXISTS (SELECT 1 FROM signatures s WHERE s.wallet = promises.wallet AND s.nonce = promises.nonce AND s.pay_to = ${to} AND s.gives_back AND s.over_at IS NULL AND s.units >= (SELECT max(one) FROM unnest(promises.signed) one))), 0)
      - COALESCE((SELECT sum(COALESCE(s.went, s.units)) FROM signatures s WHERE s.wallet = ${wallet} AND s.pay_to = ${to} AND s.gives_back AND s.over_at IS NULL
          AND s.nonce <> ${nonce}), 0) AS units`;
  return BigInt(row?.units ?? '0');
}
type Send = NonNullable<Leaves['send']>;
/** Its number belongs to one coin on one network, and the same number of another is another payment. */
const unseenKey = (send: Send): string => {
  const coin = send.from === 'trading' ? null : send.coin;
  return `${send.from}:${coin?.chainId}:${coin?.token}:${send.wallet}:${send.nonce}`;
};
/**
 * Dollars on a network, or of a kind, that nobody here looks at. So it counts for as long as it can still go and for a day after that, and nothing frees it
 * sooner: neither that it was never handed in nor that the network refused it. Under one number only one can go, so the highest counts, once.
 */
async function outOfSight(
  tx: Db,
  { said, counted, now, most }: Now & { readonly most: App['most'] },
  send: Exclude<Send, { from: 'trading' }> & { userId: string; amount: string },
) {
  const key = unseenKey(send);
  const [before] = await tx<(ElsewhereRow & { at: Date; until: Date | null })[]>`SELECT * FROM elsewhere WHERE key = ${key}`;
  if (before !== undefined && before.user_id !== send.userId)
    throw new Refusal('money.input_invalid', 'This wallet belongs to somebody else here.');
  const asked = send.from === 'signature' ? canGo(send, now) : { at: now, last: now };
  const goes = {
    at: Math.min(asked.at, before?.at.getTime() ?? asked.at),
    last: Math.max(asked.at, asked.last, before?.until?.getTime() ?? asked.last),
  };
  const units = [toUnits(send.amount), BigInt(before?.units ?? 0)].reduce((a, b) => (a > b ? a : b));
  const { ok, left, again } = takeElsewhere({ limit: dayNow(said, { now, most }), counted, units, happened: false, now, goes });
  if (!ok) return { no: 'over_day' as const, left, again };
  await tx`
    INSERT INTO elsewhere (key, user_id, counts, units, at, until)
    VALUES (${key}, ${send.userId}, 'day', ${units.toString()}, ${new Date(goes.at)}, ${new Date(goes.last)})
    ON CONFLICT (key) DO UPDATE SET units = EXCLUDED.units, at = EXCLUDED.at, until = EXCLUDED.until`;
  return { no: null, left, again: null };
}
/** No exchange takes an order later than this. One that could be handed in longer isn't one that the app made. */
const LONGEST_MS = 3 * DAY_MS;
/**
 * Trading pays somebody. The exchange takes each number of a wallet only once, so the same one asked for again is the same payment. It counts for
 * as long as the exchange would take it, also where it turned it down before: whoever has the signature could still hand it in.
 */
async function paidOut(
  tx: Db,
  { said, counted, now, most }: Now & { readonly most: App['most'] },
  one: { userId: string; wallet: string; nonce: number; to: string; amount: string; validFrom: string | null; diesAt: string },
) {
  const { userId, wallet, nonce, to } = one;
  const units = toUnits(one.amount);
  const key = `trading:${wallet}:${nonce}:${to}`;
  const [before] = await tx<ElsewhereRow[]>`SELECT * FROM elsewhere WHERE key LIKE ${`trading:${wallet}:${nonce}:%`}`;
  if (before !== undefined && (before.user_id !== userId || before.key !== key || BigInt(before.units) !== units)) throw otherMove();
  const can = canGo(one, now);
  // One whose time is over is only asked about: it goes nowhere, and counts as if it went now.
  const goes = { at: can.at, last: Math.max(can.at, can.last) };
  if (goes.last > now + LONGEST_MS) throw new Refusal('money.input_invalid', 'No exchange takes an order for that long.');
  const asking = {
    limit: dayNow(said, { now, most }),
    counted,
    goes,
    units: before === undefined ? units : 0n,
    happened: before !== undefined,
    now,
  };
  const { ok, left, again } = takeElsewhere(asking);
  if (!ok) return { no: 'over_day' as const, left, again };
  if (before === undefined && !(await put(tx, { key, userId, counts: 'day', units, goes }))) throw otherMove();
  return { no: null, left, again: null };
}

/** For the words on a page. Nothing waits for it, and it waits for nothing. */
export async function dayLeft(app: App, userId: string): Promise<{ day: DayLeft; bill: DayLeft }> {
  const { said, counted, bills, now } = await read(app.sql, app, { userId });
  return {
    day: { ...leftIn(dayNow(said, { now, most: app.most }), counted, now), ...(said.offSince !== null && { off: true }) },
    bill: leftIn(app.most.bills, bills, now),
  };
}

/** What of their day is left, for the words of a no. */
export const leftOf = ({ day: limit, counted, now }: { day: bigint | null; counted: readonly Counted[]; now: number }): string => {
  const used = usedAround(counted, now);
  return limit === null || used >= limit ? '0' : toAmount(limit - used);
};
