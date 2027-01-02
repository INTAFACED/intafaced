import { randomUUID } from 'node:crypto';
import { messageOf, type Held } from '@intafaced/feature-kit';
import { MoneyUnanswered, toAmount, toInstant, type Terms } from '@intafaced/money-contract';
import { keccak256, toHex, type Address, type Hex } from 'viem';
import type { App } from './app.js';
import { onePersonAtATime, transact, type Db, type MoveRow, type PersonRow, type PlanRow } from './db.js';
import { pauseOf } from './held.js';
import type { Head } from './network.js';
import { besideOf, canLeave, canPut, goingIn, isSame, mayCome, openMoves, pictureOf, purseOf, type Picture } from './holding.js';

const runOf = (id: string): Hex => keccak256(toHex(`intafaced/savings/run/${id}`));
const keyOf = (id: string): string => `save:${id}`;

export interface NewMove {
  readonly way: 'in' | 'out';
  readonly because: 'level' | 'payment' | 'off';
  readonly units: bigint;
  readonly everything?: boolean;
  /** Less than this is no use to whoever waits for it. Without it: all of `units`. */
  readonly least?: bigint;
}
/** The network's last block can be a while ago, and a time counted from there can be over before anything is handed in. */
export function nowBy({ newest }: Head): bigint {
  const now = BigInt(Math.floor(Date.now() / 1_000));
  return now > newest.time ? now : newest.time;
}
/**
 * One that was given up and can still happen, and that would do as well: it brings no less than is needed and no more than is meant to come. What takes over
 * its number takes over all that was ever sent under it, and our contract takes a number once. So of the two only one happens, whichever it is.
 *
 * With any other amount it stays what it is, and what it could still take of the savings can't come out for something else before it is over. So does one
 * that was signed for another contract of ours: each takes a number once, and both of them would take this one.
 */
export const heirTo = (picture: Picture, { units, least = units }: Pick<NewMove, 'units' | 'least'>): MoveRow | undefined =>
  mayCome(picture).find(
    (one) => one.way === 'out' && one.savings === picture.plan?.savings && BigInt(one.least) >= least && BigInt(one.units) <= units,
  );
/** Written down before anything is sent, so a crash at any point leaves a trace that the next round goes by. */
export async function write(app: App, tx: Db, { picture, move }: { picture: Picture; move: NewMove }): Promise<string> {
  const { plan, person, head } = picture;
  if (plan === undefined) throw new Error('a move without a plan');
  const id = randomUUID();
  const before = nowBy(head) + BigInt(app.settings.env.SAVINGS_MOVE_SECONDS);
  const heir = move.way === 'in' ? undefined : heirTo(picture, move);
  const [left] =
    heir === undefined
      ? []
      : await tx<Pick<MoveRow, 'id' | 'run' | 'sent_tx' | 'sent_nonce'>[]>`
          SELECT id, run, sent_tx, sent_nonce FROM moves m WHERE id = ${heir.id} AND over IS NULL
            AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.run = m.run AND r.wallet = m.wallet AND r.way = m.way) FOR UPDATE`;
  if (left) await tx`UPDATE moves SET over = gave_up, run = ${runOf(`${left.id}/given up`)} WHERE id = ${left.id}`;
  await tx`INSERT INTO moves (id, user_id, plan_id, wallet, way, everything, because, units, least, run, sent_tx, sent_nonce, before)
    VALUES (${id}, ${person.user_id}, ${plan.id}, ${person.wallet}, ${move.way}, ${move.everything ?? false}, ${move.because}, ${move.units.toString()},
      ${(move.least ?? move.units).toString()}, ${left?.run ?? runOf(id)}, ${left?.sent_tx ?? null}, ${left?.sent_nonce ?? null}, ${before})`;
  return id;
}

// ---------------------------------------------------------------- promises

export const termsOf = (move: Pick<MoveRow, 'id' | 'units' | 'run' | 'before'>, savings: Address): Terms => ({
  key: keyOf(move.id),
  amount: toAmount(BigInt(move.units)),
  to: savings,
  toUser: null,
  nonce: move.run,
  validFrom: null,
  diesAt: toInstant(move.before),
  what: { kind: 'saving', title: 'Into your savings', payee: null },
  refunds: null,
});
/**
 * Before anything goes in: what is on its way into savings can't be paid to somebody at the same time. True: it may be sent. The same question again is
 * the same promise, so an answer that got lost costs nothing.
 */
