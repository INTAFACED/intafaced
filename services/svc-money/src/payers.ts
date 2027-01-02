import { hexOf, Refusal } from '@intafaced/feature-kit';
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
  type Sending,
  type SignedAlone,
  type SignedPayment,
  type Terms,
  type Ward,
  type WhatFor,
} from '@intafaced/money-contract';
import {
  billsOf,
  canGo,
  cardsPart,
  countedOf,
  countOf,
  DAY_MS,
  dayLeftOf,
  dayNow,
  joined,
  leftIn,
  NO_WAY,
  numberOf,
  receiptOf,
  takeChange,
  takeElsewhere,
  usedAround,
  wardOf,
  withDay,
  type AllOf,
  type Counted,
  type Elsewhere,
  type GoesBack,
  type Numbered,
  type Said,
  type SharedCard,
  type Way,
} from '@intafaced/money-contract/rules';
import { walletCardId } from '@intafaced/personal-pay-vault';
import type { App } from './app.js';
import { keptOf, withBack, type Db, type PromiseRow, type Tx } from './db.js';
import { proven } from './network-state.js';
import { goesBackOf, type RefundRow } from './refunds.js';
import { settleRaise, wentBefore } from './raises.js';
import { onePerson, saidOf, type PayerRow } from './said.js';
import { notice } from './tell.js';

/** What somebody has said about their own money, and what they can read about it. */

const PAGE = 50;

interface Now {
  readonly said: Said;
  /** Since when payments go again, if they were ever stopped. */
  readonly onSince: number | null;
  /** Every number of their wallets that can count, by its name. */
  readonly numbers: ReadonlyMap<string, Numbered>;
  /** What left their Spending or trading, and dollars that nobody here can look up. */
  readonly beside: readonly Elsewhere[];
  /** What shared cards can still take, now and on every later day. */
  readonly cards: readonly Counted[];
  /** What is promised with such a card and on its way, by its name, and what the cards could take without it. */
  readonly onTheWay: readonly string[];
  readonly room: readonly Counted[];
  readonly now: number;
}
/** What counts for the day. `but`: the numbers that are just being asked about. What stands under them is joined with what is asked, and never left out. */
const countedIn = ({ numbers, beside, cards, now }: Now, ...but: readonly string[]): Counted[] => [
  ...countedOf(
    [...numbers].filter(([name]) => !but.includes(name)).map(([, one]) => one),
    beside,
    now,
  ),
  ...cards,
];
const allOf = (it: Now): AllOf => ({ counted: countedIn(it), able: countedIn({ ...it, cards: it.room }, ...it.onTheWay) });
/** What of a signature counts for no limit, because it stays its person's own: this much, to this address and no longer. */
const ownOf = (to: string, units: bigint, diesAt: bigint): GoesBack => ({ to, units, diesAt: Number(diesAt) * 1000 });
/**
 * A number of the token, and one of the wallet's own transactions. Besides them, a payment with a card that its owner shared, whose number is that of the
 * cards' contract. Whoever signs can write the same 32 bytes into all of them, and into the name of a card, and the network still takes each, so none of
 * them ever speaks for another.
 */
const heldNumber = (wallet: string, nonce: string): string => `${wallet}/held/${nonce}`;
const tokenNumber = (wallet: string, nonce: string): string => `${wallet}:${nonce}`;
const ownNumber = (wallet: string, number: number | bigint): string => `${wallet}#${number}`;
interface SendRow {
  readonly wallet: string;
  readonly number: bigint;
  readonly pay_to: string | null;
  readonly units: string;
  readonly at: Date;
  readonly went: string | null;
  readonly went_at: bigint | null;
}
interface SignatureRow {
  readonly id: bigint;
  readonly wallet: string;
  readonly nonce: string;
  readonly pay_to: string;
  readonly units: string;
  readonly valid_from: bigint | null;
  readonly dies_at: bigint;
  readonly at: Date;
  readonly went: string | null;
  readonly went_to: string | null;
  /** It goes into their own protected account. */
  readonly stays_theirs: boolean;
  /** To a payment that the holder of a card of theirs signs. */
  readonly yes: boolean;
  readonly went_at: bigint | null;
}
interface BesideRow {
  readonly counts: Elsewhere['counts'];
  readonly units: string;
  readonly back: string;
  readonly at: Date;
  readonly until: Date | null;
}
/**
 * Signed by whoever holds somebody's card. The dollars are the card owner's, and the promise of them counts for that owner. That contract gives its yes only
 * while it brings them, so this signature takes nothing out of the wallet that signed.
 */
