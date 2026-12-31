import { lowerHex, Refusal } from '@intafaced/feature-kit';
import type { Carry, MoneyPromise, Purse, Room, Take, TakeNo } from '@intafaced/money-contract';
import { again, decide, promiseOf, purseOf, UNSEEN_PURSE, type Kept, type Seen } from '@intafaced/money-contract/rules';
import type { Address, Hex } from 'viem';
import type { App } from './app.js';
import { keptOf, lower, write, type Db, type PromiseRow } from './db.js';
import { nameOf, type Block } from './network.js';
import { allowed, leftOf, onePerson } from './payers.js';

const WHY: Record<TakeNo, string> = {
  'money.not_enough': 'There isn’t enough in the wallet for this.',
  'money.over': 'Its time is over, or it was let go.',
  'money.key_used': 'This key stands for something else already.',
  'money.number_used': 'This payment number stands for something else already.',
  'money.refund_unknown': 'What this gives back isn’t known here, or hasn’t arrived.',
  'money.refund_too_much': 'That is more than was paid.',
  'money.off': 'Payments from this wallet are turned off by its owner.',
  'money.over_day': 'That is more than may leave in a day.',
  'money.not_there': 'Savings go only into the contract that brings them back.',
};
const no = (code: TakeNo, more = '') => new Refusal(code, WHY[code] + more);
const unseen = (why: string) => new Refusal('money.unseen', `Nobody can say right now, and nothing was taken: ${why}.`);
const notFound = () => new Refusal('money.not_found', 'There is no such promise of yours.');

const LAST_FINAL = 20;