export async function promise(app: App, move: MoveRow): Promise<boolean> {
  if (move.promised_at !== null) return true;
  const { sql, money, network } = app;
  try {
    const said = await money.take({ userId: move.user_id, wallet: move.wallet, takes: [termsOf(move, network.of(move))] });
    if (said.ok) {
      const [kept] = await sql`UPDATE moves SET promised_at = now() WHERE id = ${move.id} AND over IS NULL RETURNING id`;
      // They switched it off while it was asked for.
      if (kept === undefined) await letGo(app, move);
      return kept !== undefined;
    }
    // They have paid somebody meanwhile, or let nothing leave their wallet. The next look decides anew, after the same wait.
    const why = said.code === 'money.off' ? 'wallet_off' : said.code === 'money.frozen' ? 'frozen' : 'ran_out';
    const isOff = why !== 'ran_out';
    await sql`UPDATE moves SET over = ${why} WHERE id = ${move.id} AND promised_at IS NULL`;
    if (isOff || said.code === 'money.not_enough') await sql`UPDATE people SET over_since = NULL WHERE user_id = ${move.user_id}`;
    if (!isOff && said.code !== 'money.not_enough') app.log.warn({ code: said.code, move: move.id }, 'a promise was refused');
  } catch (err) {
    if (!(err instanceof MoneyUnanswered)) throw err;
    app.log.warn({ err: messageOf(err) }, 'a promise could not be asked for');
    // It may have been taken all the same, and nobody will ask for it again.
    if ((await sql`SELECT 1 FROM moves WHERE id = ${move.id} AND over IS NOT NULL`).length > 0) await letGo(app, move);
  }
  return false;
}
type Unsent = Pick<MoveRow, 'id' | 'user_id' | 'wallet' | 'way'>;
/** Nothing of it was ever sent, and nothing will be: whoever keeps the promises needn't wait for its end. */
export async function letGo(app: App, move: Unsent): Promise<void> {
  if (move.way === 'in')
    await app.money
      .letGo({ userId: move.user_id, wallet: move.wallet, key: keyOf(move.id) })
      .catch((err: unknown) => app.log.warn({ err }, 'a promise that isn’t needed is kept until its end'));
}
/** Nothing of theirs that hasn't been sent yet goes in any more. Whoever asks lets go of what was promised for it as soon as this holds. */
export const stopIns = (tx: Db, userId: string): Promise<readonly Unsent[]> =>
  tx<Unsent[]>`
    UPDATE moves SET over = 'ran_out' WHERE user_id = ${userId} AND way = 'in' AND over IS NULL AND sent_tx IS NULL RETURNING id, user_id, wallet, way`;
export const letAllGo = async (app: App, moves: readonly Unsent[]): Promise<void> =>
  void (await Promise.all(moves.map((move) => letGo(app, move))));
/**
 * Nobody could say that nothing of theirs is held, so what moves by itself doesn't, now or later: how it is after that is decided anew, and what lies above
 * their level waits as if it had just come. What the network has already nobody can call back, but we don't send it again.
 */
export async function hold(app: App, move: MoveRow, held: Held): Promise<void> {
  const why = held === 'frozen' ? 'frozen' : 'ran_out';
  const [row] = await transact(app.sql, async (tx) => {
    await waitsAnew(tx, move.user_id);
    return tx<Pick<MoveRow, 'over'>[]>`
      UPDATE moves SET over = CASE WHEN sent_tx IS NULL THEN ${why} END, gave_up = CASE WHEN sent_tx IS NOT NULL THEN ${why} END
      WHERE id = ${move.id} AND over IS NULL AND gave_up IS NULL RETURNING over`;
  });
  if (row?.over != null) await letGo(app, move);
}
/** Held just now: whatever lies above their level waits as if it had come after that. */
const waitsAnew = (db: Db, userId: string) => db`UPDATE people SET over_since = NULL, held_at = now() WHERE user_id = ${userId}`;
/**
 * Why nothing of theirs moves by itself now. Null: it may. Asked right before each move, neither in nor back: whoever froze their account may have done it
 * because somebody else empties that wallet. So the wait begins with the end of the freeze, also of one that came and went between two of our looks, and
 * what was decided before it (`since`) never goes.
 *
 * What a person asks for themselves is never asked about: to switch it off, or to have something in the wallet to pay with. It only goes to them.
 */
