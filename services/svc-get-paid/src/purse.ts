import { setTimeout as sleep } from 'node:timers/promises';
import { Refusal } from '@intafaced/feature-kit';
import type { Address } from 'viem';
import type { App } from './app.js';
import { sees } from './app.js';
import { transact, type Db } from './db.js';
import { toAmount } from './money.js';
import type { Head } from './network.js';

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
const unseen = () => new Refusal('get_paid.network_unseen', 'We can’t see the network right now. Nothing was sent. Try again in a moment.');
export function seenNow(app: App): Head {
  if (!sees(app) || app.head === null) throw unseen();
  return app.head;
}
/** One thing at a time for one of these, so that two calls at once can't both pass a limit. */
export const oneAtATime = (tx: Db, what: string) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${`get-paid:${what}`}, 0))`;

/** We may send it, or it is out in the world already: whoever has seen it there can hand it in until its time is over, whatever we think of it by now. */
const canGo = (db: Db, now: bigint) => db`(dead_at IS NULL OR (was_sent AND valid_before > ${now}))`;
/**
 * Signed away from this wallet, due, and not gone, each at the most that was ever signed under its number: an earlier signature is still good at the token.
 * A payment for a later month counts from its first day, and `ahead` so many seconds before it. `after`: also what left it after this block.
 */
export async function heldBy(
  db: Db,
  wallet: Address,
  { now, after, ahead = 0n }: { now: bigint; after: bigint; ahead?: bigint },
): Promise<bigint> {
  const [row] = await db<{ units: string }[]>`
    SELECT coalesce(sum(greatest(units, (SELECT max(was) FROM unnest(was_units) was))), 0)::text AS units FROM payments WHERE from_wallet = ${wallet} AND signature IS NOT NULL AND NOT waits
      AND ${canGo(db, now)} AND valid_after < ${now + ahead} AND ((outcome IS NULL AND seen IS NULL) OR (seen = 'paid' AND seen_block > ${after}))`;
  return BigInt(row?.units ?? '0');
}
/**
 * What lies at an address that a page made and is for nothing that is signed. Here a later month counts too, because that is what it was sent for, and what
 * waits for the rest of its money counts as well: whoever wants that back stops it first. What somebody stopped and we never sent can't go any more.
 */
export async function freeAt(db: Db, wallet: Address, { has, block, time }: At): Promise<bigint> {
  const [row] = await db<{ units: string }[]>`
    SELECT coalesce(sum(greatest(units, (SELECT max(was) FROM unnest(was_units) was))), 0)::text AS units FROM payments
    WHERE from_wallet = ${wallet} AND signature IS NOT NULL AND ${canGo(db, time)}
      AND ((outcome IS NULL AND seen IS NULL AND (stop_asked_at IS NULL OR was_sent)) OR (seen = 'paid' AND seen_block > ${block}))`;
  const left = has - BigInt(row?.units ?? '0');
  return left > 0n ? left : 0n;
}
export interface At {
  readonly has: bigint;
  readonly block: bigint;
  readonly time: bigint;
}
/** What a wallet has in the newest block that we know, or null when nobody says. */
export async function lies(app: App, wallet: Address): Promise<At | null> {
  if (app.head === null) return null;
  const { block, time } = app.head;
  return app.network.balanceAt(wallet, block).then(
    (has) => ({ has, block, time }),
    () => null,
  );
}
class TooLittle extends Refusal {
  /** Only what it takes. What a wallet has left is nobody's to read who merely names it. */
  constructor(units: bigint) {
    super('get_paid.not_enough', `It takes $${toAmount(units)} now, and this wallet has less.`);
  }
}
/**
 * One wallet's payments, one at a time, each against what is really left. What it has is asked of the network before the lock, at a block that is
 * written down with it, because the network can be slow. What is signed away is counted inside the lock. The token itself has the last word.
 *
 * These are the promises of this service alone. What other parts of the app have signed away from the same wallet, svc-money knows (`promises.ts`).
 */
export async function withMoney<T>(
  app: App,
  wallet: Address,
  work: (tx: Db, enough: (units: bigint, more?: { readonly onlyHas: boolean }) => Promise<void>) => Promise<T>,
): Promise<T> {
  seenNow(app);
  const { has, block } = await app.network.purse(wallet).catch(() => {
    throw unseen();
  });
  const once = () =>
    transact(app.sql, async (tx) => {
      await oneAtATime(tx, `wallet:${wallet}`);
      // `onlyHas`: by what everybody can read of it on the network, and nothing of what it has signed away here.
      return work(tx, async (units, { onlyHas } = { onlyHas: false }) => {
        const held = units === 0n || onlyHas ? 0n : await heldBy(tx, wallet, { now: seenNow(app).time, ahead: APART, after: block });
        if (units > 0n && has - held < units) throw new TooLittle(units);
      });
    });
  try {
    return await once();
  } catch (err) {
    if (!(err instanceof TooLittle)) throw err;
    // Something that was in that block already and that our rounds hadn't seen has counted twice. So a no is only said once they have seen it.
    for (const end = Date.now() + LONGEST_MS; (app.head?.block ?? 0n) < block;) {
      if (Date.now() > end) throw unseen();
      await sleep(Math.min(app.settings.GET_PAID_POLL_MS, 250));
    }
    return once();
  }
}
