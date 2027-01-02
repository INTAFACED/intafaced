import { toAmount } from '@intafaced/money-contract';
import type { Overview } from '@intafaced/savings-contract';
import type { Hex } from 'viem';
import type { App } from './app.js';
import type { Db } from './db.js';

/** One question for money to pay with. */
export interface FillRow {
  readonly id: string;
  readonly given: string;
  readonly need: string;
  /** The number of the payment it is for. Null: they didn't say it, so nobody can see when it is paid. */
  readonly pays: Hex | null;
  readonly move_id: string | null;
  /** What of its need comes out of savings. */
  readonly share: string;
  /** How much of the move has to arrive, so that this one and those that asked before it have theirs. */
  readonly least: string;
  readonly created_at: Date;
  /** Since when its money has been there. */
  readonly came_at: Date | null;
}

/**
 * THE ONE PLACE THAT SAYS WHOSE MONEY IT IS that comes out of savings for a payment. It is that payment's from the question on: while it is on its way, and
 * for a while from the moment it is there. It ends sooner in one of two ways only: the payment itself is laid aside or gone, which `settled` says by its
 * number, or the move was given up. That is said for good. If it lands after all it belongs to no payment, and lies in the wallet like any other dollar.
 *
 * Asked again for the same payment, only the last question counts. If the wallet had enough by then, it is still kept until what the one before it takes out
 * has come: whoever asked first waits for that.
 */
export const kept = (app: App, db: Db, userId: string): Promise<readonly FillRow[]> =>
  db<FillRow[]>`
    SELECT f.* FROM fills f LEFT JOIN moves m ON m.id = f.move_id LEFT JOIN runs r ON r.run = m.run AND r.wallet = m.wallet AND r.way = m.way
    WHERE f.user_id = ${userId}
      AND NOT EXISTS (SELECT 1 FROM fills n WHERE n.user_id = f.user_id AND n.pays = f.pays AND (n.created_at, n.id) > (f.created_at, f.id))
      AND CASE WHEN f.move_id IS NULL THEN ${isFresh(app, db, db`f.created_at`)} OR EXISTS (
          SELECT 1 FROM fills o JOIN moves a ON a.id = o.move_id LEFT JOIN runs b ON b.run = a.run AND b.wallet = a.wallet AND b.way = a.way
          WHERE o.user_id = f.user_id AND o.pays = f.pays AND a.gave_up IS NULL AND a.over IS NULL
            AND (b.run IS NULL OR o.came_at IS NULL OR ${isFresh(app, db, db`o.came_at`)}))
        WHEN m.gave_up IS NOT NULL OR m.over IS NOT NULL THEN false
        WHEN r.run IS NULL THEN true
        ELSE r.units >= f.least AND (f.came_at IS NULL OR ${isFresh(app, db, db`f.came_at`)}) END
    ORDER BY f.created_at, f.id`;
const isFresh = (app: App, db: Db, at: ReturnType<Db>) =>
  db`${at} > now() - make_interval(secs => ${app.settings.env.SAVINGS_PAYING_SECONDS})`;

/** Which payments nothing has to be kept for any more, by their numbers. As of the same moment as what the wallet has free. */
export type Settled = ReadonlySet<string>;
/** What of it this payment still needs: all of it or nothing. Something else that was paid never pays for it, and never for a part of it. */
export const stillNeeds = ({ need, pays }: Pick<FillRow, 'need' | 'pays'>, settled: Settled): bigint =>
  pays !== null && settled.has(pays) ? 0n : BigInt(need);
export const inAll = (some: readonly bigint[]): bigint => some.reduce((sum, one) => sum + one, 0n);

/**
 * What other payments still need, of what lies in the wallet and of what is coming out of savings together: those that wait for it, and those that were
 * told that it is there and haven't paid yet. It can be more than lies in the wallet now. Each that said its number stands beside the sum as well.
 */
export async function spokenFor(app: App, userId: string, settled: Settled): Promise<Required<Pick<Overview, 'spokenFor' | 'spokenBy'>>> {
  const each = (await kept(app, app.sql, userId)).map((one) => ({ pays: one.pays, need: stillNeeds(one, settled) }));
  return {
    spokenFor: toAmount(inAll(each.map(({ need }) => need))),
    spokenBy: each.flatMap(({ pays, need }) => (pays === null || need === 0n ? [] : [{ pays, need: toAmount(need) }])),
  };
}
