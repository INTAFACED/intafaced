import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { Refusal } from '@intafaced/feature-kit';
import { toAmount, toUnits } from '@intafaced/money-contract';
import { payWithSavings, type Fill } from '@intafaced/savings-contract';
import type { App } from './app.js';
import { countedTo } from './book.js';
import { movesWhere, onePersonAtATime, transact, type Db, type MoveRow, type PersonRow } from './db.js';
import {
  canBring,
  canLeave,
  comingOut,
  goingIn,
  isSame,
  openMoves,
  pictureOf,
  purseOf,
  unpromised,
  type Picture,
  type Purse,
} from './holding.js';
import { landedAfter, write } from './moves.js';
import type { Who } from './people.js';
import { moveView } from './views.js';

interface FillRow {
  readonly id: string;
  readonly given: string;
  readonly need: string;
  readonly move_id: string | null;
  /** What of its need comes out of savings. */
  readonly share: string;
  /** How much of the move has to arrive, so that this one and those that asked before it have theirs. */
  readonly least: string;
  /** The block that it was decided by, and what others had been promised out of the wallet then. Null: from before that was written down. */
  readonly block: bigint | null;
  readonly laid: string | null;
}
export const unseen = (why = 'We can’t see your savings right now. Nothing was moved. Try again in a moment.') =>
  new Refusal('savings.unseen', why);