const withACard = (db: Db) => db`EXISTS (SELECT 1 FROM promises c WHERE c.by = signatures.wallet AND c.nonce = signatures.nonce
  AND c.pay_to = signatures.pay_to AND c.units = signatures.units AND NOT signatures.yes)`;
interface CardRow {
  readonly id: string;
  readonly wallet: string;
  readonly slot: string;
  readonly units: string | null;
  readonly over_at: Date | null;
}
interface CardPaidRow {
  readonly card: string;
  readonly wallet: string;
  readonly nonce: string;
  readonly pay_to: string;
  readonly units: string;
  readonly at: bigint;
  readonly sure: boolean;
  /** The card's owner signed a yes to this very payment, so it is none of those that the card makes by itself. */
  readonly asked: boolean;
}
/** What is about to be promised out of a wallet by whoever holds a card of it. `asked`: its owner has signed a yes to this one. */
interface Takes extends Pick<Terms, 'validFrom' | 'diesAt'> {
  readonly wallet: string;
  readonly nonce: string;
  readonly units: bigint;
  readonly asked: boolean;
}
/** What a wallet signed goes under its own number. A yes to a payment that the holder of its card signs has that payment's. */
const signedName = (wallet: string, nonce: string, yes: boolean): string => (yes ? heldNumber : tokenNumber)(wallet, nonce);
const askedFor = (db: Db, wallet: ReturnType<Db>, nonce: ReturnType<Db>) =>
  db`EXISTS (SELECT 1 FROM signatures y WHERE y.wallet = ${wallet} AND y.nonce = ${nonce} AND y.yes)`;
const secondsOf = (at: bigint | null): string | null => (at === null ? null : toInstant(at));
/**
 * By the clock of the database, which is one for all of us. What can still go is decided by the network's. `but`: a move that nobody here can look up, and
 * that is asked about again. It counts as what is asked. `at`: the moment of a look that this one is held against.
 */