export async function stillFor(app: App, userId: string, since?: Date): Promise<Held | null> {
  const { sql, settings } = app;
  const { held, ended } = await pauseOf(app, userId);
  if (held !== null) await waitsAnew(sql, userId);
  if (held !== null || ended === null) return held;
  const isNews =
    secondsSince(ended) < settings.env.SAVINGS_SETTLE_SECONDS &&
    (
      await sql`UPDATE people SET over_since = NULL, held_at = ${ended} WHERE user_id = ${userId} AND (held_at IS NULL OR held_at < ${ended}) RETURNING 1`
    ).length > 0;
  return isNews || (since !== undefined && ended > since) ? 'frozen' : null;
}
/** At our start: nobody gets a yes for a dollar before what we had promised is known there too. */
export async function carry(app: App): Promise<void> {
  if (app.carried) return;
  const { sql, money, network } = app;
  const open = await sql<MoveRow[]>`
    SELECT m.*, (SELECT savings FROM plans WHERE id = m.plan_id) AS savings FROM moves m LEFT JOIN runs r ON r.run = m.run AND r.wallet = m.wallet AND r.way = m.way
    WHERE m.way = 'in' AND m.promised_at IS NOT NULL AND m.over IS NULL AND r.run IS NULL ORDER BY m.created_at`;
  for (let i = 0; i < open.length; i += 100)
    await money.carry({
      rows: open.slice(i, i + 100).map((move) => ({
        userId: move.user_id,
        wallet: move.wallet,
        signedAt: move.created_at.toISOString(),
        ...termsOf(move, network.of(move)),
      })),
      last: false,
    });
  await money.carry({ rows: [], last: true });
  app.carried = true;
}

// ---------------------------------------------------------------- what moves by itself

/** When something of theirs last moved, or they last asked for money to pay with. `asked`: or when that came. */
export interface Last {
  readonly out: Date | null;
  /** Under the plan that holds now, and it wasn't given up before it was sent. */
  readonly in: Date | null;
  readonly asked: Date | null;
  /** A move into savings was given up before it was sent, whatever the reason. */
  readonly gaveUp: Date | null;
  /** What should have gone in since they have had more than their level and since something last did, and wasn't taken: how often, and the last of them. */
  readonly tries: number;
  readonly missed: Pick<MoveRow, 'units' | 'before' | 'promised_at' | 'created_at'> | null;
}
export async function lastOf(db: Db, { user_id: userId, over_since: since }: PersonRow, plan: PlanRow | undefined): Promise<Last> {
  const id = plan?.id ?? null;
  const neverSent = db`way = 'in' AND over IS NOT NULL AND sent_tx IS NULL`;
  // What went in after it is what they were waiting for.
  const sinceItWorked = db`created_at > COALESCE((SELECT max(w.created_at) FROM moves w WHERE w.user_id = ${userId} AND w.plan_id = ${id}
    AND w.way = 'in' AND NOT (w.over IS NOT NULL AND w.sent_tx IS NULL)), '-infinity')`;
  const [row] = await db<Omit<Last, 'missed'>[]>`
    SELECT max(created_at) FILTER (WHERE way = 'out') AS out,
      max(created_at) FILTER (WHERE way = 'in' AND plan_id = ${id} AND NOT (${neverSent})) AS in,
      max(created_at) FILTER (WHERE plan_id = ${id} AND ${neverSent}) AS "gaveUp",
      count(*) FILTER (WHERE ${neverSent} AND plan_id = ${id} AND created_at >= ${since} AND ${sinceItWorked})::int AS tries,
      (SELECT max(GREATEST(created_at, came_at)) FROM fills WHERE user_id = ${userId}) AS asked
    FROM moves WHERE user_id = ${userId}`;
  const { tries, ...rest } = row ?? { out: null, in: null, asked: null, gaveUp: null, tries: 0 };
  const [missed] =
    tries === 0
      ? []
      : await db<
          MoveRow[]
        >`SELECT * FROM moves WHERE user_id = ${userId} AND ${neverSent} AND plan_id = ${id} ORDER BY created_at DESC LIMIT 1`;
  return { ...rest, tries, missed: missed ?? null };
}
/** What a payment of a moment ago leaves to wait for when somebody switches it on now. */
export function firstFrom(app: App, { asked }: Pick<Last, 'asked'>): Date | null {
  const { SAVINGS_SETTLE_SECONDS: settle, SAVINGS_PAYING_SECONDS: paying } = app.settings.env;
  const wait = Math.min(settle, paying) * 1_000;
  return asked !== null && asked.getTime() + wait > Date.now() ? new Date(asked.getTime() + wait) : null;
}
/**
 * From when on what lies above their level goes in. The one place that decides it: the service goes by it and the page says it. Null: there is nothing to
 * wait for, because there is no more than their level.
 */
