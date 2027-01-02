import { messageOf } from '@intafaced/feature-kit';
import { MoneyUnanswered, toUnits } from '@intafaced/money-contract';
import type { Hex } from 'viem';
import type { App } from './app.js';
import { sees } from './app.js';
import { countedTo, flowsOf, lostAt, type Flows } from './book.js';
import { movesWhere, planNow, type Db, type MoveRow, type PersonRow, type PlanRow } from './db.js';
import { nobodyThere, type Dollar, type Head, type PoolNow, type Position } from './network.js';
import { kept, type Settled } from './spoken.js';

/** All we know about one person's savings. What the network says is of one block, the same that our own books were read up to. */
export interface Picture {
  readonly person: PersonRow;
  readonly plan: PlanRow | undefined;
  readonly head: Head;
  readonly position: Position;
  readonly pool: PoolNow | null;
  readonly flows: Flows;
  readonly lostAt: bigint | null;
  /** Written down, not over and not given up: on its way, as far as we know. */
  readonly going: readonly MoveRow[];
  /** Given up, and the network could still take them: what they hold of the wallet isn't free yet. */
  readonly left: readonly MoveRow[];
  /** What a payment of theirs takes out of it itself, and hasn't by this block. Nothing of ours takes that. */
  readonly beside: { readonly pays: Hex; readonly units: bigint } | null;
  /** The last one that was written down, over or not. */
  readonly besideLast: Hex | null;
  /** The lowest number of a plan by which money can still go in. */
  readonly lowest: bigint;
  /** Our contract may take dollars out of their wallet. */
  readonly mayTake: boolean;
  /** What lies in the wallet itself. */
  readonly has: bigint;
  /** What a dollar trades at. */
  readonly dollar: Dollar;
}
export const NOTHING: Position = { shares: 0n, worth: 0n, pays: 0n, allowed: false };

/** Less than a cent that somebody sent by hand changes nothing worth saying, and must not hide what the rest has earned. */
const CENT = 10_000n;
export function earned({
  position,
  flows,
}: {
  readonly position: Pick<Position, 'shares' | 'worth'>;
  readonly flows: Flows;
}): bigint | null {
  // Our own books and the pool don't agree: then nobody can say.
  if (flows.shares !== position.shares) return null;
  const { byHand } = flows;
  if (byHand > 0n && (position.shares === 0n || (byHand * position.worth) / position.shares > CENT)) return null;
  return position.worth + flows.takenOut - flows.putIn;
}

/** Null: nobody can say right now. */
export async function pictureOf(app: App, person: PersonRow): Promise<Picture | null> {
  if (!sees(app)) return null;
  const { sql, network } = app;
  try {
    for (let left = 2; ; left--) {
      const head = await countedTo(sql);
      if (head === null) return null;
      const { wallet, pool } = person;
      const at = head.newest;
      const [plan, flows, lost, open, asked, before, there] = await Promise.all([
        planNow(sql, person.user_id),
        flowsOf(sql, person),
        lostAt(sql, wallet, pool),
        openMoves(sql, person.user_id),
        besideOf(sql, person.user_id),
        network.newestNumber(),
        app.borrower === null ? true : network.isThere(pool, at),
      ]);
      // They were written while we read them, so what is on its way can be of a later block than the rest.
      if ((await countedTo(sql))?.newest.hash !== at.hash) {
        if (left > 0) continue;
        throw new Error('our own books moved on each time they were read');
      }
      const savings = plan === undefined ? network.savings : network.of(plan);
      const ask = () =>
        Promise.all([
          there ? network.position({ pool, savings }, wallet, at) : NOTHING,
          // Only our own practice pool says it in these words.
          there && app.borrower !== null ? network.pool(pool, at) : null,
          network.lowest(savings, wallet, at),
          network.mayTake(savings, wallet, at),
          network.has(wallet, at),
          network.dollar(at),
          asked !== null && asked.dies_at > at.time ? network.isPaid(wallet, asked.pays, at) : true,
        ]);
      const answers = await network.exactlyAt(at, before, ask).catch((err: unknown) => {
        // A pool that is made in this moment can be there for one question and not yet for the next. Once more, then both are of one moment.
        if (left > 0 && nobodyThere(err)) return null;
        throw err;
      });
      if (answers === null) continue;
      const [position, now, lowest, mayTake, has, dollar, isOver] = answers;
      // Our own books moved on while the network was asked. Once more, so that it is as new as it can be. What we have is of one block all the same.
      const after = await countedTo(sql);
      if (after?.newest.hash !== at.hash && left > 0) continue;
      const beside = asked === null || isOver ? null : { pays: asked.pays, units: BigInt(asked.units) };
      const its = { beside, besideLast: asked?.pays ?? null };
      return { person, plan, head, position, pool: now, flows, lostAt: lost, ...partOf(open), ...its, lowest, mayTake, has, dollar };
    }
  } catch (err) {
    app.log.warn({ err }, 'somebody’s savings could not be read');
    return null;
  }
}

/** A minute less than it says, so that nothing is sent that comes too late. */
export const hasEnded = ({ plan, head }: Picture): boolean => plan !== undefined && plan.ends_at <= head.newest.time + 60n;
/** What they signed is for us, and our contract may bring their money back by it. */
export const canBring = (app: App, { plan, position }: Picture): boolean =>
  plan !== undefined && plan.runner === app.runner && position.allowed;
/** On, and money can go in. */
export const canPut = (app: App, picture: Picture): boolean =>
  canBring(app, picture) &&
  picture.mayTake &&
  picture.plan !== undefined &&
  picture.plan.off_at === null &&
  !hasEnded(picture) &&
  picture.plan.number >= picture.lowest;

