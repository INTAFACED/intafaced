import { setTimeout as sleep } from 'node:timers/promises';
import { fieldOf, Refusal } from '@intafaced/feature-kit';
import type { Address } from 'viem';
import type { App } from './app.js';
import { sees } from './app.js';
import { transact, type Db } from './db.js';
import type { Head } from './network.js';
import { unseen } from './promises.js';
import { heldBy } from './views.js';

const LONGEST_MS = 8_000;

export function seenNow(app: App): Head {
  if (!sees(app) || app.head === null) throw unseen();
  return app.head;
}
/** One thing at a time for one person, so that two calls at once can't both pass a limit. */
export const onePersonAtATime = (tx: Db, id: string) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${`personal-pay:${id}`}, 0))`;

class TooLittle extends Refusal {
  constructor() {
    super('personal_pay.not_enough', 'There isn’t enough in your wallet for this.');
  }
}
/**
 * One person's payments, one at a time, each against what is really left. What the wallet has is asked of the network before the lock, at a block that is
 * written down with it, because the network can be slow. What is signed away is counted inside the lock, so the next one counts this one. The token itself
 * has the last word. Where other parts of the app pay from this wallet too, svc-money says what is free, and later it is asked for its yes. `kept`: so much
 * of it svc-money keeps free for this very payment already.
 */
export async function withMoney<T>(
  app: App,
  { id, wallet }: { id: string; wallet: Address },
  work: (tx: Db, enough: (units: bigint, kept?: bigint) => Promise<void>) => Promise<T>,
): Promise<T> {
  seenNow(app);
  const { has, block } = await app.network.purse(wallet).catch(() => {
    throw unseen();
  });
  const once = async () => {
    const free = app.promises === null ? has : await app.promises.free({ id, wallet });
    return transact(app.sql, async (tx) => {
      await onePersonAtATime(tx, id);
      return work(tx, async (units, kept = 0n) => {
        const held = await heldBy(tx, id, { before: seenNow(app).time, wallet, after: block });
        if (has - held < units || free + kept < units) throw new TooLittle();
      });
    });
  };
  try {
    return await once();
  } catch (err) {
    // Another copy of this service asks svc-money about every signature by now, and this one can't. So it writes none down.
    if (fieldOf(err, 'code') === 'PP001') throw unseen();
    if (!(err instanceof TooLittle)) throw err;
    // Something that was in that block already and that our rounds hadn't seen has counted twice. So a no is only said once they have seen it.
    for (const end = Date.now() + LONGEST_MS; (app.head?.block ?? 0n) < block;) {
      if (Date.now() > end) throw unseen();
      await sleep(Math.min(app.settings.PERSONAL_PAY_POLL_MS, 250));
    }
    return once();
  }
}
