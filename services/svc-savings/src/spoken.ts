import { toAmount } from '@intafaced/money-contract';
import type { App } from './app.js';
import type { Db, MoveRow } from './db.js';
import type { Picture, Purse } from './holding.js';

/** One question for money to pay with. */
export interface FillRow {
  readonly id: string;
  readonly given: string;
  readonly need: string;
  readonly move_id: string | null;
  /** What of its need comes out of savings. */
  readonly share: string;
  /** How much of the move has to arrive, so that this one and those that asked before it have theirs. */
  readonly least: string;
  /** The block that it was decided by, and what others had been promised out of the wallet then. Null: from before that was written down. */
  readonly block: bigint | null;
  readonly laid: string | null;
}

/** Those that asked before, and whose money is still coming out. */
export const waiting = (db: Db, outs: readonly MoveRow[]): Promise<readonly FillRow[]> =>
  outs.length === 0
    ? Promise.resolve([])
    : db<FillRow[]>`SELECT * FROM fills WHERE move_id IN ${db(outs.map((move) => move.id))} ORDER BY created_at, id`;
export const sharesOf = (fills: readonly FillRow[]): bigint => fills.reduce((all, one) => all + BigInt(one.share), 0n);

/**
 * Those that were told a moment ago that their money is there, and not that it won't come, even if it came after all. Whether they have paid with it since,
 * only the wallet says.
 */
export const told = (app: App, db: Db, userId: string): Promise<readonly FillRow[]> =>
  db<FillRow[]>`
    SELECT f.* FROM fills f LEFT JOIN moves m ON m.id = f.move_id LEFT JOIN runs r ON r.run = m.run AND r.wallet = m.wallet AND r.way = m.way
    WHERE f.user_id = ${userId} AND f.block IS NOT NULL AND (f.move_id IS NULL OR (r.units >= f.least AND m.gave_up IS NULL))
      AND f.created_at > now() - make_interval(secs => ${app.settings.env.SAVINGS_PAYING_SECONDS}) ORDER BY f.created_at, f.id`;
/** What was promised to others out of the wallet, without what goes into savings. */
export const laidOf = ({ going, left }: Picture, { has, free }: Purse): bigint =>
  has - free - [...going, ...left].reduce((all, one) => all + (one.promised_at === null || one.way === 'out' ? 0n : BigInt(one.units)), 0n);
/**
 * What those have not paid yet of what they were told is there. From one to the next, what has left the wallet or been promised since pays for those before,
 * and nothing is kept of it when it was more: somebody who was told later hasn't paid by it. First for all of them, then without the one that was told first,
 * and so on until nobody is left.
 */
export async function unpaid(
  app: App,
  picture: Picture,
  { purse, all }: { purse: Purse; all: readonly FillRow[] },
): Promise<readonly bigint[]> {
  const now = { block: picture.head.newest.number, laid: laidOf(picture, purse) };
  const told = all.map((one) => ({ need: BigInt(one.need), block: one.block ?? now.block, laid: BigInt(one.laid ?? now.laid) }));
  const [first] = told;
  if (first === undefined) return [0n];
  const range = { fromBlock: first.block + 1n, toBlock: now.block };
  const paid = now.block > first.block ? await app.network.payments(picture.person.wallet, range).catch(() => null) : [];
  const ofThose = (some: typeof told): bigint =>
    some.reduce((before, one, i) => {
      const next = some[i + 1] ?? now;
      // Nobody can say it, so none of them has.
      const spent = (paid ?? []).reduce((sum, { units, block }) => (block > one.block && block <= next.block ? sum + units : sum), 0n);
      const gone = paid === null ? 0n : spent + next.laid - one.laid;
      const rest = before + one.need - (gone > 0n ? gone : 0n);
      return rest > 0n ? rest : 0n;
    }, 0n);
  return [...told.map((_, i) => ofThose(told.slice(i))), 0n];
}

/**
 * What other payments still need, of what lies in the wallet and of what is coming out of savings together: those that wait for it, and those that were
 * told that it is there and haven't paid yet. It can be more than lies in the wallet now.
 */
export async function spokenFor(app: App, picture: Picture, purse: Purse): Promise<string> {
  const outs = picture.going.filter((move) => move.way === 'out');
  const [before, had] = await Promise.all([waiting(app.sql, outs), told(app, app.sql, picture.person.user_id)]);
  const [kept = 0n] = await unpaid(app, picture, { purse, all: had });
  return toAmount(before.reduce((all, one) => all + BigInt(one.need), kept));
}