const partOf = (open: readonly MoveRow[]): Pick<Picture, 'going' | 'left'> => ({
  going: open.filter((move) => move.gave_up === null),
  left: open.filter((move) => move.gave_up !== null),
});
/** What is open now is what was open when this was read. */
export const isSame = ({ going, left }: Picture, open: readonly MoveRow[]): boolean => {
  const now = partOf(open);
  const ids = (moves: readonly MoveRow[]): string => moves.map((move) => move.id).join();
  return ids(now.going) === ids(going) && ids(now.left) === ids(left);
};
const sum = (moves: readonly MoveRow[], way: 'in' | 'out'): bigint =>
  moves.filter((move) => move.way === way).reduce((all, move) => all + BigInt(move.units), 0n);
export const comingOut = ({ going }: Picture): bigint => sum(going, 'out');
/** Given up, and the network could still take it. */
export const mayCome = ({ left }: Picture): readonly MoveRow[] => left.filter((move) => move.dead_at === null);
export const goingIn = (picture: Picture): bigint => sum([...picture.going, ...mayCome(picture)], 'in');
/** Decided, and nobody who keeps the promises knows of it yet: what the wallet has free still counts it. */
export const unpromised = ({ going }: Picture): bigint =>
  sum(
    going.filter((move) => move.promised_at === null),
    'in',
  );
/** What can still be asked of the pool this second, without what is on its way out already or a payment takes itself, nor what these take that were given up and could still come. */
export function canLeave(app: App, picture: Picture, late: readonly MoveRow[]): bigint {
  if (!canBring(app, picture)) return 0n;
  const left = picture.position.pays - comingOut(picture) - sum(late, 'out') - (picture.beside?.units ?? 0n);
  return left > 0n ? left : 0n;
}

export interface Purse {
  /** Everything that lies in the wallet, promised or not. */
  readonly has: bigint;
  /** Without what is promised to anybody. Below zero: more was promised than lies there, because a block was taken back or they moved it themselves. */
  readonly free: bigint;
  /** By which second of the network. */
  readonly at: bigint;
  /** Of the payments that money came out of savings for, those that it needn't be kept for any more. */
  readonly settled: Settled;
}
const AT_MOST = 100;
/** Null: nobody can say right now. `pays`: also whether this payment still needs its money. */
export async function purseOf(app: App, { user_id: userId, wallet }: PersonRow, pays: Hex | null = null): Promise<Purse | null> {
  try {
    const all = new Set([...(await kept(app, app.sql, userId)).map((one) => one.pays), pays].filter((one) => one !== null));
    // The newest ones, if somebody asked for more than one question holds. What isn't asked about counts as unpaid.
    const numbers = [...all].slice(-AT_MOST);
    const { has, promised, asOf, settled } = await app.money.purse({ userId, wallet, ...(numbers.length > 0 && { numbers }) });
    if (has === null || promised === null || asOf === null) return null;
    return { has: toUnits(has), free: toUnits(has) - toUnits(promised), at: BigInt(Date.parse(asOf) / 1_000), settled: new Set(settled) };
  } catch (err) {
    if (!(err instanceof MoneyUnanswered)) throw err;
    app.log.warn({ err: messageOf(err) }, 'what is promised out of a wallet could not be asked');
    return null;
  }
}
/** Which of these the network has taken by its newest block, though our books may not show it yet. */
export async function cameOf({ network }: App, moves: readonly MoveRow[]): Promise<readonly MoveRow[]> {
  if (moves.length === 0) return [];
  const newest = await network.newest();
  const taken = await Promise.all(moves.map((move) => network.taken(move, newest)));
  return moves.filter((_, i) => taken[i]);
}
/** What the wallet has free, and what is on its way out of savings and isn't in that yet. */
export interface Counted {
  readonly purse: Purse | null;
  /** Null: nobody can say right now. */
  readonly coming: bigint | null;
}
/**
 * The wallet is read at the newest block and our books a moment behind it, so what has just come can lie in the wallet while it still stands there as on its
 * way. The network is asked before and after the wallet is read, until nothing came in between: then each dollar is in one of the two. If something keeps
 * coming, what may be in the wallet already isn't called coming: rather too little for a moment than twice.
 */
export async function countedOnce(app: App, picture: Picture, first: Purse | null): Promise<Counted> {
  const outs = picture.going.filter((move) => move.way === 'out');
  let purse = first;
  if (purse === null) return { purse, coming: null };
  try {
    // The wallet read starts alongside pictureOf. If the books advanced during that read,
    // the withdrawal can already be off the list. Two blocks can share the same second.
    if (outs.length === 0) {
      const at = picture.head.newest.time;
      const stale = purse.at < at || (purse.at === at && purse.has !== picture.has);
      return { purse: stale ? await purseOf(app, picture.person) : purse, coming: 0n };
    }
    let came = await cameOf(app, outs);
    for (let left = 2; ; left--) {
      purse = await purseOf(app, picture.person);
      const now = await cameOf(app, outs);
      if (now.length === came.length || left === 0) return { purse, coming: comingOut(picture) - sum(now, 'out') };
      came = now;
    }
  } catch (err) {
    app.log.warn({ err }, 'whether money from savings has come could not be asked');
    return { purse, coming: null };
  }
}
/** The payment that takes a part out of their savings itself, over or not. */
export async function besideOf(db: Db, userId: string): Promise<BesideRow | null> {
  const [row] = await db<BesideRow[]>`SELECT pays, units, dies_at FROM beside WHERE user_id = ${userId}`;
  return row ?? null;
}
interface BesideRow {
  readonly pays: Hex;
  readonly units: string;
  readonly dies_at: bigint;
}
export const openMoves = (db: Db, userId: string) =>
  movesWhere(db, db`WHERE m.user_id = ${userId} AND m.over IS NULL AND r.run IS NULL ORDER BY m.created_at`);
