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
  readonly created_at: Date;
}

/** Those that asked before, and whose money is still coming out. */
export const waiting = (db: Db, outs: readonly MoveRow[]): Promise<readonly FillRow[]> =>
  outs.length === 0
    ? Promise.resolve([])
    : db<FillRow[]>`SELECT * FROM fills WHERE move_id IN ${db(outs.map((move) => move.id))} ORDER BY created_at, id`;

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
/** What each of those who asked still has to pay, `coming` and `told` in their order. */
export interface Unpaid {
  readonly coming: readonly bigint[];
  readonly told: readonly bigint[];
}
/**
 * What of it has not been paid yet, of those that wait for their money and of those that were told it is there. From one to the next, what has left the
 * wallet or been promised since pays for those before, and nothing is kept of it when it was more: somebody who asked later hasn't paid by it. Who waits can
 * have paid as well: the money was there, and the network took back the block that it came in. So a payment is that of whoever needed exactly as much. When
 * nobody did, it is that of whoever was told first, and never of somebody who waits.
 */
export async function unpaid(
  app: App,
  picture: Picture,
  { purse, coming, told }: { purse: Purse; coming: readonly FillRow[]; told: readonly FillRow[] },
): Promise<Unpaid> {
  const now = { block: picture.head.newest.number, laid: laidOf(picture, purse) };
  const asked = (one: FillRow) => ({
    at: one.created_at,
    rest: BigInt(one.need),
    block: one.block ?? now.block,
    laid: BigInt(one.laid ?? now.laid),
  });
  const [those, before] = [told.map(asked), coming.map(asked)];
  const inTime = [...those, ...before].sort((a, b) => a.at.getTime() - b.at.getTime());
  const fromBlock = inTime.reduce((least, one) => (one.block < least ? one.block : least), now.block) + 1n;
  // Nobody can say it, so none of them has.
  const paid =
    fromBlock > now.block ? [] : await app.network.payments(picture.person.wallet, { fromBlock, toBlock: now.block }).catch(() => null);
  for (const [i, one] of inTime.entries()) {
    if (paid === null) break;
    const next = inTime[i + 1] ?? now;
    const spent = paid.filter(({ block }) => block > one.block && block <= next.block).map(({ units }) => units);
    const laid = next.laid - one.laid;
    const gone = spent.reduce((sum, units) => sum + units, laid);
    const until = new Set(inTime.slice(0, i + 1));
    const [toldBy, comingBy] = [those.filter((other) => until.has(other)), before.filter((other) => until.has(other))];
    const exact = (units: bigint) => [...toldBy, ...comingBy].find(({ rest }) => rest === units);
    // What was laid aside before and has left the wallet now is one payment, and not two.
    for (const units of exact(gone) || laid < 0n ? [gone] : [...spent, laid]) {
      const its = exact(units);
      payOff(its ? [its] : toldBy, units);
    }
  }
  const rests = (some: typeof those): readonly bigint[] => some.map(({ rest }) => rest);
  return { coming: rests(before), told: rests(those) };
}
function payOff(those: readonly { rest: bigint }[], units: bigint): void {
  let left = units;
  for (const one of those) {
    if (left <= 0n) return;
    const part = one.rest < left ? one.rest : left;
    one.rest -= part;
    left -= part;
  }
}
export const inAll = (some: readonly bigint[]): bigint => some.reduce((sum, one) => sum + one, 0n);

/**
 * What other payments still need, of what lies in the wallet and of what is coming out of savings together: those that wait for it, and those that were
 * told that it is there and haven't paid yet. It can be more than lies in the wallet now.
 */
export async function spokenFor(app: App, picture: Picture, purse: Purse): Promise<string> {
  const outs = picture.going.filter((move) => move.way === 'out');
  const [coming, had] = await Promise.all([waiting(app.sql, outs), told(app, app.sql, picture.person.user_id)]);
  const still = await unpaid(app, picture, { purse, coming, told: had });
  return toAmount(inAll([...still.coming, ...still.told]));
}