async function read(
  db: Db,
  app: App,
  { userId, but, takes = [], at }: { userId: string; but?: string; takes?: readonly Takes[]; at?: number },
): Promise<Now> {
  const { cards: cardsAt } = app.network;
  const [payers, recent, elsewhere, sends, signatures, refunds, [clock], cards, cardPaid, going] = await Promise.all([
    db<PayerRow[]>`SELECT * FROM payers WHERE user_id = ${userId}`,
    // `countOf` decides. These are all that it can count: whatever can still go, however long ago it was agreed to, and what went in the last two days.
    db<PromiseRow[]>`
      SELECT *, ${withBack(db)} FROM promises WHERE user_id = ${userId}
        AND (ended IS NULL OR to_timestamp(COALESCE(seen_at, other_at)) > now() - interval '2 days')`,
    db<BesideRow[]>`
      SELECT counts, units, back, at, until FROM elsewhere
      WHERE user_id = ${userId} AND COALESCE(until, at) > now() - interval '2 days' AND key <> ${but ?? ''}`,
    db<SendRow[]>`
      SELECT * FROM sends WHERE user_id = ${userId} AND (went IS NULL OR COALESCE(to_timestamp(went_at), at) > now() - interval '2 days')`,
    db<SignatureRow[]>`
      SELECT * FROM signatures WHERE user_id = ${userId} AND over_at IS NULL AND NOT ${withACard(db)}
        AND (went IS NULL OR to_timestamp(went_at) > now() - interval '2 days')`,
    // What came in can still be taken back until it is sure, and then what goes out is a payment like any other.
    db<RefundRow[]>`
      SELECT * FROM refunds WHERE user_id = ${userId} AND sure AND over_at IS NULL AND (went IS NULL OR to_timestamp(went_at) > now() - interval '3 days')`,
    db<{ now: Date; final: bigint | null }[]>`
      SELECT clock_timestamp() AS now, (SELECT final_time FROM network) AS final`,
    db<CardRow[]>`SELECT * FROM cards WHERE user_id = ${userId} AND over_at IS NULL ORDER BY id`,
    db<CardPaidRow[]>`
      SELECT p.*, c.wallet, ${askedFor(db, db`c.wallet`, db`p.nonce`)} AS asked FROM card_payments p JOIN cards c ON c.id = p.card
      WHERE c.user_id = ${userId} AND to_timestamp(p.at) > now() - interval '2 days'`,
    // With a card, by itself, and on its way. In every such payment the cards' own contract is the one that pays.
    db<{ wallet: string; nonce: string }[]>`
      SELECT p.wallet, p.nonce FROM promises p
      WHERE p.user_id = ${userId} AND p.by = ${cardsAt} AND p.ended IS NULL AND p.let_go_at IS NULL AND NOT ${askedFor(db, db`p.wallet`, db`p.nonce`)}`,
  ]);
  const now = at ?? (clock?.now ?? new Date()).getTime();
  const final = clock?.final ?? 0n;
  const all = new Map<string, Numbered[]>();
  const add = (name: string, one: Partial<Numbered>) => all.set(name, [...(all.get(name) ?? []), { ...NO_WAY, ...one }]);
  // The clock of the network can be some seconds ahead of ours.
  const went = (units: string | null, { to, at }: { to: string | null; at: number }): Numbered['went'] =>
    units === null ? null : { to, units: BigInt(units), at: Math.min(now, at) };
  for (const row of recent)
    add((row.by === null ? tokenNumber : heldNumber)(row.wallet, row.nonce), numberOf(keptOf(row, app.network.chainId), now));
  for (const { wallet, nonce, pay_to: to, units, at, sure } of cardPaid)
    add(
      heldNumber(wallet, nonce),
      sure ? { went: went(units, { to, at: Number(at) * 1000 }) } : { ways: [{ at: now, last: now, to, units: BigInt(units) }] },
    );
  for (const row of signatures) {
    if (row.pay_to === cardsAt) continue;
    const { valid_from: from, dies_at: until } = row;
    // As of a final block it was too late for it, so nobody can hand it in any more.
    const way: Way = { ...canGo({ validFrom: secondsOf(from), diesAt: toInstant(until) }, now), to: row.pay_to, units: BigInt(row.units) };
    add(signedName(row.wallet, row.nonce, row.yes), {
      ways: until <= final ? [] : [way],
      back: row.stays_theirs ? ownOf(row.pay_to, BigInt(row.units), until) : null,
      went: went(row.went, { to: row.went_to, at: Number(row.went_at) * 1000 }),
    });
  }
  // Nothing says until when one can go that nobody has seen yet, and a node that didn’t take it proves nothing: whoever has what was signed can hand it in
  // anywhere. So no word of ours frees it, and only the network does: by its number, which it takes once.
  for (const row of sends)
    add(ownNumber(row.wallet, row.number), {
      ways: [{ at: now, last: now, hangs: true, to: row.pay_to, units: BigInt(row.units) }],
      went: went(row.went, { to: null, at: row.went_at === null ? row.at.getTime() : Number(row.went_at) * 1000 }),
    });
  for (const row of refunds) add(tokenNumber(row.wallet, row.nonce), { back: goesBackOf(row) });
  const numbers = new Map([...all].map(([name, its]) => [name, joined(its)]));
  // A card gets its part back in the very moment in which what it paid by itself stops counting, so the two are one and the same line here.
  const stands = ({ wallet, nonce }: { wallet: string; nonce: string }): Counted[] => {
    const one = countOf(numbers.get(heldNumber(wallet, nonce)) ?? NO_WAY);
    return one === null ? [] : [one];
  };
  const shared = cards.map(({ id, wallet, slot, units }): SharedCard => {
    const signed = signatures.filter((row) => row.pay_to === cardsAt && row.wallet === wallet && row.nonce === slot);
    return {
      wallet,
      limit: [units ?? '0', ...signed.map((row) => row.units)].map(BigInt).reduce((a, b) => (a > b ? a : b)),
      // What came back of it is still a part of the limit at its contract.
      took: cardPaid
        .filter((row) => row.card === id && !row.asked)
        .flatMap((row) => stands(row).map((one) => (row.sure ? { ...one, units: BigInt(row.units) } : one))),
    };
  });
  const onTheWay = [
    ...takes.filter(({ asked }) => !asked).map((one) => ({ ...canGo(one, now), ...one })),
    ...going
      .filter(({ nonce }) => !cardPaid.some((row) => row.nonce === nonce))
      .flatMap((row) => stands(row).map((one) => ({ ...one, ...row }))),
  ];
  return {
    said: saidOf(payers[0]),
    onSince: payers[0]?.on_since?.getTime() ?? null,
    numbers,
    beside: elsewhere.map(({ counts, units, back, at, until }) => ({
      counts,
      units: BigInt(units),
      back: BigInt(back),
      at: at.toISOString(),
      ...(until && { until: until.toISOString() }),
    })),
    cards: cardsPart(shared, onTheWay, now),
    onTheWay: onTheWay.map(({ wallet, nonce }) => heldNumber(wallet, nonce)),
    room: cardsPart(shared, [], now),
    now,
  };
}