export function goesInFrom(app: App, { person, plan, last }: { person: PersonRow; plan: PlanRow; last: Last }): Date | null {
  const { over_since: since, held_at: held } = person;
  if (since === null) return null;
  const { SAVINGS_SETTLE_SECONDS: settle, SAVINGS_RETRY_SECONDS: retry } = app.settings.env;
  const signed = plan.signed_at?.getTime() ?? 0;
  const after = (at: Date | null, seconds: number): number => (at === null ? 0 : at.getTime() + seconds * 1_000);
  // What they were told is there to pay with stays there, whatever else they changed since.
  const waits = [
    since.getTime(),
    // Nothing that fell due while it was held goes in the moment it isn't any more.
    after(held, settle),
    last.asked !== null && last.asked.getTime() < signed ? (firstFrom(app, last)?.getTime() ?? 0) : after(last.asked, settle),
  ];
  // The first time, right after it was switched on, they are looking. Else it waits, so that nothing moves back and forth.
  const isFirst = last.in === null && since.getTime() - signed < settle * 1_000;
  if (!isFirst) waits.push(after(since, settle), after(last.out, settle), after(last.in, settle));
  // It wasn't taken: soon once more, and later each time. What was promised for it is held until its time is over.
  if (last.missed !== null) {
    waits.push(after(last.missed.created_at, Math.min(retry * 2 ** Math.min(last.tries - 1, 10), Math.max(settle, retry))));
    if (last.missed.promised_at !== null) waits.push((Number(last.missed.before) + HELD_S) * 1_000);
  }
  // They had paid somebody, or let nothing leave their wallet: that isn't asked again at once.
  else waits.push(after(last.gaveUp, settle));
  return new Date(Math.max(...waits));
}
const HELD_S = 15,
  /** So long at most what was missed counts as the reason why the wallet has less free. */
  HELD_AT_MOST_S = 1_800;
/**
 * The wallet has less free because of what is still promised for a move that never went out. `lies`: what lies in it above their level, promised or
 * not. When that is too little, they spent it, and nothing of it waits any more.
 */
export const isHeld = ({ missed }: Last, { lies, least }: { lies: bigint; least: bigint }): boolean =>
  missed?.promised_at != null && lies >= least && Date.now() < (Number(missed.before) + HELD_AT_MOST_S) * 1_000;

const secondsSince = (at: Date | null | undefined): number => (at == null ? Infinity : (Date.now() - at.getTime()) / 1000);

/** Between how things are and how the person wants them. Null: nothing moves. */
type Wish = { readonly move: NewMove } | { readonly over: 'since' | 'no' } | null;