async function view(app: App, row: FillRow): Promise<Fill> {
  const need = toAmount(BigInt(row.need));
  if (row.move_id === null) return { id: row.given, need, state: 'enough', move: null };
  const [move] = await movesWhere(app.sql, app.sql`WHERE m.id = ${row.move_id}`);
  if (!move) throw new Error('money that was asked for without its move');
  const said = moveView(app, move, await countedTo(app.sql));
  const state = ({ sending: 'coming', arrived: 'there', done: 'there', not_done: 'not_there' } as const)[said.state];
  // It came, and brought less than all who wait for it need: the pool had no more.
  if (state === 'there' && toUnits(said.amount) < BigInt(row.least))
    return { id: row.given, need, state: 'not_there', move: { ...said, why: 'pool_short' } };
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

/** Those that asked before, and whose money is still coming out. */
const waiting = (db: Db, outs: readonly MoveRow[]): Promise<readonly FillRow[]> =>
  outs.length === 0
    ? Promise.resolve([])
    : db<FillRow[]>`SELECT * FROM fills WHERE move_id IN ${db(outs.map((move) => move.id))} ORDER BY created_at, id`;
const sharesOf = (fills: readonly FillRow[]): bigint => fills.reduce((all, one) => all + BigInt(one.share), 0n);

/**
 * Those that were told a moment ago that their money is there, and not that it won't come, even if it came after all. Whether they have paid with it since,
 * only the wallet says.
 */
const told = (app: App, db: Db, userId: string): Promise<readonly FillRow[]> =>
  db<FillRow[]>`
    SELECT f.* FROM fills f LEFT JOIN moves m ON m.id = f.move_id LEFT JOIN runs r ON r.run = m.run AND r.wallet = m.wallet AND r.way = m.way
    WHERE f.user_id = ${userId} AND f.block IS NOT NULL AND (f.move_id IS NULL OR (r.units >= f.least AND m.gave_up IS NULL))
      AND f.created_at > now() - make_interval(secs => ${app.settings.env.SAVINGS_PAYING_SECONDS}) ORDER BY f.created_at, f.id`;
/** What was promised to others out of the wallet, without what goes into savings. */
const laidOf = ({ going, left }: Picture, { has, free }: Purse): bigint =>
  has - free - [...going, ...left].reduce((all, one) => all + (one.promised_at === null || one.way === 'out' ? 0n : BigInt(one.units)), 0n);
/**
 * What those have not paid yet of what they were told is there. From one to the next, what has left the wallet or been promised since pays for those before,
 * and nothing is kept of it when it was more: somebody who was told later hasn't paid by it. First for all of them, then without the one that was told first,
 * and so on until nobody is left.
 */
async function unpaid(app: App, picture: Picture, { purse, all }: { purse: Purse; all: readonly FillRow[] }): Promise<readonly bigint[]> {
  const now = { block: picture.head.newest.number, laid: laidOf(picture, purse) };
  const told = all.map((one) => ({ need: BigInt(one.need), block: one.block ?? now.block, laid: BigInt(one.laid ?? now.laid) }));
  const [first] = told;
  if (first === undefined) return [0n];
  const range = { fromBlock: first.block + 1n, toBlock: now.block };
  const paid = now.block > first.block ? await app.network.payments(picture.person.wallet, range).catch(() => null) : [];
  const ofThose = (some: typeof told): bigint =>
    some.reduce((before, one, i) => {
      const next = some[i + 1] ?? now;
      // Nobody can say it, so none of them has.
      const spent = (paid ?? []).reduce((sum, { units, block }) => (block > one.block && block <= next.block ? sum + units : sum), 0n);
      const gone = paid === null ? 0n : spent + next.laid - one.laid;
      const rest = before + one.need - (gone > 0n ? gone : 0n);
      return rest > 0n ? rest : 0n;
    }, 0n);
  return [...told.map((_, i) => ofThose(told.slice(i))), 0n];
}

/** Whether any of these has come out by now, though our books don't show it yet. When nobody can say, it may have. */
async function hasCome({ network }: App, moves: readonly MoveRow[]): Promise<boolean> {
  if (moves.length === 0) return false;
  try {
    const newest = await network.newest();
    return (await Promise.all(moves.map((move) => network.taken(move, newest)))).includes(true);
  } catch {
    return true;
  }
}

async function decide(app: App, person: PersonRow, { given, need }: { given: string; need: bigint }): Promise<Decided> {
  // One after the other: the wallet is never read of an earlier moment than what is on its way.
  const picture = await pictureOf(app, person);
  const purse = picture && (await purseOf(app, person));
  if (picture === null || purse === null) throw unseen();
  const { position, plan, going } = picture;
  const outs = going.filter((move) => move.way === 'out');
  const out = comingOut(picture);
  const [before, had] = await Promise.all([waiting(app.sql, outs), told(app, app.sql, person.user_id)]);
  // What is coming out may have landed since, and then it is in the wallet already. The same with what somebody pays. Two blocks can have the same time.
  if (purse.has !== picture.has || ((out > 0n || had.length > 0) && purse.at > picture.head.newest.time)) return 'again';
  // As much can have come as was paid in the same block, and a node's clock can be wrong. So the network itself is asked whether any of it has come.
  if (await hasCome(app, [...outs, ...picture.left.filter((move) => move.way === 'out')])) return 'again';
  const inTurn = (work: (tx: Db) => Promise<Decided>) =>
    transact(app.sql, async (tx) => {
      await onePersonAtATime(tx, person.user_id);
      const row = await known(tx, person.user_id, given);
      if (row) return { row };
      // What is on its way, or who waits for it, has changed since we looked, so what we saw may count something twice.
      const isStill =
        isSame(picture, await openMoves(tx, person.user_id)) &&
        (await waiting(tx, outs)).length === before.length &&
        (await told(app, tx, person.user_id)).at(-1)?.id === had.at(-1)?.id;
      if (!isStill || (await landedAfter(tx, person, picture))) return 'again';
      return work(tx);
    });
  const put = async (tx: Db, its: { readonly move: string; readonly share: bigint; readonly least: bigint } | null): Promise<Decided> => {
    const row = {
      id: randomUUID(),
      user_id: person.user_id,
      given,
      need: need.toString(),
      move_id: its?.move ?? null,
      share: (its?.share ?? 0n).toString(),
      least: (its?.least ?? 0n).toString(),
      block: picture.head.newest.number,
      laid: laidOf(picture, purse).toString(),
    };
    await tx`INSERT INTO fills ${tx(row)}`;
    // From now on it waits for them: what lies above their level goes in only after a new wait.
    await tx`UPDATE people SET over_since = NULL WHERE user_id = ${person.user_id}`;
    return { row };
  };
  // What those before them take from the wallet itself isn't there for this one.
  const theirs = before.reduce((all, one) => all + BigInt(one.need), 0n) - sharesOf(before);
  const has = purse.free - unpromised(picture) - theirs;
  // Nor what somebody is about to pay with, as long as savings have enough. If not, whoever was told longest ago and still hasn't paid gives way first.
  const withKept = (kept: bigint): bigint => need - has + (kept < has ? kept : has > 0n ? has : 0n);
  const share = (await unpaid(app, picture, { purse, all: had })).map(withKept).find((its) => its <= canLeave(app, picture)) ?? need - has;
  if (share <= 0n) return inTurn((tx) => put(tx, null));
  // Something that is coming out anyway brings more than those who wait for it need.
  const spare = (move: MoveRow): bigint => BigInt(move.units) - sharesOf(before.filter((one) => one.move_id === move.id));
  const [enough] = outs.filter((move) => spare(move) >= share);
  if (enough !== undefined) return inTurn((tx) => put(tx, { move: enough.id, share, least: BigInt(enough.units) - spare(enough) + share }));
  if (position.worth - out + goingIn(picture) < share)
    throw new Refusal(
      'savings.not_enough',
      before.length > 0
        ? 'You don’t have enough for this and for the payment your savings are just coming out for. Nothing else was moved.'
        : 'You don’t have enough for this, savings included.',
    );
  if (!canBring(app, picture))
    throw new Refusal('savings.must_sign', 'Switch your savings on again first, so that we may bring money back.');
  const can = canLeave(app, picture);
  if (can < share) {
    // It has just gone in, and can come back as soon as it is there.
    if (goingIn(picture) > 0n && position.pays === position.worth) return 'again';
    throw new Refusal(
      'savings.pool_short',
      `Only $${toAmount(can)} of your savings can come out right now, because the rest is lent out. Nothing was moved.`,
    );
  }
  // What stays ready in the wallet comes once, also when two payments ask side by side.
  const ready = (plan === undefined || plan.off_at !== null ? 0n : BigInt(plan.keep)) - outs.reduce((all, move) => all + spare(move), 0n);
  const units = payWithSavings({ need: share, wallet: 0n, keep: ready > 0n ? ready : 0n, can, worth: position.worth - out })?.out ?? share;
  // All of it goes by the shares, so that no crumb of one stays behind.
  const everything = units === position.worth;
  return inTurn(async (tx) =>
    put(tx, {
      move: await write(app, tx, { picture, move: { way: 'out', because: 'payment', units, least: share, everything } }),
      share,
      least: share,
    }),
  );
}