/** What they allow at all, and what of theirs counts. Read under their lock. `takes`: what is about to be promised. */
export async function allowed(
  tx: Db,
  app: App,
  {
    userId,
    wallet,
    takes,
  }: {
    userId: string;
    wallet: string;
    takes: readonly ({ readonly nonce: string; readonly by: string | null; readonly units: bigint } & Pick<
      Terms,
      'validFrom' | 'diesAt'
    >)[];
  },
) {
  const held = takes.filter(({ by }) => by === app.network.cards);
  // What stands already is read with everything else, and counts or is over by itself.
  const fresh =
    held.length === 0
      ? []
      : await tx<{ nonce: string; asked: boolean }[]>`
          SELECT t.nonce, ${askedFor(tx, tx`${wallet}`, tx`t.nonce`)} AS asked FROM unnest(${held.map(({ nonce }) => nonce)}::text[]) t(nonce)
          WHERE NOT EXISTS (SELECT 1 FROM promises p WHERE p.wallet = ${wallet} AND p.nonce = t.nonce)`;
  // What a card pays by itself is a part of its limit, and that counts already.
  const it = await read(tx, app, {
    userId,
    takes: held.flatMap(({ nonce, units, validFrom, diesAt }) =>
      fresh.filter((row) => row.nonce === nonce).map(({ asked }) => ({ wallet, nonce, units, validFrom, diesAt, asked })),
    ),
  });
  const names = new Map(takes.map(({ nonce, by }) => [nonce, (by === null ? tokenNumber : heldNumber)(wallet, nonce)] as const));
  const { said, onSince, now } = it;
  return {
    off: said.offSince !== null,
    onSince,
    day: dayNow(said, app),
    counted: countedIn(it, ...names.values()),
    under: new Map([...names].map(([nonce, name]) => [nonce, it.numbers.get(name) ?? NO_WAY] as const)),
    all: countedIn(it),
    now,
  };
}

// A wallet card purchase and its return belong to different rooms. Only the network's
// final, matching return to the original wallet joins their receipts.
const cardReturns = (db: Db) => db`
  FROM promises sale
  JOIN refunds r ON r.came_from = COALESCE(sale.by, sale.wallet) AND r.came_nonce = sale.nonce
  JOIN promises ret ON ret.wallet = r.wallet AND ret.nonce = r.nonce
  WHERE sale.room = 'people-pay' AND sale.kind = 'purchase' AND sale.key LIKE 'spend:%'
    AND ret.room = 'get-paid' AND ret.kind = 'refund' AND ret.pay_to = sale.wallet
    AND r.sure AND r.over_at IS NULL AND r.went = ret.seen_units AND ret.ended = 'final'`;

/** What gave money back of these, by the payment that it gives back. */
async function receiptsOf(db: Db, app: App, rows: readonly PromiseRow[]): Promise<Receipt[]> {
  const keys = rows.map((row) => row.key);
  const back = keys.length === 0 ? [] : await db<PromiseRow[]>`SELECT * FROM promises WHERE refunds IN ${db(keys)} ORDER BY id`;
  const ids = rows.filter((one) => one.room === 'people-pay' && one.kind === 'purchase').map((one) => one.id);
  const card =
    ids.length === 0
      ? []
      : await db<(PromiseRow & { sale_id: bigint })[]>`
    SELECT ret.*, sale.id AS sale_id ${cardReturns(db)} AND sale.id IN ${db(ids)} ORDER BY ret.id`;
  const time = app.head?.newest.time ?? BigInt(Math.floor(Date.now() / 1000));
  return rows.map((row) =>
    receiptOf(
      keptOf(row, app.network.chainId),
      [...back.filter((one) => one.room === row.room && one.refunds === row.key), ...card.filter((one) => one.sale_id === row.id)].map(
        (one) => keptOf(one, app.network.chainId),
      ),
      time,
    ),
  );
}

