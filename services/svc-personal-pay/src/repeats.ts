import { Refusal } from '@intafaced/feature-kit';
import type { Every, Repeat, Signed, ToSign } from '@intafaced/personal-pay-contract';
import type { App } from './app.js';
import { transact, type Db } from './db.js';
import { awake, FROZEN, pausedNow } from './freeze.js';
import { hashOf, idFrom, ownId } from './ids.js';
import { addPayment, fitting, lookedAt, madeBefore, positive, room, stoppable, stopWords, takeSignatures, takeStops } from './payments.js';
import { payee, walletOf, type Who } from './people.js';
import { onePersonAtATime, seenNow, withMoney } from './purse.js';
import { paymentsWhere, termsOf } from './rows.js';
import { repeatOf, type RepeatRow } from './views.js';

const DAY = 86_400n;
/** A payment that couldn't go out when its time began is tried for this long, and then missed. Nobody is surprised by last month's. */
const LONGEST_WAIT = 3n * DAY;

/** `count` times after `start`. A month keeps the day of the month, or takes the last day of a shorter one. */
export function after(start: bigint, every: Every, count: number): bigint {
  if (every !== 'month') return start + (every === 'day' ? DAY : 7n * DAY) * BigInt(count);
  const from = new Date(Number(start) * 1000);
  const last = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + count + 1, 0)).getUTCDate();
  const to = new Date(from);
  to.setUTCDate(1);
  to.setUTCMonth(from.getUTCMonth() + count);
  to.setUTCDate(Math.min(from.getUTCDate(), last));
  return BigInt(Math.floor(to.getTime() / 1000));
}

async function mineWith(app: App, who: Who, id: string) {
  const { sql } = app;
  const [repeat] = await sql<RepeatRow[]>`SELECT * FROM repeats WHERE given::text = ${id} AND owner = ${who.id}`;
  if (!repeat) throw new Refusal('personal_pay.not_found', 'There is nothing of yours here.');
  return { repeat, payments: await paymentsWhere(sql, sql`p.repeat_id = ${repeat.id}`) };
}
export async function readRepeat(app: App, who: Who, id: string): Promise<Repeat> {
  const [now, paused] = await Promise.all([mineWith(app, who, id), pausedNow(app, who.id)]);
  const frozen = paused === FROZEN;
  // One of them can have gone since it was read.
  const { repeat, payments } = frozen ? await mineWith(app, who, id) : now;
  return repeatOf(app, repeat, { rows: payments, frozen });
}

export async function createRepeat(
  app: App,
  who: Who,
  input: {
    id: string;
    to: string;
    amount: string;
    note: string;
    every: Every;
    times: number;
    sawChange?: string | undefined;
    savingsFirst?: boolean | undefined;
  },
): Promise<{ repeat: Repeat; paidTo: string; toSign: ToSign[] }> {
  const me = await walletOf(app, who);
  const [units, hash] = [positive(input.amount), hashOf(['repeat', input.to, input.amount, input.note, input.every, input.times])];
  const id = ownId(who.id, input.id);
  const known = async (db: Db) => {
    const [row] = await db<RepeatRow[]>`SELECT * FROM repeats WHERE given = ${input.id} AND owner = ${who.id}`;
    return madeBefore(row, hash);
  };
  if (!(await known(app.sql))) {
    const { time } = seenNow(app);
    await awake(app, who.id);
    const to = await payee(app, who, { typed: input.to, saw: input.sawChange });
    await withMoney(app, { id: who.id, wallet: me.wallet }, async (tx, enough) => {
      if (await known(tx)) return;
      await room(tx, who.id);
      if (!input.savingsFirst) await enough(units);
      await tx`INSERT INTO repeats (id, given, owner, every, times, request_hash) VALUES (${id}, ${input.id}, ${who.id}, ${input.every}, ${input.times}, ${hash})`;
      for (let n = 0; n < input.times; n++) {
        const [starts, ends] = [after(time, input.every, n), after(time, input.every, n + 1)];
        await addPayment(tx, {
          id: idFrom(id, n + 1),
          kind: 'repeat',
          creator: who.id,
          from: me,
          to,
          units,
          note: input.note,
          hash,
          // The token wants a time strictly after `validAfter`, so the first second counts.
          validAfter: starts - 1n,
          validBefore: ends < starts + LONGEST_WAIT ? ends : starts + LONGEST_WAIT,
          repeat: id,
          place: n + 1,
        });
      }
    });
  }
  const { repeat, payments } = await mineWith(app, who, input.id);
  const unsigned = payments.filter((p) => !p.is_signed && p.held_at === null && p.outcome === null);
  await lookedAt(app, unsigned, input.sawChange);
  const [first] = payments;
  if (!first) throw new Error('a repeat without payments');
  return {
    // Made and signed before: how it stands now, also in a freeze.
    repeat: payments.some((p) => p.is_signed) ? await readRepeat(app, who, input.id) : repeatOf(app, repeat, { rows: payments }),
    paidTo: first.to_wallet,
    toSign: unsigned.map((p) => ({ id: p.id, typedData: app.network.payData(termsOf(p)) })),
  };
}

export async function signRepeat(app: App, who: Who, { id, signatures }: { id: string; signatures: readonly Signed[] }): Promise<Repeat> {
  const { payments } = await mineWith(app, who, id);
  // One that a freeze kept back is paid by itself, with a new yes.
  await takeSignatures(app, who, { rows: payments.filter((p) => p.held_at === null), signatures });
  return readRepeat(app, who, id);
}
export async function repeatStopWords(app: App, who: Who, id: string): Promise<{ toSign: ToSign[] }> {
  return { toSign: stopWords(app, who, (await mineWith(app, who, id)).payments) };
}
/** Every payment that isn't final needs its signature, also one that is in a block already: the network could still take that block back. */
export async function stopRepeat(app: App, who: Who, { id, signatures }: { id: string; signatures: readonly Signed[] }): Promise<Repeat> {
  const { repeat, payments } = await mineWith(app, who, id);
  const rows = stoppable(payments);
  const good = await fitting(who, rows, { signatures, data: (p) => app.network.stopData(termsOf(p)) });
  await transact(app.sql, async (tx) => {
    await onePersonAtATime(tx, who.id);
    await tx`UPDATE repeats SET stop_asked_at = coalesce(stop_asked_at, now()) WHERE id = ${repeat.id}`;
    await takeStops(tx, rows, good);
  });
  return readRepeat(app, who, id);
}
