import { randomUUID } from 'node:crypto';
import { MoneyUnanswered, toAmount, toInstant, type Terms } from '@intafaced/money-contract';
import { keccak256, toHex, type Address, type Hex } from 'viem';
import type { App } from './app.js';
import { onePersonAtATime, transact, type Db, type MoveRow, type PersonRow } from './db.js';
import { canLeave, canPut, freeOf, openMoves, pictureOf, type Picture } from './holding.js';

const runOf = (id: string): Hex => keccak256(toHex(`intafaced/savings/run/${id}`));
const keyOf = (id: string): string => `save:${id}`;

export interface NewMove {
  readonly way: 'in' | 'out';
  readonly because: 'level' | 'payment' | 'off';
  readonly units: bigint;
  readonly everything?: boolean;
}
/** Written down before anything is sent, so a crash at any point leaves a trace that the next round goes by. */
export async function write(app: App, tx: Db, { picture, move }: { picture: Picture; move: NewMove }): Promise<string> {
  const { plan, person, head } = picture;
  if (plan === undefined) throw new Error('a move without a plan');
  const id = randomUUID();
  const before = head.newest.time + BigInt(app.settings.env.SAVINGS_MOVE_SECONDS);
  await tx`INSERT INTO moves (id, user_id, plan_id, wallet, way, everything, because, units, run, before)
    VALUES (${id}, ${person.user_id}, ${plan.id}, ${person.wallet}, ${move.way}, ${move.everything ?? false}, ${move.because}, ${move.units.toString()},
      ${runOf(id)}, ${before})`;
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
    const said = await money.take({ userId: move.user_id, wallet: move.wallet, takes: [termsOf(move, network.savings)] });
    if (said.ok) {
      await sql`UPDATE moves SET promised_at = now() WHERE id = ${move.id}`;
      return true;
    }
    // They have paid somebody meanwhile, or let nothing leave their wallet. The next look decides anew, after the same wait.
    const isOff = said.code === 'money.off';
    await sql`UPDATE moves SET over = ${isOff ? 'wallet_off' : 'ran_out'} WHERE id = ${move.id} AND promised_at IS NULL`;
    if (!isOff && said.code !== 'money.not_enough') app.log.warn({ code: said.code, move: move.id }, 'a promise was refused');
  } catch (err) {
    if (!(err instanceof MoneyUnanswered)) throw err;
    app.log.warn({ err: err.message }, 'a promise could not be asked for');
  }
  return false;
}
/** Nothing of it was ever sent, and nothing will be: whoever keeps the promises needn't wait for its end. */
export async function letGo(app: App, move: Pick<MoveRow, 'id' | 'way'>): Promise<void> {
  if (move.way === 'in')
    await app.money
      .letGo(keyOf(move.id))
      .catch((err: unknown) => app.log.warn({ err }, 'a promise that isn’t needed is kept until its end'));
}
/** At our start: nobody gets a yes for a dollar before what we had promised is known there too. */
export async function carry(app: App): Promise<void> {
  if (app.carried) return;
  const { sql, money, network } = app;
  const open = await sql<MoveRow[]>`
    SELECT m.* FROM moves m LEFT JOIN runs r ON r.run = m.run AND r.wallet = m.wallet AND r.way = m.way
    WHERE m.way = 'in' AND m.promised_at IS NOT NULL AND m.over IS NULL AND r.run IS NULL ORDER BY m.created_at`;
  for (let i = 0; i < open.length; i += 100)
    await money.carry({
      rows: open.slice(i, i + 100).map((move) => ({
        userId: move.user_id,
        wallet: move.wallet,
        signedAt: move.created_at.toISOString(),
        ...termsOf(move, network.savings),
      })),
      last: false,
    });
  await money.carry({ rows: [], last: true });
  app.carried = true;
}

// ---------------------------------------------------------------- what moves by itself

const secondsSince = (at: Date | null | undefined): number => (at == null ? Infinity : (Date.now() - at.getTime()) / 1000);