export async function receipts(app: App, userId: string, before: string | undefined): Promise<Receipts> {
  if (before !== undefined && !/^\d{1,18}$/.test(before)) throw new Refusal('money.input_invalid', 'There is no such page.');
  const { sql } = app;
  const rows = await sql<PromiseRow[]>`
    SELECT *, ${withBack(sql)} FROM promises WHERE user_id = ${userId} ${before === undefined ? sql`` : sql`AND id < ${before}`}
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
    SELECT *, ${withBack(sql)} FROM promises WHERE user_id = ${userId} AND (
      id IN (SELECT id FROM its)
      OR (room, key) IN (SELECT room, refunds FROM its)
      OR id IN (SELECT sale.id ${cardReturns(sql)} AND ret.id IN (SELECT id FROM its))
      OR (room, key) IN (SELECT room, key FROM came_back WHERE tx = ${tx}))`;
  const all = await receiptsOf(sql, app, rows);
  const isIn = (one: Receipt): boolean => one.fact?.id.split(':')[1] === tx;
  return { paid: all.filter(isIn), refundOf: all.filter((one) => !isIn(one)) };
}

const ward = async (db: Db, app: App, userId: string): Promise<Ward> => {
  const it = await read(db, app, { userId });
  return wardOf(it.said, countedIn(it), { now: it.now, most: app.most });
};
/**
 * What was signed and can still go, and stands in no line of a promise: there is none for its number, or one that is for less, for somebody else, for later
 * or for a shorter time. What nobody can hand in any more isn't here, as the network's last final block says it and not our own clock.
 */