/** What there is to do for one person now. Everything it goes by is of one block, and nothing is on its way. */
async function wish(app: App, picture: Picture, last: Last): Promise<Wish> {
  const { plan, position, person } = picture;
  const { settings } = app;
  if (plan === undefined) return null;
  // Switched off, what is inside doesn't wait for something that is still going in. That comes out after it.
  if (picture.going.some((move) => plan.off_at === null || move.way === 'out')) return null;
  // Switched off, whatever may still come is part of what comes back.
  const pays = canLeave(app, picture, []);
  // A pool that has just refused isn't asked again at once.
  const rested = secondsSince(last.out) >= settings.env.SAVINGS_RETRY_SECONDS;
  const isAwake = secondsSince(person.held_at) >= settings.env.SAVINGS_SETTLE_SECONDS;
  // Bringing everything back would take what a payment is just about to take itself. That is over in minutes, and then it comes.
  if (plan.off_at !== null && picture.beside !== null) return null;
  if (plan.off_at !== null)
    return pays > 0n && rested && (pays >= settings.least || pays === position.worth)
      ? { move: { way: 'out', because: 'off', units: pays, least: 0n, everything: true } }
      : null;
  const purse = await purseOf(app, person);
  if (purse === null) return null;
  const { has, free } = purse;
  const [keep, most] = [BigInt(plan.keep), BigInt(plan.most)];
  // What was going in and isn't sent any more is theirs again in a moment. If it lands after all, the next look brings it back.
  const soon = free + goingIn(picture);
  // Only once it is well below, so that no small payment brings a move of its own.
  if (soon * 2n < keep && rested && isAwake) {
    const wanted = (can: bigint): NewMove => ({ way: 'out', because: 'level', units: can < keep - soon ? can : keep - soon });
    const same = wanted(pays);
    const move = heirTo(picture, same) === undefined ? wanted(canLeave(app, picture, mayCome(picture))) : same;
    if (move.units >= settings.least) return { move };
  }
  if (!canPut(app, picture)) return null;
  // What is inside goes on earning until it lands, so a little room stays below the most.
  const room = most - position.worth - position.worth / 1_000n;
  const units = free - keep < room ? free - keep : room;
  if (units < settings.least)
    return person.over_since === null || isHeld(last, { lies: has - keep, least: settings.least }) ? null : { over: 'no' };
  if (person.over_since === null) return { over: 'since' };
  const from = goesInFrom(app, { person, plan, last });
  // What waits goes on waiting, and goes in once a dollar is a dollar again.
  return from !== null && from.getTime() <= Date.now() && picture.dollar.isOne ? { move: { way: 'in', because: 'level', units } } : null;
}

/** One person's money, brought to where they want it. */
export async function level(app: App, person: PersonRow): Promise<void> {
  const picture = await pictureOf(app, person);
  if (picture === null || picture.plan === undefined) return;
  const { sql } = app;
  const what = await wish(app, picture, await lastOf(sql, picture.person, picture.plan));
  // Asked in each round while something waits, so that no freeze passes unseen and the wait goes on over it.
  const isByItself = what === null ? picture.person.over_since !== null : 'over' in what || what.move.because === 'level';
  if (isByItself && picture.plan.off_at === null && (await stillFor(app, person.user_id)) !== null) return;
  if (what === null) return;
  await transact(sql, async (tx) => {
    await onePersonAtATime(tx, person.user_id);
    if ('over' in what) {
      await tx`UPDATE people SET over_since = ${what.over === 'since' ? new Date() : null} WHERE user_id = ${person.user_id}`;
      return;
    }
    // Another device or service of ours may have begun something, or switched it off, since we looked.
    const [again] =
      await tx`SELECT 1 FROM plans WHERE id = ${picture.plan?.id ?? ''} AND (off_at IS NOT NULL) = ${picture.plan?.off_at != null}
      AND NOT EXISTS (SELECT 1 FROM plans newer WHERE newer.user_id = ${person.user_id} AND newer.signature IS NOT NULL AND newer.number > ${picture.plan?.number ?? 0n})`;
    if (again === undefined || !isSame(picture, await openMoves(tx, person.user_id))) return;
    // A move that landed since our look is in no list of open ones, and what we saw is from before it.
    if (await landedAfter(tx, person, picture)) return;
    // They asked for money to pay with since our look: the wait began anew, and this would take it from under them.
    const [now] = await tx<
      Pick<PersonRow, 'over_since' | 'held_at'>[]
    >`SELECT over_since, held_at FROM people WHERE user_id = ${person.user_id}`;
    // Another service of ours noticed since our look that their account was frozen. This was decided without the wait that begins with the end of it.
    if (what.move.because === 'level' && now?.held_at?.getTime() !== picture.person.held_at?.getTime()) return;
    if (what.move.way === 'in' && now?.over_since?.getTime() !== person.over_since?.getTime()) return;
    await write(app, tx, { picture, move: what.move });
  });
}
/** Something of theirs landed in a block after the one this picture is of, or a payment takes a part itself since. */
export async function landedAfter(tx: Db, person: PersonRow, picture: Picture): Promise<boolean> {
  const [row] = await tx`SELECT 1 FROM runs WHERE wallet = ${person.wallet} AND block > ${picture.head.newest.number} LIMIT 1`;
  return row !== undefined || ((await besideOf(tx, person.user_id))?.pays ?? null) !== picture.besideLast;
}