/** Between how things are and how the person wants them. Null: nothing moves. */
type Wish = { readonly move: NewMove } | { readonly over: 'since' | 'no' } | null;

/** When something of theirs last moved, or they last asked for money to pay with. */
interface Last {
  readonly out: Date | null;
  /** Under the plan that holds now. */
  readonly in: Date | null;
  readonly asked: Date | null;
}
/** What there is to do for one person now. Everything it goes by is of one block, and nothing is on its way. */
async function wish(app: App, picture: Picture, last: Last): Promise<Wish> {
  const { plan, position, person } = picture;
  const { settings } = app;
  if (plan === undefined || picture.going.length > 0) return null;
  const pays = canLeave(app, picture);
  // A pool that has just refused isn't asked again at once.
  const rested = secondsSince(last.out) >= settings.env.SAVINGS_RETRY_SECONDS;
  if (plan.off_at !== null)
    return pays > 0n && rested && (pays >= settings.least || pays === position.worth)
      ? { move: { way: 'out', because: 'off', units: pays, everything: true } }
      : null;
  const free = await freeOf(app, person);
  if (free === null) return null;
  const [keep, most] = [BigInt(plan.keep), BigInt(plan.most)];
  // Only once it is well below, so that no small payment brings a move of its own.
  if (free * 2n < keep && rested) {
    const units = pays < keep - free ? pays : keep - free;
    if (units >= settings.least) return { move: { way: 'out', because: 'level', units } };
  }
  if (!canPut(app, picture)) return null;
  // What is inside goes on earning until it lands, so a little room stays below the most.
  const room = most - position.worth - position.worth / 1_000n;
  const units = free - keep < room ? free - keep : room;
  if (units < settings.least) return person.over_since === null ? null : { over: 'no' };
  if (person.over_since === null) return { over: 'since' };
  const settle = settings.env.SAVINGS_SETTLE_SECONDS;
  // What they were told is there to pay with stays there, whatever else they changed since.
  if (secondsSince(last.asked) < settle) return null;
  // The first time, right after it was switched on: they are looking.
  const isFirst = last.in === null && secondsSince(plan.signed_at) < settle;
  const ready = isFirst || (secondsSince(person.over_since) >= settle && secondsSince(last.out) >= settle);
  return ready ? { move: { way: 'in', because: 'level', units } } : null;
}

/** One person's money, brought to where they want it. */
export async function level(app: App, person: PersonRow): Promise<void> {
  const picture = await pictureOf(app, person);
  if (picture === null || picture.plan === undefined) return;
  const { sql } = app;
  const [last] = await sql<Last[]>`
    SELECT max(created_at) FILTER (WHERE way = 'out') AS out, max(created_at) FILTER (WHERE way = 'in' AND plan_id = ${picture.plan.id}) AS in,
      (SELECT max(created_at) FROM fills WHERE user_id = ${person.user_id}) AS asked
    FROM moves WHERE user_id = ${person.user_id}`;
  const what = await wish(app, picture, last ?? { out: null, in: null, asked: null });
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
    if (again === undefined || (await openMoves(tx, person.user_id)).length > 0) return;
    // A move that landed since our look is in no list of open ones, and what we saw is from before it.
    if (await landedAfter(tx, person, picture)) return;
    // They asked for money to pay with since our look: the wait began anew, and this would take it from under them.
    const [now] = await tx<{ over_since: Date | null }[]>`SELECT over_since FROM people WHERE user_id = ${person.user_id}`;
    if (what.move.way === 'in' && now?.over_since?.getTime() !== person.over_since?.getTime()) return;
    await write(app, tx, { picture, move: what.move });
    await tx`UPDATE people SET over_since = NULL WHERE user_id = ${person.user_id}`;
  });
}
/** Something of theirs landed in a block after the one this picture is of. */
export async function landedAfter(tx: Db, person: PersonRow, picture: Picture): Promise<boolean> {
  const [row] = await tx`SELECT 1 FROM runs WHERE wallet = ${person.wallet} AND block > ${picture.head.newest.number} LIMIT 1`;
  return row !== undefined;
}