/** One wallet, one thing at a time: two that ask at once can't both have the same dollar, whichever part of the app they come from. */
const oneAtATime = (tx: Db, wallet: string) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${`money:${wallet}`}, 0))`;

/**
 * What can still leave this wallet, or has left it in a block after `after`. Without that one, a payment that has just become final would be neither in
 * the promises nor missing in a balance that is a few blocks old. The last ones that became final are always looked at again: a node that was left behind
 * on another branch can show a higher block that never had them.
 */
const openOf = (db: Db, wallet: string, after: bigint) => db<PromiseRow[]>`
  SELECT * FROM promises WHERE wallet = ${wallet} AND (ended IS NULL OR (ended = 'final' AND (seen_block > ${after} OR id IN (
    SELECT id FROM promises WHERE wallet = ${wallet} AND ended = 'final' ORDER BY seen_block DESC LIMIT ${LAST_FINAL}))))`;

/** A wallet at one block: what it has, and which of its open numbers had been taken by then, each by its `nameOf`. */
interface Look extends Seen {
  readonly looked: ReadonlySet<string>;
  readonly gone: ReadonlySet<string>;
}
async function look(app: App, wallet: Address, numbers: readonly { readonly room: Room; readonly nonce: Hex }[]): Promise<Look> {
  try {
    const block: Block = await app.network.newest();
    const open = await openOf(app.sql, wallet, block.number);
    const looked = new Map([...open, ...numbers].map(({ room, nonce }) => [nameOf({ room, wallet, nonce }), { room, wallet, nonce }]));
    const [has, gone] = await Promise.all([app.network.has(wallet, block), app.network.taken([...looked.values()], block)]);
    return { has, block: block.number, time: block.time, looked: new Set(looked.keys()), gone };
  } catch (err) {
    app.log.warn({ err }, 'a wallet could not be read');
    throw unseen('the network can’t be seen');
  }
}
/**
 * What the balance of that block doesn't show yet. Both are of the same block, so a payment is in one of the two and never in both, however far behind or
 * ahead our own watch is. One that nobody has looked at was promised a moment ago, and counts.
 */
const waiting = (app: App, rows: readonly PromiseRow[], { gone }: Look): Kept[] =>
  rows.filter((row) => !gone.has(nameOf(row))).map((row) => ({ ...keptOf(row, app.network.chainId), end: null, fact: null }));

async function everybodyHasCarried(app: App): Promise<void> {
  const said = new Set((await app.sql<{ room: string }[]>`SELECT room FROM carried`).map((row) => row.room));
  const missing = app.rooms.filter((room) => !said.has(room));
  if (missing.length > 0) throw unseen(`${missing.join(' and ')} hasn’t said yet what it had promised before`);
}

export async function take(app: App, room: Room, { userId, wallet: given, takes }: Take): Promise<{ promises: MoneyPromise[] }> {
  const { sql, network } = app;
  if (!app.rooms.includes(room)) throw unseen(`${room} isn’t on the list of those who pay from the wallets`);
  await everybodyHasCarried(app);
  if (room === 'save' && takes.some((one) => one.to !== network.savings)) throw no('money.not_there');
  const wallet = lowerHex(given);
  const keys = takes.map((one) => one.key);
  const nonces = takes.map((one) => lowerHex(one.nonce));
  const underKeys = (db: Db) => db<PromiseRow[]>`SELECT * FROM promises WHERE room = ${room} AND key IN ${db(keys)}`;
  const kept = (rows: readonly PromiseRow[]) => rows.map((row) => keptOf(row, network.chainId));

  for (let left = 2; ; left--) {
    const seen = await look(
      app,
      wallet,
      nonces.map((nonce) => ({ room, nonce })),
    );
    const said = await sql.begin(async (tx) => {
      await onePerson(tx, userId);
      await oneAtATime(tx, wallet);
      const ward = await allowed(tx, app, userId);
      const [open, known, numbers] = await Promise.all([
        openOf(tx, wallet, seen.block),
        underKeys(tx),
        tx<PromiseRow[]>`SELECT * FROM promises WHERE wallet = ${wallet} AND nonce IN ${tx(nonces)}`,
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
        takes,
        open: waiting(app, open, seen),
        known: kept(known),
        numbers: kept(numbers),
        refunded,
        seen,
        ward,
      });
      if ('no' in said) return { ...said, ward, sure: open.every((row) => seen.looked.has(nameOf(row))) };
      // The token has taken the number of something that was never promised here. It will take it for nothing else.
      if (said.fresh.some((terms) => seen.gone.has(nameOf({ room, wallet, nonce: lowerHex(terms.nonce) }))))
        return { no: 'money.number_used', ward, sure: true } as const;
      for (const terms of said.lower) await lower(tx, { room, terms });
      for (const terms of said.fresh)
        if (!(await write(tx, { room, userId, wallet, terms })))
          throw new Error('a promise was written by somebody who doesn’t have the lock');
      return { rows: await underKeys(tx) };
    });
    if (said.rows !== undefined) {
      const promises = kept(said.rows).map((one) => promiseOf(one, seen.time));
      return { promises: keys.flatMap((key) => promises.find((one) => one.key === key) ?? []) };
    }
    // Something that was promised a moment ago may have moved by that block already, and then it has counted twice. So a no is said after another look.
    if (said.no === 'money.over_day') throw no(said.no, ` ${leftOf(said.ward)} dollars are left of it.`);
    if (said.no !== 'money.not_enough' || said.sure || left === 0) throw no(said.no);
  }
}

/** Signed before promises were kept here, so it is written down and not judged. The same rows again change nothing. */
export async function carry(app: App, room: Room, { rows, last }: Carry): Promise<{ kept: number }> {
  let fresh = 0;
  await app.sql.begin(async (tx) => {
    // In one order, so that two that carry at once don't wait for each other.
    for (const wallet of [...new Set(rows.map((row) => row.wallet))].sort()) await oneAtATime(tx, wallet);
    for (const { userId, wallet, signedAt, ...terms } of rows) {
      if (await write(tx, { room, userId, wallet, terms, signedAt })) {
        fresh++;
        continue;
      }
      const [before] = await tx<PromiseRow[]>`SELECT * FROM promises WHERE room = ${room} AND key = ${terms.key}`;
      if (before === undefined) throw no('money.number_used');
      const is = again(keptOf(before, app.network.chainId), { userId, wallet, terms });
      if (is === 'lower') await lower(tx, { room, terms });
      else if (is !== 'same') throw no(is);
    }
    if (last) await tx`INSERT INTO carried (room) VALUES (${room}) ON CONFLICT DO NOTHING`;
  });
  return { kept: fresh };
}

async function own(db: Db, room: Room, key: string): Promise<PromiseRow> {
  const [row] = await db<PromiseRow[]>`SELECT * FROM promises WHERE room = ${room} AND key = ${key}`;
  if (row === undefined) throw notFound();
  return row;
}
const answer = (app: App, row: PromiseRow): MoneyPromise =>
  promiseOf(keptOf(row, app.network.chainId), app.head?.newest.time ?? BigInt(Math.floor(Date.now() / 1000)));

export const read = async (app: App, room: Room, key: string): Promise<MoneyPromise> => answer(app, await own(app.sql, room, key));

/** Only while the network has shown nothing of it. */
export async function letGo(app: App, room: Room, key: string): Promise<MoneyPromise> {
  await app.sql`UPDATE promises SET ended = 'never_signed' WHERE room = ${room} AND key = ${key} AND ended IS NULL AND seen IS NULL`;
  return read(app, room, key);
}

export async function purse(app: App, given: string): Promise<Purse> {
  const wallet = lowerHex(given);
  try {
    await everybodyHasCarried(app);
    const seen = await look(app, wallet, []);
    return purseOf(waiting(app, await openOf(app.sql, wallet, seen.block), seen), seen);
  } catch (err) {
    if (err instanceof Refusal) return UNSEEN_PURSE;
    throw err;
  }
}
