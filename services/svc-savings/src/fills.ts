import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { Refusal } from '@intafaced/feature-kit';
import { toAmount, toUnits } from '@intafaced/money-contract';
import { payWithSavings, type Fill } from '@intafaced/savings-contract';
import type { App } from './app.js';
import { countedTo } from './book.js';
import { movesWhere, onePersonAtATime, transact, type Db, type MoveRow, type PersonRow } from './db.js';
import { canBring, canLeave, comingOut, goingIn, isSame, openMoves, pictureOf, purseOf, unpromised } from './holding.js';
import { landedAfter, write } from './moves.js';
import type { Who } from './people.js';
import { inAll, laidOf, told, unpaid, waiting, type FillRow } from './spoken.js';
import { moveView } from './views.js';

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

const least = (one: bigint, other: bigint): bigint => (one < other ? one : other);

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
    const asked = {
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
    const [row] = await tx<FillRow[]>`INSERT INTO fills ${tx(asked)} RETURNING *`;
    if (row === undefined) throw new Error('what was asked for could not be written down');
    // From now on it waits for them: what lies above their level goes in only after a new wait.
    await tx`UPDATE people SET over_since = NULL WHERE user_id = ${person.user_id}`;
    return { row };
  };
  const still = await unpaid(app, picture, { purse, coming: before, told: had });
  // What those before them still take of what is coming. The rest of what they need lies in the wallet, and isn't there for this one.
  const shares = before.map(({ share, move_id }, i) => ({ move_id, units: least(BigInt(share), still.coming[i] ?? 0n) }));
  const theirs = inAll(still.coming) - inAll(shares.map((one) => one.units));
  const has = purse.free - unpromised(picture) - theirs;
  // Something that is coming out anyway brings more than those who wait for it need.
  const spare = (move: MoveRow): bigint =>
    BigInt(move.units) - inAll(shares.filter((one) => one.move_id === move.id).map((one) => one.units));
  const spares = inAll(outs.map(spare));
  const can = canLeave(app, picture);
  // Nor what somebody is about to pay with, as long as savings have enough. If not, whoever was told longest ago and still hasn't paid gives way first.
  const withKept = (kept: bigint): bigint => need - has + (kept < has ? kept : has > 0n ? has : 0n);
  const kept = [...still.told.map((_, i) => inAll(still.told.slice(i))), 0n];
  const share = kept.map(withKept).find((its) => its <= can + spares) ?? need - has;
  if (share <= 0n) return inTurn((tx) => put(tx, null));
  const [enough] = outs.filter((move) => spare(move) >= share);
  if (enough !== undefined) return inTurn((tx) => put(tx, { move: enough.id, share, least: BigInt(enough.units) - spare(enough) + share }));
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
  if (can < share) {
    // It has just gone in, and can come back as soon as it is there.
    if (goingIn(picture) > 0n && position.pays === position.worth) return 'again';
    throw new Refusal(
      'savings.pool_short',
      `Only $${toAmount(can)} of your savings can come out right now, because the rest is lent out. Nothing was moved.`,
    );
  }
  // What stays ready in the wallet comes once, also when two payments ask side by side.
  const ready = (plan === undefined || plan.off_at !== null ? 0n : BigInt(plan.keep)) - spares;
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
