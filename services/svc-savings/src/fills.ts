import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { hexOf, Refusal } from '@intafaced/feature-kit';
import { toAmount, toUnits } from '@intafaced/money-contract';
import { payWithSavings, type Fill } from '@intafaced/savings-contract';
import type { Hex } from 'viem';
import type { App } from './app.js';
import { countedTo } from './book.js';
import { movesWhere, onePersonAtATime, transact, type Db, type MoveRow, type PersonRow } from './db.js';
import { cameOf, canBring, canLeave, comingOut, goingIn, isSame, mayCome, openMoves, pictureOf, purseOf, unpromised } from './holding.js';
import { heirTo, landedAfter, write } from './moves.js';
import type { Who } from './people.js';
import { inAll, kept, stillNeeds, type FillRow } from './spoken.js';
import { moveView } from './views.js';

export const unseen = (why = 'We can’t see your savings right now. Nothing was moved. Try again in a moment.') =>
  new Refusal('savings.unseen', why);

async function view(app: App, row: FillRow): Promise<Fill> {
  const need = toAmount(BigInt(row.need));
  if (row.move_id === null) return { id: row.given, need, state: 'enough', move: null };
  const [move] = await movesWhere(app.sql, app.sql`WHERE m.id = ${row.move_id}`);
  if (!move) throw new Error('money that was asked for without its move');
  const said = moveView(app, move, await countedTo(app.sql));
  // Said for good: if it lands after all it is theirs, and for no payment.
  const why = move.over ?? move.gave_up;
  if (why !== null) return { id: row.given, need, state: 'not_there', move: { ...said, why } };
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
export async function fill(
  app: App,
  who: Who,
  input: { readonly id: string; readonly need: string; readonly pays?: string | undefined },
): Promise<Fill> {
  const need = toUnits(input.need);
  if (need === 0n) throw new Refusal('savings.amount_zero', 'Say how much you need.');
  const person = await app.people.me(who);
  const pays = input.pays === undefined ? null : hexOf(input.pays);
  const same = (row: FillRow): FillRow => {
    if (BigInt(row.need) !== need || row.pays !== pays) throw new Refusal('savings.id_used', 'This id stands for something else already.');
    return row;
  };
  const before = await known(app.sql, person.user_id, input.id);
  if (before) return view(app, same(before));
  for (const until = Date.now() + PATIENCE_MS; ; await pause(LOOK_AGAIN_MS)) {
    const decided = await decide(app, person, { given: input.id, need, pays });
    app.hurry();
    if (decided !== 'again') return view(app, same(decided.row));
    if (Date.now() >= until) throw unseen('Some of your money is just moving. Nothing else was moved. Try again in a moment.');
  }
}

/** Whether any of these came out for this payment. */
const wereFor = async (db: Db, moves: readonly MoveRow[], pays: Hex): Promise<boolean> =>
  moves.length > 0 &&
  (await db`SELECT 1 FROM fills WHERE pays = ${pays} AND move_id IN ${db(moves.map((move) => move.id))} LIMIT 1`).length > 0;
const idsOf = (rows: readonly FillRow[]): string => rows.map((row) => row.id).join();
const least = (one: bigint, other: bigint): bigint => (one < other ? one : other);

/** Whether any of these has come out by now, though our books don't show it yet. When nobody can say, it may have. */
async function hasCome(app: App, moves: readonly MoveRow[]): Promise<boolean> {
  try {
    return (await cameOf(app, moves)).length > 0;
  } catch {
    return true;
  }
}

type Asked = Pick<FillRow, 'given' | 'pays'> & { readonly need: bigint };
async function decide(app: App, person: PersonRow, { given, need, pays }: Asked): Promise<Decided> {
  // One after the other: the wallet is never read of an earlier moment than what is on its way.
  const picture = await pictureOf(app, person);
  const purse = picture && (await purseOf(app, person, pays));
  if (picture === null || purse === null) throw unseen();
  const { position, plan, going } = picture;
  const outs = going.filter((move) => move.way === 'out');
  const out = comingOut(picture);
  const late = mayCome(picture).filter((move) => move.way === 'out');
  // Read after the wallet: one that was promised to somebody in between still counts here, and what the wallet has free still counts it as well.
  const everybody = await kept(app, app.sql, person.user_id);
  // Asked for once more, this payment doesn't stand in its own way.
  const others = everybody.filter((one) => pays === null || one.pays !== pays);
  const isComing = (one: FillRow): boolean => outs.some((move) => move.id === one.move_id);
  const [before, had] = [others.filter(isComing), others.filter((one) => !isComing(one))];
  // What is coming out may have landed since, and then it is in the wallet already. The same with what somebody pays. Two blocks can have the same time.
  if (purse.has !== picture.has || ((out > 0n || had.length > 0) && purse.at > picture.head.newest.time)) return 'again';
  // As much can have come as was paid in the same block, and a node's clock can be wrong. So the network itself is asked whether any of it has come.
  if (await hasCome(app, [...outs, ...late])) return 'again';
  const inTurn = (work: (tx: Db) => Promise<Decided>) =>
    transact(app.sql, async (tx) => {
      await onePersonAtATime(tx, person.user_id);
      const row = await known(tx, person.user_id, given);
      if (row) return { row };
      // What is on its way, or who waits for it, has changed since we looked, so what we saw may count something twice.
      const isStill =
        isSame(picture, await openMoves(tx, person.user_id)) && idsOf(await kept(app, tx, person.user_id)) === idsOf(everybody);
      if (!isStill || (await landedAfter(tx, person, picture))) return 'again';
      return work(tx);
    });
  const put = async (tx: Db, its: { readonly move: string; readonly share: bigint; readonly least: bigint } | null): Promise<Decided> => {
    const row = {
      id: randomUUID(),
      user_id: person.user_id,
      given,
      pays,
      need: need.toString(),
      move_id: its?.move ?? null,
      share: (its?.share ?? 0n).toString(),
      least: (its?.least ?? 0n).toString(),
    };
    const [made] = await tx<FillRow[]>`INSERT INTO fills ${tx(row)} RETURNING *`;
    if (made === undefined) throw new Error('what was asked for could not be written down');
    // From now on it waits for them: what lies above their level goes in only after a new wait.
    await tx`UPDATE people SET over_since = NULL WHERE user_id = ${person.user_id}`;
    return { row: made };
  };
  // Paid or promised already, and somebody asks once more: a page of before, for example. Nothing comes out a second time, unless the wallet has less than
  // was promised out of it.
  const needs = stillNeeds({ need: need.toString(), pays }, purse.settled);
  if (needs === 0n && purse.free >= 0n) return inTurn((tx) => put(tx, null));
  const stillNeed = (some: readonly FillRow[]): readonly bigint[] => some.map((one) => stillNeeds(one, purse.settled));
  const still = { coming: stillNeed(before), told: stillNeed(had) };
  // What those before them still take of what is coming. The rest of what they need lies in the wallet, and isn't there for this one.
  const shares = before.map(({ share, move_id }, i) => ({ move_id, units: least(BigInt(share), still.coming[i] ?? 0n) }));
  const theirs = inAll(still.coming) - inAll(shares.map((one) => one.units));
  const has = purse.free - unpromised(picture) - theirs;
  // Something that is coming out anyway brings more than those who wait for it need.
  const spare = (move: MoveRow): bigint =>
    BigInt(move.units) - inAll(shares.filter((one) => one.move_id === move.id).map((one) => one.units));
  const spares = inAll(outs.map(spare));
  // Nor what somebody is about to pay with, as long as savings have enough. That holds as well when something else has taken a part of it since. If not,
  // whoever was told longest ago and still hasn't paid gives way first.
  const withKept = (aside: bigint): bigint => needs - has + aside;
  const givesWay = [...still.told.map((_, i) => inAll(still.told.slice(i))), 0n];
  const ready = (plan === undefined || plan.off_at !== null ? 0n : BigInt(plan.keep)) - spares;
  /** What comes out for it when so much can: its own share, and with it what stays ready in the wallet, once also when two payments ask side by side. */
  const wanted = (can: bigint) => {
    const share = givesWay.map(withKept).find((its) => its <= can + spares) ?? needs - has;
    const both =
      share <= 0n ? null : payWithSavings({ need: share, wallet: 0n, keep: ready > 0n ? ready : 0n, can, worth: position.worth - out });
    return { can, share, units: both?.out ?? share };
  };
  // One that was given up does as well, if it is about as much. Any other can still come, so what it would take isn't there for this one.
  const all = wanted(canLeave(app, picture, []));
  const its =
    all.share > 0n && heirTo(picture, { units: all.units, least: all.share }) !== undefined ? all : wanted(canLeave(app, picture, late));
  const { can, share, units } = its;
  if (share <= 0n) return inTurn((tx) => put(tx, null));
  // It was asked for this very payment before, for another amount. That comes, or it is over soon: never both.
  if (its !== all && pays !== null && (await wereFor(app.sql, late, pays))) return 'again';
  const [enough] = outs.filter((move) => spare(move) >= share);
  if (enough !== undefined) return inTurn((tx) => put(tx, { move: enough.id, share, least: BigInt(enough.units) - spare(enough) + share }));
  // It brings too little now, because they need more or have less than they did. Once it is there only the rest follows it: never both beside each other.
  if (pays !== null && (await wereFor(app.sql, outs, pays))) return 'again';
  // Neither of them is enough alone. Once what is coming is there, the rest can follow it.
  if (share > can && share <= can + spares) return 'again';
  if (position.worth - out + goingIn(picture) + spares < share)
    throw new Refusal(
      'savings.not_enough',
      before.length > 0
        ? 'You don’t have enough for this and for the payment your savings are just coming out for. Nothing else was moved.'
        : 'You don’t have enough for this, savings included.',
    );
  if (!canBring(app, picture))
    throw new Refusal('savings.must_sign', 'Switch your savings on again first, so that we may bring money back.');
  if (can < share && share <= all.can) return 'again';
  if (can < share) {
    // Another payment takes a part of it itself, and has it in a moment or leaves it.
    if (picture.beside !== null && share <= can + picture.beside.units) return 'again';
    // It has just gone in, and can come back as soon as it is there.
    if (goingIn(picture) > 0n && position.pays === position.worth) return 'again';
    throw new Refusal(
      'savings.pool_short',
      `Only $${toAmount(can)} of your savings can come out right now, because the rest is lent out. Nothing was moved.`,
    );
  }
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
