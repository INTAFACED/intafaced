import { setTimeout as sleep } from 'node:timers/promises';
import { Refusal } from '@intafaced/feature-kit';
import type { Address } from 'viem';
import type { App } from './app.js';
import { sees } from './app.js';
import { transact, type Db } from './db.js';
import type { Head } from './network.js';

const LONGEST_MS = 8_000;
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

/**
 * Signed away from this wallet, due, and not gone, each at the most that was ever signed under its number: an earlier signature is still good at the token.
 * A payment for a later month counts from its first day. `after`: also what left it after this
 * block.
 */
async function heldBy(db: Db, wallet: Address, { before, after }: { before: bigint; after: bigint }): Promise<bigint> {
  const [row] = await db<{ units: string }[]>`
    SELECT coalesce(sum(greatest(units, (SELECT max(was) FROM unnest(was_units) was))), 0)::text AS units FROM payments WHERE from_wallet = ${wallet} AND signature IS NOT NULL AND dead_at IS NULL
      AND valid_after < ${before} AND ((outcome IS NULL AND seen IS NULL) OR (seen = 'paid' AND seen_block > ${after}))`;
  return BigInt(row?.units ?? '0');
}
class TooLittle extends Refusal {
  constructor() {
    super('get_paid.not_enough', 'There isn’t enough in this wallet for it.');
  }
}
/** Before somebody is asked to sign: whether the wallet that the app gave them has this much left, whatever part of the app promised the rest of it. */
export async function leftFor(app: App, { userId, wallet }: { userId: string | null; wallet: Address }, units: bigint): Promise<void> {
  if (app.promises === null || userId === null) return;
  if ((await app.promises.free({ userId, wallet })) < units) throw new TooLittle();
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
  work: (tx: Db, enough: (units: bigint) => Promise<void>) => Promise<T>,
): Promise<T> {
  seenNow(app);
  const { has, block } = await app.network.purse(wallet).catch(() => {
    throw unseen();
  });
  const once = () =>
    transact(app.sql, async (tx) => {
      await oneAtATime(tx, `wallet:${wallet}`);
      return work(tx, async (units) => {
        if (units > 0n && has - (await heldBy(tx, wallet, { before: seenNow(app).time, after: block })) < units) throw new TooLittle();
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
