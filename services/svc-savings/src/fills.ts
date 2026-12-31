import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { Refusal } from '@intafaced/feature-kit';
import { toAmount, toUnits } from '@intafaced/money-contract';
import { payWithSavings, type Fill } from '@intafaced/savings-contract';
import type { App } from './app.js';
import { countedTo } from './book.js';
import { movesWhere, onePersonAtATime, transact, type Db, type PersonRow } from './db.js';
import { canBring, canLeave, comingOut, goingIn, openMoves, pictureOf, purseOf, unpromised } from './holding.js';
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

/** `again`: something moved while we looked, so what we saw may count it twice or not at all. */
type Decided = { readonly row: FillRow } | 'again';
/** So long it takes at most until our books show what the network just did. */
const PATIENCE_MS = 8_000,
  LOOK_AGAIN_MS = 150;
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
  for (const until = Date.now() + PATIENCE_MS; ; await pause(LOOK_AGAIN_MS)) {
    const decided = await decide(app, person, { given: input.id, need });
    app.hurry();
    if (decided !== 'again') return view(app, same(decided.row));
    if (Date.now() >= until) throw unseen('Some of your money is just moving. Nothing else was moved. Try again in a moment.');
  }
}

async function decide(app: App, person: PersonRow, { given, need }: { given: string; need: bigint }): Promise<Decided> {
  // One after the other: the wallet is never read of an earlier moment than what is on its way.
  const picture = await pictureOf(app, person);
  const purse = picture && (await purseOf(app, person));
  if (picture === null || purse === null) throw unseen();
  const { position, plan, going } = picture;
  const out = comingOut(picture);
  // What is coming out may have landed since, and then it is in the wallet already.
  if (out > 0n && purse.at > picture.head.newest.time) return 'again';
  const missing = need - (purse.free - unpromised(picture));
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
    // It has just gone in, and can come back as soon as it is there.
    if (goingIn(picture) > 0n && position.pays === position.worth) return 'again';
    throw new Refusal(
      'savings.pool_short',
      `Only $${toAmount(can)} of your savings can come out right now, because the rest is lent out. Nothing was moved.`,
    );
  }
  const keep = plan === undefined || plan.off_at !== null ? 0n : BigInt(plan.keep);
  const units = payWithSavings({ need: least, wallet: 0n, keep, can, worth: position.worth })?.out ?? least;
  // All of it goes by the shares, so that no crumb of one stays behind.
  const everything = units === position.worth;
  return inTurn(async (tx) => put(tx, await write(app, tx, { picture, move: { way: 'out', because: 'payment', units, everything } })));
}
