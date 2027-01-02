import { setTimeout as sleep } from 'node:timers/promises';
import { lowerHex, Refusal } from '@intafaced/feature-kit';
import {
  toSeconds,
  toUnits,
  type Carry,
  type Held,
  type MoneyPromise,
  type Purse,
  type Room,
  type Take,
  type TakeNo,
  type Whose,
} from '@intafaced/money-contract';
import {
  carried,
  decide,
  promiseOf,
  purseOf,
  settledOf,
  unseenPurse,
  type Kept,
  type Refused,
  type Seen,
} from '@intafaced/money-contract/rules';
import type { Address, Hex } from 'viem';
import type { App } from './app.js';
import { alsoFor, keptOf, write, type Db, type PromiseRow } from './db.js';
import { nameOf } from './network.js';
import { proven, sawTime } from './network-state.js';
import { allowed, dayLeft, leftOf } from './payers.js';
import { settleRaise } from './raises.js';
import { announcedFor } from './refunds.js';
import { onePerson } from './said.js';

const WHY: Record<TakeNo, string> = {
  'money.not_enough': 'There isn’t enough in the wallet for this.',
  'money.over': 'Its time is over.',
  'money.key_used': 'This key stands for something else already.',
  'money.number_used': 'This payment number stands for something else already.',
  'money.refund_unknown': 'What this gives back isn’t known here, or it would go to somebody who didn’t pay it.',
  'money.refund_early': 'What this gives back has only just arrived. It can be given back once the network can’t take it back any more.',
  'money.refund_too_much': 'That is more than was paid.',
  'money.off': 'Payments from this wallet are turned off by its owner, or this was signed before they went again.',
  'money.frozen': 'They have frozen everything of theirs, so nothing leaves.',
  'money.over_day': 'That is more than may leave in a day.',
  'money.not_there': 'Savings go only into the contract that brings them back.',
  'money.other_owner': 'This wallet belongs to somebody else here.',
  'money.wallet_held': 'Something else that was signed for this wallet has to be over first.',
};
const no = (code: TakeNo, more = '') => new Refusal(code, WHY[code] + more);
const unseen = (why: string) => new Refusal('money.unseen', `Nobody can say right now, and nothing was taken: ${why}.`);
const notFound = () => new Refusal('money.not_found', 'There is no such promise of yours.');

