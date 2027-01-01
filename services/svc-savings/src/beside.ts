import { setTimeout as pause } from 'node:timers/promises';
import { hexOf, Refusal } from '@intafaced/feature-kit';
import { toAmount, toSeconds, toUnits } from '@intafaced/money-contract';
import type { FromSavings } from '@intafaced/savings-contract';
import type { Hex } from 'viem';
import type { App } from './app.js';
import { onePersonAtATime, transact, type Db, type PersonRow } from './db.js';
import { unseen } from './fills.js';
import { canBring, canLeave, isSame, mayCome, openMoves, pictureOf } from './holding.js';
import { landedAfter } from './moves.js';
import type { Who } from './people.js';

/**
 * A PAYMENT THAT TAKES ITS PART OUT OF SAVINGS ITSELF, in the same transaction that pays (`PayTogether.sol`). Nothing is moved here: this says where that
 * part lies and what it may cost at most, and once the person has said yes it keeps it for that payment, so that no other move of ours takes it first.
 */
const busy = () => new Refusal('savings.busy', 'Your savings are just moving for something else. Nothing was paid. Try again in a moment.');
const LONGEST_S = 3_600n;
const PATIENCE_MS = 4_000,
  LOOK_AGAIN_MS = 150;

interface Asked {
  readonly units: bigint;
  /** They have said yes to the payment with this number, and the dollars take it until `diesAt`. Null: they only want to know. */
  readonly keep: { readonly pays: Hex; readonly diesAt: bigint } | null;
}
export async function beside(
  app: App,
  who: Who,
  input: {
    readonly amount: string;
    readonly keep?: { readonly pays: string; readonly diesAt: string } | undefined;
    readonly over?: string | undefined;
  },
): Promise<FromSavings> {
  const asked: Asked = {
    units: toUnits(input.amount),
    keep: input.keep === undefined ? null : { pays: hexOf(input.keep.pays), diesAt: toSeconds(input.keep.diesAt) },
  };
  if (asked.units === 0n) throw new Refusal('savings.amount_zero', 'Say how much you need.');
  const person = await app.people.me(who);
  if (input.over !== undefined) await app.sql`DELETE FROM beside WHERE user_id = ${person.user_id} AND pays = ${input.over}`;
  for (const until = Date.now() + PATIENCE_MS; ; await pause(LOOK_AGAIN_MS)) {
    const said = await look(app, person, asked);
    if (said !== 'again') return said;
    if (Date.now() >= until) throw busy();
  }
}

async function look(app: App, person: PersonRow, { units, keep }: Asked): Promise<FromSavings | 'again'> {
  const picture = await pictureOf(app, person);
  if (picture === null) throw unseen();
  // What is on its way, or can still come, counts on what lies there now.
  if (picture.going.length > 0 || mayCome(picture).length > 0) return 'again';
  const { head, position, plan } = picture;
  const isItself = keep !== null && picture.beside?.pays === keep.pays;
  if (picture.beside !== null && !isItself) throw busy();
  const can = canLeave(app, picture, []) + (picture.beside?.units ?? 0n);
  if (position.worth < units) throw new Refusal('savings.not_enough', 'You don’t have enough for this, savings included.');
  if (!canBring(app, picture) || plan?.off_at != null)
    throw new Refusal('savings.must_sign', 'Your savings aren’t on, so nothing can be paid out of them.');
  if (can < units)
    throw new Refusal(
      'savings.pool_short',
      `Only $${toAmount(can)} of your savings can come out right now, because the rest is lent out. Nothing was moved.`,
    );
  const said: FromSavings = {
    pool: picture.person.pool,
    ...app.network.poolIs,
    mostShares: (await app.network.costs(person.pool, units, head.newest)).toString(),
  };
  if (keep === null) return said;
  if (keep.diesAt <= head.newest.time || keep.diesAt > head.newest.time + LONGEST_S)
    throw new Refusal('savings.input_invalid', 'It is kept only for a payment that can go now, and for an hour at most.');
  return transact(app.sql, async (tx) => {
    await onePersonAtATime(tx, person.user_id);
    // Something began, landed or was switched off since we looked.
    const [off] = await tx`SELECT 1 FROM plans WHERE user_id = ${person.user_id} AND off_at IS NOT NULL AND id = ${plan?.id ?? null}`;
    if (off !== undefined || !isSame(picture, await openMoves(tx, person.user_id)) || (await landedAfter(tx, person, picture)))
      return 'again';
    await write(tx, person.user_id, { units, ...keep });
    return said;
  });
}
const write = (tx: Db, userId: string, { pays, units, diesAt }: { pays: Hex; units: bigint; diesAt: bigint }) => tx`
  INSERT INTO beside (user_id, pays, units, dies_at) VALUES (${userId}, ${pays}, ${units.toString()}, ${diesAt})
  ON CONFLICT (user_id) DO UPDATE SET pays = excluded.pays, units = excluded.units, dies_at = excluded.dies_at, at = now()`;
