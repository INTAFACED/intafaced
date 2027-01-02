import { setTimeout as sleep } from 'node:timers/promises';
import { Refusal } from '@intafaced/feature-kit';
import type { Address } from 'viem';
import type { App } from './app.js';
import { sees } from './app.js';
import { transact, type Db } from './db.js';
import { toAmount } from './money.js';
import type { Head } from './network.js';
import { unseen } from './promises.js';
import { termsOf, type PaymentRow } from './rows.js';

const LONGEST_MS = 8_000;
/** Two services of ours can be so many seconds apart. What another one has just let somebody sign for now counts here too. */
const APART = 15n;
const STILL_SECONDS = 3;
/** On the practice network time stands still while nothing happens, and whoever buys now begins now. So it is brought to the clock first. */
export async function keepUp(app: App): Promise<void> {
  if (app.practice === null) return;
  const now = () => BigInt(Math.floor(Date.now() / 1000) - STILL_SECONDS);
  if (app.head !== null && app.head.time >= now()) return;
  const wanted = now();
  await app.network.makeBlock().catch(() => undefined);
  for (const end = Date.now() + LONGEST_MS; app.head === null || app.head.time < wanted;) {
    if (Date.now() > end) throw unseen();
    await sleep(Math.min(app.settings.GET_PAID_POLL_MS, 100));
  }
}
export function seenNow(app: App): Head {
  if (!sees(app) || app.head === null) throw unseen();
  return app.head;
}
/** One thing at a time for one of these, so that two calls at once can't both pass a limit. */
export const oneAtATime = (tx: Db, what: string) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${`get-paid:${what}`}, 0))`;

/** We may send it, or it is out in the world already: whoever has seen it there can hand it in until its time is over, whatever we think of it by now. */
const canGo = (db: Db, now: bigint) => db`(dead_at IS NULL OR (was_sent AND valid_before > ${now}))`;
/**
 * One block of the network, what a wallet has in it, and which of its payments are in it already. All of it is asked by the block's own hash. A number
 * isn't enough: where the network takes blocks back, another one has the same number, and a payment that we have seen can be missing in it.
 */
export interface At {
  readonly has: bigint;
  readonly block: bigint;
  readonly time: bigint;
  /** Taken from `has` already. A payment that nobody has asked about is never in here, so it counts as one that can still go. */
  readonly gone: readonly string[];
}
type Block = Pick<Head, 'block' | 'hash' | 'time'>;
/** What lies there by this block. */
export async function lies(app: App, wallet: Address, { block, hash, time }: Block): Promise<At> {
  const has = await app.network.balanceAt(wallet, hash);
  // Read after the block: whoever signs later can't be in it.
  const open = await app.sql<
    PaymentRow[]
  >`SELECT * FROM payments WHERE from_wallet = ${wallet} AND signature IS NOT NULL AND outcome IS NULL`;
  const unused = await Promise.all(open.map((p) => app.network.isUnused(termsOf(p), hash)));
  return { has, block, time, gone: open.flatMap((p, i) => (unused[i] ? [] : [p.id])) };
}
/** The same in the newest block that our rounds have seen, or null when nobody says. */
export async function liesNow(app: App, wallet: Address): Promise<At | null> {
  return app.head === null ? null : lies(app, wallet, app.head).catch(() => null);
}
/** Signed away and not in that block: it is still to go, or it was seen in a block that isn't under this one. */
const toGo = (db: Db, { block, time, gone }: Omit<At, 'has'>) => db`
  signature IS NOT NULL AND id <> ALL(${gone}::uuid[])
  AND ((outcome IS NULL AND (seen IS NOT NULL OR ${canGo(db, time)})) OR (outcome = 'paid' AND seen_block > ${block}))`;
/**
 * Signed away from this wallet, due, and not gone, each at the most that was ever signed under its number: an earlier signature is still good at the token.
 * A payment for a later month counts from its first day, and `ahead` so many seconds before it.
 */
export async function heldBy(
  db: Db,
  wallet: Address,
  { ahead = 0n, ...at }: Omit<At, 'has'> & { readonly ahead?: bigint },
): Promise<bigint> {
  const [row] = await db<{ units: string }[]>`
    SELECT coalesce(sum(greatest(units, (SELECT max(was) FROM unnest(was_units) was))), 0)::text AS units FROM payments
    WHERE from_wallet = ${wallet} AND NOT waits AND valid_after < ${at.time + ahead} AND ${toGo(db, at)}`;
  return BigInt(row?.units ?? '0');
}
/**
 * What lies at an address that a page made and is for nothing that is signed. Here a later month counts too, because that is what it was sent for, and what
 * waits for the rest of its money counts as well: whoever wants that back stops it first. What somebody stopped and we never sent can't go any more.
 */
export async function freeAt(db: Db, wallet: Address, at: At): Promise<bigint> {
  const [row] = await db<{ units: string }[]>`
    SELECT coalesce(sum(greatest(units, (SELECT max(was) FROM unnest(was_units) was))), 0)::text AS units FROM payments
    WHERE from_wallet = ${wallet} AND ${toGo(db, at)} AND NOT (seen IS NULL AND stop_asked_at IS NOT NULL AND NOT was_sent)`;
  const left = at.has - BigInt(row?.units ?? '0');
  return left > 0n ? left : 0n;
}
class TooLittle extends Refusal {
  /** Only what it takes. What a wallet has left is nobody's to read who merely names it. */
  constructor(units: bigint) {
    super('get_paid.not_enough', `It takes $${toAmount(units)} now, and this wallet has less.`);
  }
}
/**
 * One wallet's payments, one at a time, each against what is really left. What it has is asked of the network before the lock, because the
 * network can be slow. What is signed away is counted inside the lock. The token itself has the last word.
 *
 * These are the promises of this service alone. What other parts of the app have signed away from the same wallet, svc-money knows (`promises.ts`).
 */
export async function withMoney<T>(
  app: App,
  wallet: Address,
  work: (tx: Db, enough: (units: bigint, more?: { readonly onlyHas: boolean }) => Promise<void>) => Promise<T>,
): Promise<T> {
  seenNow(app);
  /** `exact`: also which payments are in that block already. Without it each open one counts as still to go, which is never too little. */
  const once = async (exact: boolean) => {
    const at = await app.network
      .newest()
      .then(async (newest) => {
        const block = { ...newest, time: seenNow(app).time };
        return exact ? lies(app, wallet, block) : { has: await app.network.balance(wallet, block.hash), ...block, gone: [] };
      })
      .catch(() => {
        throw unseen();
      });
    return transact(app.sql, async (tx) => {
      await oneAtATime(tx, `wallet:${wallet}`);
      // `onlyHas`: by what everybody can read of it on the network, and nothing of what it has signed away here.
      return work(tx, async (units, { onlyHas } = { onlyHas: false }) => {
        const held = units === 0n || onlyHas ? 0n : await heldBy(tx, wallet, { ...at, time: seenNow(app).time, ahead: APART });
        if (units > 0n && at.has - held < units) throw new TooLittle(units);
      });
    });
  };
  try {
    return await once(false);
  } catch (err) {
    if (!(err instanceof TooLittle)) throw err;
    // What the network had taken already has counted twice. So a no is only said once each payment was looked for in the very block that the money was read in.
    return once(true);
  }
}