async function signedAlone(db: Db, { network }: App, userId: string): Promise<SignedAlone[]> {
  // A card that they shared is no payment. What somebody pays with it stands here by itself.
  const { cards } = network;
  const rows = await db<SignatureRow[]>`
    SELECT s.* FROM signatures s
    WHERE s.pay_to <> ${cards} AND NOT EXISTS (SELECT 1 FROM promises c WHERE c.by = s.wallet AND c.nonce = s.nonce AND c.pay_to = s.pay_to AND c.units = s.units AND NOT s.yes) AND s.user_id = ${userId} AND s.went IS NULL AND NOT s.seen AND s.over_at IS NULL AND s.dies_at > COALESCE((SELECT final_time FROM network), 0)
      AND NOT EXISTS (
        SELECT 1 FROM promises p WHERE p.wallet = s.wallet AND p.nonce = s.nonce AND p.room <> 'save' AND (p.by IS NULL) = (NOT s.yes) AND (
          p.ended = 'final' OR (
            p.ended IS NULL AND p.pay_to = s.pay_to AND p.dies_at >= s.dies_at
            AND COALESCE(p.valid_from, 0) <= COALESCE(s.valid_from, 0) AND (SELECT max(one) FROM unnest(p.signed) one) >= s.units)))
    ORDER BY GREATEST(s.valid_from, extract(epoch FROM now())), s.at DESC, s.id`;
  // To the same one, for no less, no later and no shorter: then the other line says all that this one could.
  const says = (one: SignatureRow, other: SignatureRow): boolean =>
    one.wallet === other.wallet &&
    one.nonce === other.nonce &&
    one.pay_to === other.pay_to &&
    one.yes === other.yes &&
    BigInt(one.units) >= BigInt(other.units) &&
    one.dies_at >= other.dies_at &&
    (one.valid_from ?? 0n) <= (other.valid_from ?? 0n);
  return rows
    .filter((row) => !rows.some((one) => one.id !== row.id && says(one, row)))
    .map((one) => ({
      id: `signed/${one.id}`,
      wallet: one.wallet,
      to: one.pay_to,
      amount: toAmount(BigInt(one.units)),
      validFrom: secondsOf(one.valid_from),
      diesAt: toInstant(one.dies_at),
      signedAt: one.at.toISOString(),
    }));
}
/** What the wallet was let send by itself, and the network hasn't shown. */
async function sending(db: Db, userId: string): Promise<Sending[]> {
  const rows = await db<(SendRow & { id: bigint })[]>`
    SELECT * FROM sends WHERE user_id = ${userId} AND went IS NULL AND NOT seen ORDER BY at DESC, id`;
  return rows.map(({ id, wallet, pay_to: to, units, at }) => ({
    id: `sending/${id}`,
    wallet,
    to,
    amount: toAmount(BigInt(units)),
    askedAt: at.toISOString(),
  }));
}
const opened = async (db: Db, app: App, userId: string): Promise<OpenPayments> => ({
  ward: await ward(db, app, userId),
  open: await receiptsOf(
    db,
    app,
    // What can go now first, and then what begins later, the nearest first.
    await db<PromiseRow[]>`
      SELECT *, ${withBack(db)} FROM promises WHERE user_id = ${userId} AND ended IS NULL AND (let_go_at IS NULL OR seen IS NOT NULL)
      ORDER BY GREATEST(valid_from, extract(epoch FROM now())), id DESC`,
  ),
  signed: await signedAlone(db, app, userId),
  sending: await sending(db, userId),
});
export async function open(app: App, userId: string): Promise<OpenPayments> {
  await settleRaise(app, userId);
  return opened(app.sql, app, userId);
}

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
    await tx`UPDATE payers SET on_since = CASE WHEN off_since IS NULL THEN on_since ELSE now() END, off_since = NULL WHERE user_id = ${userId}`;
    // Whoever has their phone could press this, so its owner hears of it.
    if (was?.off_since) await notice(tx, { key: `on:${userId}:${was.off_since.getTime()}`, user_id: userId, kind: 'payments_on' });
    return ward(tx, app, userId);
  });
}
/** Nobody asks for more while their account is stopped, and nobody gets more while it can't be said. */
async function notFrozen(app: App, userId: string): Promise<void> {
  const stopped = await app.freeze.paused(userId).catch((err: unknown) => {
    app.log.warn({ err }, 'nobody could say whether an account is stopped, so its limit stays');
    throw new Refusal('money.unseen', 'Nobody can say right now whether your account is frozen, so your limit stays as it is.');
  });
  if (stopped.now) throw new Refusal('money.frozen', 'Your account is frozen, so your limit can’t go up.');
}
export async function day(app: App, userId: string, amount: string | null): Promise<Ward> {
  await settleRaise(app, userId);
  return app.sql.begin(async (tx) => {
    await onePerson(tx, userId);
    const it = await read(tx, app, { userId });
    const { said, now } = it;
    const asks = (unheard: boolean) => withDay(said, amount === null ? null : toUnits(amount), { now, most: app.most, unheard });
    let then = asks(false);
    let second = false;
    const raises = then !== said && then.next !== null;
    // Asked only now, after the moment from which the day is counted: a freeze that comes after this answer is later than that, so it ends the raise.
    if (raises) {
      const [unheard] = await Promise.all([wentBefore(app, userId, now), notFrozen(app, userId)]);
      then = asks(unheard);
      second = unheard;
    }
    const row = [
      then.day?.toString() ?? null,
      then.next?.day?.toString() ?? null,
      then.next?.from ?? null,
      then.next?.asked ?? null,
    ] as const;
    await tx`
      INSERT INTO payers (user_id, day_units, next_units, next_from, next_asked) VALUES (${userId}, ${row[0]}, ${row[1]}, ${row[2]}, ${row[3]})
      ON CONFLICT (user_id) DO UPDATE SET day_units = ${row[0]}, next_units = ${row[1]}, next_from = ${row[2]}, next_asked = ${row[3]}`;
    // Another one, or none: nobody has been told of it yet.
    if (raises || then.next === null)
      await tx`UPDATE payers SET next_told = NULL, next_second = ${second && then.next !== null} WHERE user_id = ${userId}`;
    // The 24 hours until it holds are only worth something to an owner who hears of it.
    if (raises && then.next !== null)
      await notice(tx, {
        key: `limit:${userId}:${then.next.from}`,
        user_id: userId,
        kind: 'higher_limit',
        units: then.next.day ?? app.most.day,
        from: new Date(then.next.from),
      });
    return wardOf(then, countedIn(it), { now, most: app.most });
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
      const it = await read(tx, app, { userId });
      const { said, now } = it;
      const [limit, all] = counts === 'day' ? [dayNow(said, app), countedIn(it)] : [app.most.bills, billsOf(it.beside, now)];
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
  await settleRaise(app, userId, { dueOnly: true });
  const goes = { no: null, left: null, again: null };
  const isSeen = send !== null && (send.from === 'trading' || send.coin === null || app.network.isOurs(send.coin));
  return app.sql.begin(async (tx) => {
    await onePerson(tx, userId);
    const it = await read(tx, app, { userId, ...(send && !isSeen && { but: unseenKey(send) }) });
    if (it.said.offSince !== null) return { ...goes, no: 'off' as const };
    if (send === null || send.amount === null) return goes;
    const day = { ...it, most: app.most };
    // Nobody here looks at that coin, so nobody would count it either.
    if (!isSeen && send.from === 'signature' && send.staysTheirs) return goes;
    if (!isSeen) return outOfSight(tx, day, { ...send, userId, amount: send.amount });
    if (send.from === 'signature') return signedFor(tx, app, day, { ...send, userId });
    if (send.from === 'trading') return paidOut(tx, day, { ...send, userId, amount: send.amount });
    return sendsItself(tx, day, { ...send, userId, amount: send.amount });
  });
}
type Day = Now & { readonly most: App['most'] };
const notTheirs = () => new Refusal('money.input_invalid', 'This wallet belongs to somebody else here.');
/** One more way under a number. The number counts once, for the dearest of all that can still go under it. */
function oneMore(it: Day, name: string, way: Way, own: GoesBack | null = null) {
  const number = it.numbers.get(name) ?? NO_WAY;
  const count = countOf({ ...number, ways: [...number.ways, way], back: number.back ?? own });
  return takeElsewhere({
    limit: dayNow(it.said, it),
    counted: countedIn(it, name),
    units: count?.units ?? 0n,
    // It only gives back or stays theirs, so no limit stands in its way.
    happened: count === null,
    now: it.now,
    ...(count !== null && !count.hangs && { goes: count }),
  });
}
async function sendsItself(tx: Db, it: Day, one: { userId: string; wallet: string; nonce: number; to: string; amount: string }) {
  const { userId, wallet, nonce, to } = one;
  const known = await proven(tx);
  if (known === null) throw new Refusal('money.unseen', 'Nobody has seen the network yet, and nothing was counted.');
  const before = await tx<(SendRow & { user_id: string })[]>`SELECT * FROM sends WHERE wallet = ${wallet} AND number = ${nonce}`;
  if (before.some((row) => row.user_id !== userId)) throw notTheirs();
  // Its number is gone for good, so whatever is signed under it now goes nowhere.
  if (before.some((row) => row.went !== null)) return { no: null, left: null, again: null };
  const units = toUnits(one.amount);
  const { ok, left, again } = oneMore(it, ownNumber(wallet, nonce), { at: it.now, last: it.now, hangs: true, to, units });
  if (!ok) return { no: 'over_day' as const, left, again };
  await tx`
    INSERT INTO sends (wallet, number, user_id, units, after_block, pay_to)
    VALUES (${wallet}, ${nonce}, ${userId}, ${units.toString()}, ${known.final.number}, ${to})
    ON CONFLICT (wallet, number, pay_to, units, try) DO UPDATE SET at = now()`;
  return { no: null, left, again: null };
}
/**
 * A payment that others hand in. It counts from the moment it may be signed, whoever takes a promise for it later or doesn't: whoever has the signature can
 * hand it in without us. Each one that was signed is kept as it was signed, until the network shows that nobody can take it any more.
 */
async function signedFor(tx: Tx, app: App, it: Day, asked: SignedPayment & { userId: string }) {
  const { userId, wallet, nonce, staysTheirs, yes = false, ...one } = asked;
  const goesNowhere = { no: null, left: null, again: null };
  const [before] = await tx<{ theirs: boolean | null; used: boolean | null }[]>`
    SELECT bool_and(user_id = ${userId}) AS theirs, bool_or(used) AS used FROM (
      SELECT user_id, went IS NOT NULL AS used FROM signatures WHERE wallet = ${wallet} AND nonce = ${nonce}
      UNION ALL
      SELECT user_id, ended IS NOT NULL AND ended IN ('final', 'stopped') FROM promises
      WHERE wallet = ${wallet} AND nonce = ${nonce} AND room <> 'save' AND by IS NULL) its`;
  if (before?.theirs === false) throw notTheirs();
  const units = toUnits(one.amount);
  const keep = async (db: Db): Promise<void> => {
    await db`
      INSERT INTO signatures (wallet, nonce, user_id, units, valid_from, dies_at, pay_to, stays_theirs, yes)
      VALUES (${wallet}, ${nonce}, ${userId}, ${units.toString()}, ${one.validFrom === null ? null : toSeconds(one.validFrom)},
        ${toSeconds(one.diesAt)}, ${one.to}, ${staysTheirs === true}, ${yes})
      ON CONFLICT (wallet, nonce, pay_to, units, valid_from, dies_at, yes)
        DO UPDATE SET at = now(), over_at = NULL, stays_theirs = excluded.stays_theirs`;
  };
  // A card, and a yes to a payment with one, go under no number of this wallet: they only can look the same.
  if (one.to === app.network.cards)
    return ifItFits(tx, app, { it, userId, stays: true }, async (db) => {
      await keepCard(db, { userId, wallet, slot: nonce });
      await keep(db);
    });
  if (yes) {
    // The card has paid that one for good, by itself or with a yes, so another one goes nowhere.
    const [paid] =
      await tx`SELECT 1 FROM card_payments p JOIN cards c ON c.id = p.card WHERE c.wallet = ${wallet} AND p.nonce = ${nonce} AND p.sure`;
    return paid ? goesNowhere : ifItFits(tx, app, { it, userId, stays: false }, keep);
  }
  // Its number is used up for good, so whatever is signed under it now goes nowhere.
  if (before?.used) return goesNowhere;
  // Only the very payment that is promised out of the card owner's wallet. Whatever else they sign under its number leaves their own.
  const [card] =
    await tx`SELECT 1 FROM promises WHERE by = ${wallet} AND nonce = ${nonce} AND pay_to = ${one.to} AND units = ${units.toString()}`;
  if (card) return goesNowhere;
  const own = staysTheirs ? ownOf(one.to, units, toSeconds(one.diesAt)) : null;
  const { ok, left, again } = oneMore(it, tokenNumber(wallet, nonce), { ...canGo(one, it.now), to: one.to, units }, own);
  if (!ok) return { no: 'over_day' as const, left, again };
  await keep(tx);
  return { no: null, left, again: null };
}
class NoRoom extends Error {
  constructor(readonly answer: { no: 'over_day'; left: string | null; again: string | null }) {
    super('over_day');
  }
}
/**
 * A card that is shared or gets another limit, and a yes to a payment with one, change what cards can take beside them. So it is written down, all of it is
 * read again as it is then, and where that is more than fits nothing was written.
 */
async function ifItFits(
  tx: Tx,
  app: App,
  { it, userId, stays }: { it: Day; userId: string; stays: boolean },
  write: (db: Db) => Promise<void>,
) {
  try {
    return await tx.savepoint(async (db) => {
      await write(db);
      const then = await read(db, app, { userId, at: it.now });
      const { ok, left, again } = takeChange({
        limit: dayNow(it.said, it),
        before: allOf(it),
        after: allOf(then),
        now: it.now,
        stays,
      });
      if (!ok) throw new NoRoom({ no: 'over_day', left, again });
      return { no: null, left, again: null };
    });
  } catch (err) {
    if (err instanceof NoRoom) return err.answer;
    throw err;
  }
}
/** From now on it counts for as long as it lives, and the network says how long that is. */
async function keepCard(tx: Db, { userId, wallet, slot }: { userId: string; wallet: string; slot: string }): Promise<void> {
  const known = await proven(tx);
  if (known === null) throw new Refusal('money.unseen', 'Nobody has seen the network yet, and nothing was counted.');
  await tx`
    INSERT INTO cards (id, wallet, slot, user_id, looked)
    VALUES (${walletCardId(hexOf(wallet), hexOf(slot))}, ${wallet}, ${slot}, ${userId}, ${known.final.number})
    ON CONFLICT (id) DO UPDATE SET over_at = NULL`;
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
async function outOfSight(tx: Db, it: Day, send: Exclude<Send, { from: 'trading' }> & { userId: string; amount: string }) {
  const { said, now, most } = it;
  const key = unseenKey(send);
  const [before] = await tx<(ElsewhereRow & { at: Date; until: Date | null })[]>`SELECT * FROM elsewhere WHERE key = ${key}`;
  if (before !== undefined && before.user_id !== send.userId) throw notTheirs();
  const asked = send.from === 'signature' ? canGo(send, now) : { at: now, last: now };
  const goes = {
    at: Math.min(asked.at, before?.at.getTime() ?? asked.at),
    last: Math.max(asked.at, asked.last, before?.until?.getTime() ?? asked.last),
  };
  const units = [toUnits(send.amount), BigInt(before?.units ?? 0)].reduce((a, b) => (a > b ? a : b));
  const { ok, left, again } = takeElsewhere({
    limit: dayNow(said, { most }),
    counted: countedIn(it),
    units,
    happened: false,
    now,
    goes,
  });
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
  it: Day,
  one: { userId: string; wallet: string; nonce: number; to: string; amount: string; validFrom: string | null; diesAt: string },
) {
  const { said, now, most } = it;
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
    limit: dayNow(said, { most }),
    counted: countedIn(it),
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
  await settleRaise(app, userId, { dueOnly: true });
  const it = await read(app.sql, app, { userId });
  const { said, now } = it;
  return {
    day: dayLeftOf(said, countedIn(it), { now, most: app.most }),
    bill: leftIn(app.most.bills, billsOf(it.beside, now), now),
  };
}

/** What of their day is left, for the words of a no. */
export const leftOf = ({ day: limit, counted, now }: { day: bigint | null; counted: readonly Counted[]; now: number }): string => {
  const used = usedAround(counted, now);
  return limit === null || used >= limit ? '0' : toAmount(limit - used);
};