/** One wallet, one thing at a time: two that ask at once can't both have the same dollar, whichever part of the app they come from. */
export const oneAtATime = (tx: Db, wallet: string) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${`money:${wallet}`}, 0))`;

/**
 * What can still leave this wallet, or has left it for good in a block after `after`. That one is the last that is proven to lie under the block whose
 * balance is read, so whatever left for good before it is missing in that balance already.
 */
const isOpen = (db: Db, after: bigint) => db`(ended IS NULL OR (ended = 'final' AND seen_block > ${after}))`;
const openOf = (db: Db, wallet: string, after: bigint) => db<PromiseRow[]>`
  SELECT * FROM promises WHERE wallet = ${wallet} AND ${isOpen(db, after)}`;

/** A wallet at one block: what it has, and which of its open numbers had been taken by then, each by its `nameOf`. */
interface Look extends Seen {
  readonly looked: ReadonlySet<string>;
  readonly gone: ReadonlySet<string>;
  /** The last block that nothing can take back. This one lies on its branch. */
  readonly after: bigint;
}
async function look(
  app: App,
  wallet: Address,
  numbers: readonly { readonly room: Room; readonly nonce: Hex; readonly by?: Address | null }[],
): Promise<Look> {
  try {
    const known = await proven(app.sql);
    if (known === null) throw new Error('nobody has seen the network yet');
    return await app.network.asOfNewest(async (block) => {
      if (!(await app.network.under(known.final, block)))
        throw new Error('a node shows a block that isn’t on the branch of the last final one');
      const open = await openOf(app.sql, wallet, known.final.number);
      const looked = new Map(
        [...open, ...numbers].map(({ room, nonce, by }) => [nameOf({ room, wallet, nonce, by }), { room, wallet, nonce, by }]),
      );
      const [has, gone] = await Promise.all([app.network.has(wallet, block), app.network.taken([...looked.values()], block)]);
      await sawTime(app.sql, known, block.time);
      const now = known.newestTime > block.time ? known.newestTime : block.time;
      return { has, block: block.number, time: block.time, now, after: known.final.number, looked: new Set(looked.keys()), gone };
    });
  } catch (err) {
    app.log.warn({ err }, 'a wallet could not be read');
    throw unseen('the network can’t be seen');
  }
}
/** Whose a wallet is here, and whether something contradicts what stands. */
interface Owned {
  readonly owner: string | null;
  readonly held: boolean;
}
export async function owned(db: Db, wallet: string): Promise<Owned> {
  const [[row], [held]] = await Promise.all([
    db<{ user_id: string }[]>`SELECT user_id FROM wallets WHERE wallet = ${wallet}`,
    db`SELECT 1 FROM held WHERE wallet = ${wallet} AND over_at IS NULL LIMIT 1`,
  ]);
  return { owner: row?.user_id ?? null, held: held !== undefined };
}
/** From the first promise on it is theirs. Asked under the wallet's lock. */
const itIsTheirs = (tx: Db, { userId, wallet }: Whose) => tx`
  INSERT INTO wallets (wallet, user_id) VALUES (${wallet}, ${userId}) ON CONFLICT DO NOTHING`;

/**
 * What the balance of that block doesn't show yet. Both are of the same block, so a payment is in one of the two and never in both, however far behind or
 * ahead our own watch is. One that nobody has looked at was promised a moment ago, and counts.
 */
const waiting = (app: App, rows: readonly PromiseRow[], { gone }: Look): Kept[] =>
  rows
    .filter((row) => !gone.has(nameOf(row)))
    // A node that is behind doesn't show that something moved after all.
    .map((row) => ({ ...keptOf(row, app.network.chainId), end: null, fact: null, letGo: row.let_go_at !== null && row.seen === null }));

/** So often a wallet is looked at again before somebody hears a no that more money would change. */
const LOOKS = 2;
const ANSWER_LASTS_MS = 3_000;
const CATCHES_UP_MS = 400;
/** Whether they have frozen everything, by whoever alone knows it, and since when we know. Without an answer nothing new leaves. */
async function frozenNow(app: App, userId: string): Promise<{ frozen: boolean; asked: number }> {
  const asked = performance.now();
  try {
    return { frozen: await app.freeze.frozen(userId), asked };
  } catch (err) {
    app.log.warn({ err }, 'nobody could say whether everything of somebody is frozen');
    throw unseen('it isn’t known whether everything is frozen');
  }
}
async function everybodyHasCarried(app: App): Promise<void> {
  const said = new Set((await app.sql<{ room: string }[]>`SELECT room FROM carried`).map((row) => row.room));
  const missing = app.rooms.filter((room) => !said.has(room));
  if (missing.length > 0) throw unseen(`${missing.join(' and ')} hasn’t said yet what it had promised before`);
}

export async function take(app: App, room: Room, { userId, wallet: given, takes }: Take): Promise<{ promises: MoneyPromise[] }> {
  const { sql, network } = app;
  if (!app.rooms.includes(room)) throw unseen(`${room} isn’t on the list of those who pay from the wallets`);
  await everybodyHasCarried(app);
  if (room === 'save' && takes.some((one) => !network.savings.some((at) => at === one.to))) throw no('money.not_there');
  const wallet = lowerHex(given);
  // Only the cards of `people-pay` are ever in somebody else's hands.
  if (takes.some(({ by }) => by !== undefined && (room !== 'people-pay' || by === wallet)))
    throw new Refusal('money.input_invalid', 'Whoever signs for another wallet holds a card of it.');
  const keys = takes.map((one) => one.key);
  const numbers = takes.map(({ nonce, by }) => ({ room, nonce: lowerHex(nonce), by: by === undefined ? null : lowerHex(by) }));
  const nonces = numbers.map(({ nonce }) => nonce);
  const underKeys = (db: Db) => db<PromiseRow[]>`SELECT * FROM promises WHERE room = ${room} AND key IN ${db(keys)}`;
  const kept = (rows: readonly PromiseRow[]) => rows.map((row) => keptOf(row, network.chainId));

  await settleRaise(app, userId, { dueOnly: true });
  for (let left = LOOKS; ; left--) {
    const seen = await look(app, wallet, numbers);
    const { frozen, asked } = await frozenNow(app, userId);
    const said = await sql.begin(async (tx) => {
      await onePerson(tx, userId);
      await oneAtATime(tx, wallet);
      const [ward, whose, latest, refused] = await Promise.all([
        allowed(tx, app, {
          userId,
          wallet,
          takes: takes.map(({ nonce, by, amount, validFrom, diesAt }) => ({
            nonce: lowerHex(nonce),
            by: by === undefined ? null : lowerHex(by),
            units: toUnits(amount),
            validFrom,
            diesAt,
          })),
        }),
        owned(tx, wallet),
        proven(tx),
        tx<Refused[]>`SELECT key, code FROM refused WHERE room = ${room} AND key IN ${tx(keys)}`,
      ]);
      const [open, known, same, announced] = await Promise.all([
        openOf(tx, wallet, seen.after),
        underKeys(tx),
        tx<PromiseRow[]>`SELECT * FROM promises WHERE wallet = ${wallet} AND nonce IN ${tx(nonces)}`,
        announcedFor(tx, wallet, nonces),
      ]);
      const back = takes.flatMap(({ refunds }) => refunds ?? []);
      const paidBack =
        back.length === 0
          ? []
          : await tx<PromiseRow[]>`SELECT * FROM promises WHERE room = ${room} AND (key IN ${tx(back)} OR refunds IN ${tx(back)})`;
      const refunded = new Map(
        kept(paidBack).flatMap((paid) =>
          back.includes(paid.terms.key)
            ? [[paid.terms.key, { paid, back: kept(paidBack).filter((one) => one.terms.refunds === paid.terms.key) }] as const]
            : [],
        ),
      );
      const said = decide({
        room,
        userId,
        wallet,
        owner: whose.owner,
        held: whose.held,
        frozen,
        refused,
        takes,
        open: waiting(app, open, seen),
        known: kept(known),
        numbers: kept(same),
        refunded,
        announced,
        seen: latest !== null && latest.newestTime > seen.now ? { ...seen, now: latest.newestTime } : seen,
        ward,
      });
      /** For good, so it is written down. */
      const refuse = async (code: TakeNo) => {
        const rows = keys.filter((key) => !known.some((row) => row.key === key)).map((key) => ({ room, key, code }));
        if (rows.length > 0) await tx`INSERT INTO refused ${tx(rows)} ON CONFLICT DO NOTHING`;
        return { no: code, ward };
      };
      if ('no' in said) {
        if (said.no === 'money.not_enough') {
          // A node that is behind may not have seen yet what just came in. If all of them are, nobody knows.
          if (latest !== null && seen.time < latest.newestTime) return { behind: true } as const;
          // Something that was promised a moment ago may have moved by that block already, and then it has counted twice. It also has when a node answers
          // in the middle of a new block, the balance from after a payment and its number from before it. So this no is said after another look, if
          // anything is still on its way.
          const sameTwice = open.every((row) => seen.gone.has(nameOf(row)) || (left < LOOKS && seen.looked.has(nameOf(row))));
          if (left > 0 && !sameTwice) return null;
        }
        return refuse(said.no);
      }
      // Whoever waited here for long may have frozen everything in the meantime.
      if (performance.now() - asked > ANSWER_LASTS_MS) return null;
      if (frozen) throw unseen('everything of theirs is frozen, and what was agreed to before waits until they thaw it');
      // The token has taken the number of something that was never promised here. It will take it for nothing else.
      if (
        said.fresh.some(({ nonce, by }) =>
          seen.gone.has(nameOf({ room, wallet, nonce: lowerHex(nonce), by: by === undefined ? null : lowerHex(by) })),
        )
      )
        return refuse('money.number_used');
      if (said.fresh.length > 0) await itIsTheirs(tx, { userId, wallet });
      for (const terms of said.lower) await alsoFor(tx, { room, terms });
      for (const terms of said.fresh)
        if (!(await write(tx, { room, userId, wallet, terms })))
          throw new Error('a promise was written by somebody who doesn’t have the lock');
      return { rows: await underKeys(tx) } as const;
    });
    if (said === null) {
      if (left === 0) throw unseen('too many ask for this wallet at once');
      continue;
    }
    if ('behind' in said) {
      if (left === 0) throw unseen('every node that answered is behind');
      await sleep(CATCHES_UP_MS);
      continue;
    }
    if ('no' in said)
      throw no(said.no, said.no === 'money.over_day' ? ` ${leftOf({ ...said.ward, counted: said.ward.all })} dollars are left of it.` : '');
    const promises = kept(said.rows).map((one) => promiseOf(one, seen.now));
    return { promises: keys.flatMap((key) => promises.find((one) => one.key === key) ?? []) };
  }
}

/**
 * Signed before promises were kept here, so it is written down and not judged. The same rows again change nothing. One that contradicts what stands here
 * holds up its own wallet, and nobody else hears of it.
 */
export async function carry(app: App, room: Room, { rows, last }: Carry): Promise<{ kept: number; held: Held[] }> {
  const { chainId } = app.network;
  let fresh = 0;
  const held: Held[] = [];
  await app.sql.begin(async (tx) => {
    // In one order, so that two that carry at once don't wait for each other.
    for (const wallet of [...new Set(rows.map((row) => row.wallet))].sort()) await oneAtATime(tx, wallet);
    for (const { userId, wallet, signedAt, ...terms } of rows) {
      const { owner } = await owned(tx, wallet);
      const same = await tx<PromiseRow[]>`
        SELECT * FROM promises WHERE (room = ${room} AND key = ${terms.key}) OR (wallet = ${wallet} AND nonce = ${terms.nonce})`;
      const [key, number] = [
        same.find((row) => row.room === room && row.key === terms.key),
        same.find((row) => row.wallet === wallet && row.nonce === terms.nonce),
      ];
      const is = carried({ userId, wallet, terms }, { key: key && keptOf(key, chainId), number: number && keptOf(number, chainId), owner });
      if (is === 'fresh') {
        if (!(await write(tx, { room, userId, wallet, terms, signedAt })))
          throw new Error('a promise was written by somebody who doesn’t have the lock');
        await itIsTheirs(tx, { userId, wallet });
        fresh++;
      } else if (is === 'amount') await alsoFor(tx, { room, terms });
      else if (is !== 'same') {
        held.push({ key: terms.key, why: is.held });
        const [now] = await tx`
          INSERT INTO held (room, key, user_id, wallet, nonce, units, dies_at, why)
          VALUES (${room}, ${terms.key}, ${userId}, ${wallet}, ${terms.nonce}, ${toUnits(terms.amount).toString()}, ${toSeconds(terms.diesAt)}, ${is.held})
          ON CONFLICT DO NOTHING RETURNING key`;
        if (now)
          app.log.error(
            { room, key: terms.key, why: is.held },
            'something that was signed contradicts what stands here, so its wallet waits',
          );
      }
    }
    if (last) await tx`INSERT INTO carried (room) VALUES (${room}) ON CONFLICT DO NOTHING`;
  });
  return { kept: fresh, held };
}

/** Of one person's own wallet, and of the part of the app that asks. Whatever else it is, it isn't here. */
export async function read(app: App, room: Room, { userId, wallet, key }: Whose & { readonly key: string }): Promise<MoneyPromise> {
  const [row] = await app.sql<PromiseRow[]>`
    SELECT * FROM promises WHERE room = ${room} AND key = ${key} AND user_id = ${userId} AND wallet = ${wallet}`;
  if (row === undefined) throw notFound();
  const known = await proven(app.sql);
  return promiseOf(keptOf(row, app.network.chainId), known?.newestTime ?? BigInt(Math.floor(Date.now() / 1000)));
}

/** Nobody had it, says whoever keeps the savings, and the network has to say so too. It goes on being looked at, and its number stays its own. */
export async function letGo(app: App, room: Room, whose: Whose & { readonly key: string }): Promise<MoneyPromise> {
  if (room !== 'save') throw new Refusal('money.service_only', 'What was signed can still go, so only the network ends it.');
  const { nonce } = await read(app, room, whose);
  const wallet = lowerHex(whose.wallet);
  const one = { room, wallet, nonce: lowerHex(nonce) };
  const { gone } = await look(app, wallet, [one]);
  if (!gone.has(nameOf(one)))
    await app.sql.begin(async (tx) => {
      await oneAtATime(tx, wallet);
      await tx`
        UPDATE promises SET let_go_at = COALESCE(let_go_at, now())
        WHERE room = ${room} AND key = ${whose.key} AND user_id = ${whose.userId} AND wallet = ${wallet} AND ended IS NULL AND seen IS NULL`;
    });
  return read(app, room, whose);
}

export async function purse(
  app: App,
  { userId, wallet: given, numbers }: Whose & { readonly numbers?: readonly string[] },
): Promise<Purse> {
  const wallet = lowerHex(given);
  const whose = await owned(app.sql, wallet);
  if (whose.owner !== null && whose.owner !== userId) throw no('money.other_owner');
  const { day } = await dayLeft(app, userId);
  if (whose.held) return unseenPurse(day);
  try {
    await everybodyHasCarried(app);
    const nonces = numbers?.map((number) => lowerHex(number)) ?? [];
    const inTheirs = (nonce: Hex) => ({ room: 'people-pay', wallet, nonce }) as const;
    const seen = await look(app, wallet, nonces.map(inTheirs));
    // In one answer of the database, so that a payment promised in this moment is in both or in neither.
    const rows = await app.sql<(PromiseRow & { readonly open: boolean })[]>`
      SELECT *, ${isOpen(app.sql, seen.after)} AS open FROM promises
      WHERE wallet = ${wallet} AND (${isOpen(app.sql, seen.after)} ${nonces.length === 0 ? app.sql`` : app.sql`OR nonce IN ${app.sql(nonces)}`})`;
    const open = waiting(
      app,
      rows.filter((row) => row.open),
      seen,
    );
    const kept = rows.map((row) => keptOf(row, app.network.chainId));
    return {
      ...purseOf(open, seen, day),
      ...(numbers !== undefined && {
        settled: settledOf(nonces, { gone: (nonce) => seen.gone.has(nameOf(inTheirs(lowerHex(nonce)))), kept, now: seen.now }),
      }),
    };
  } catch (err) {
    if (err instanceof Refusal) return unseenPurse(day);
    throw err;
  }
}
