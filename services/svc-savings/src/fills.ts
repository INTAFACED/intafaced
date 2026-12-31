import { randomUUID } from 'node:crypto';
import { Refusal } from '@intafaced/feature-kit';
import { toAmount, toUnits } from '@intafaced/money-contract';
import type { Fill } from '@intafaced/savings-contract';
import type { App } from './app.js';
import { countedTo } from './book.js';
import { movesWhere, onePersonAtATime, transact, type Db, type PersonRow } from './db.js';
import { canBring, canLeave, comingOut, freeOf, goingIn, openMoves, pictureOf } from './holding.js';
import { landedAfter, write } from './moves.js';
import type { Who } from './people.js';
import { moveView } from './views.js';

interface FillRow {
  readonly id: string;
  readonly given: string;
  readonly need: string;
  readonly move_id: string | null;
}
export const unseen = (why = 'We can’t see your savings right now. Nothing was moved. Try again in a moment.') =>
  new Refusal('savings.unseen', why);

async function view(app: App, row: FillRow): Promise<Fill> {
  const need = toAmount(BigInt(row.need));
  if (row.move_id === null) return { id: row.given, need, state: 'enough', move: null };
  const [move] = await movesWhere(app.sql, app.sql`WHERE m.id = ${row.move_id}`);
  if (!move) throw new Error('money that was asked for without its move');
  const said = moveView(app, move, (await countedTo(app.sql))?.final.number ?? -1n);
  const state = ({ sending: 'coming', arrived: 'there', done: 'there', not_done: 'not_there' } as const)[said.state];
  return { id: row.given, need, state, move: said };
}
const known = async (db: Db, person: string, given: string): Promise<FillRow | undefined> =>
  (await db<FillRow[]>`SELECT * FROM fills WHERE user_id = ${person} AND given = ${given}`)[0];

export async function readFill(app: App, who: Who, given: string): Promise<Fill> {
  const row = /^[0-9a-f-]{36}$/.test(given) ? await known(app.sql, who.id, given) : undefined;
  if (row === undefined) throw new Refusal('savings.not_found', 'Nothing was asked for under this id.');
  return view(app, row);
}

type Decided = { readonly row: FillRow } | 'again';
/**
 * So that `need` is free in the wallet. It brings back what is missing and what stays as cash, or only what is missing when the pool can't pay more. The
 * same id is the same one, whatever became of the first answer.
 */
export async function fill(app: App, who: Who, input: { readonly id: string; readonly need: string }): Promise<Fill> {
  const need = toUnits(input.need);
  if (need === 0n) throw new Refusal('savings.amount_zero', 'Say how much you need.');
  const person = await app.people.me(who);
  const same = (row: FillRow): FillRow => {
    if (BigInt(row.need) !== need) throw new Refusal('savings.id_used', 'This id stands for another amount already.');
    return row;
  };
  const before = await known(app.sql, person.user_id, input.id);
  if (before) return view(app, same(before));
  for (let left = 3; left > 0; left--) {
    const decided = await decide(app, person, { given: input.id, need });
    if (decided === 'again') continue;
    app.hurry();
    return view(app, same(decided.row));
  }
  throw unseen();
}

async function decide(app: App, person: PersonRow, { given, need }: { given: string; need: bigint }): Promise<Decided> {
  const [picture, free] = await Promise.all([pictureOf(app, person), freeOf(app, person)]);
  if (picture === null || free === null) throw unseen();
  const { position, plan, going } = picture;
  const out = comingOut(picture);
  const missing = need - free;
  const put = async (tx: Db, moveId: string | null): Promise<Decided> => {
    const row = { id: randomUUID(), user_id: person.user_id, given, need: need.toString(), move_id: moveId };
    await tx`INSERT INTO fills ${tx(row)}`;
    // From now on it waits for them: what lies above their level goes in only after a new wait.
    await tx`UPDATE people SET over_since = NULL WHERE user_id = ${person.user_id}`;
    return { row };
  };
  const inTurn = (work: (tx: Db) => Promise<Decided>) =>
    transact(app.sql, async (tx) => {
      await onePersonAtATime(tx, person.user_id);
      const row = await known(tx, person.user_id, given);
      if (row) return { row };
      // What is on its way has changed since we looked, so what we saw may count something twice.
      const now = await openMoves(tx, person.user_id);
      if (now.map((move) => move.id).join() !== going.map((move) => move.id).join() || (await landedAfter(tx, person, picture)))
        return 'again';
      return work(tx);
    });
  if (missing <= 0n) return inTurn((tx) => put(tx, null));
  if (position.worth + goingIn(picture) + out < missing)
    throw new Refusal('savings.not_enough', 'You don’t have enough for this, savings included.');
  // Something that is coming out anyway brings enough.
  const last = going.filter((move) => move.way === 'out').at(-1);
  if (last !== undefined && out >= missing) return inTurn((tx) => put(tx, last.id));
  if (!canBring(app, picture))
    throw new Refusal('savings.must_sign', 'Switch your savings on again first, so that we may bring money back.');
  const [least, can] = [missing - out, canLeave(app, picture)];
  if (can < least) {
    if (goingIn(picture) > 0n && position.pays === position.worth)
      throw unseen('Some of your money is just moving into your savings. Nothing else was moved. Try again in a moment.');
    throw new Refusal(
      'savings.pool_short',
      `Only $${toAmount(can)} of your savings can come out right now, because the rest is lent out. Nothing was moved.`,
    );
  }
  const keep = plan === undefined || plan.off_at !== null ? 0n : BigInt(plan.keep);
  const units = least + keep < can ? least + keep : can;
  return inTurn(async (tx) => put(tx, await write(app, tx, { picture, move: { way: 'out', because: 'payment', units } })));
}
