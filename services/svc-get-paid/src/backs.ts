import { Refusal } from '@intafaced/feature-kit';
import type { Back, Signed, ToSign } from '@intafaced/get-paid-contract';
import type { App } from './app.js';
import { fitting } from './buys.js';
import type { Db } from './db.js';
import { hashOf, nonceOf, ownId } from './ids.js';
import { sumOf, toAmount } from './money.js';
import { DAY } from './months.js';
import { madeBefore, notFound, positive } from './offers.js';
import { walletOf, type Who } from './people.js';
import { leftFor, oneAtATime, seenNow, withMoney } from './purse.js';
import { cameUnits, isGone, isIn, termsOf, type PaymentRow } from './rows.js';
import { backOf } from './views.js';

const over = (why: string) => new Refusal('get_paid.over', why);

async function mine(db: Db, who: Who, id: string): Promise<{ back: PaymentRow; pay: PaymentRow }> {
  const [back] = await db<PaymentRow[]>`SELECT * FROM payments WHERE given::text = ${id} AND owner = ${who.id} AND kind = 'back'`;
  const [pay] = back?.back_of ? await db<PaymentRow[]>`SELECT * FROM payments WHERE id = ${back.back_of}` : [];
  if (!back || !pay) throw notFound();
  return { back, pay };
}

/** What can still go back. Whatever is signed counts until it is certain that it never goes. */
async function leftOf(db: Db, pay: PaymentRow, except?: string): Promise<bigint> {
  const backs = await db<PaymentRow[]>`SELECT * FROM payments WHERE back_of = ${pay.id} AND kind = 'back'`;
  const counts = backs.filter((b) => b.id !== except && !isGone(b) && (b.signature !== null || b.seen !== null));
  return cameUnits(pay) - sumOf(counts.map((b) => BigInt(b.units)));
}
const more = (left: bigint) =>
  new Refusal(
    'get_paid.more_than_came',
    left > 0n ? `Only $${toAmount(left)} of this can still go back.` : 'All of this has gone back already.',
  );

/** To the wallet that paid, and never more than came from it. */
export async function createBack(
  app: App,
  who: Who,
  asked: { payment: string; id: string; amount: string },
): Promise<{ back: Back; toSign: ToSign[] }> {
  const me = await walletOf(app, who);
  const units = positive(asked.amount);
  const hash = hashOf(['back', asked.payment, units.toString()]);
  const known = async (db: Db) => {
    const [row] = await db<PaymentRow[]>`SELECT * FROM payments WHERE given = ${asked.id} AND owner = ${who.id}`;
    return madeBefore(row, hash);
  };
  if (!(await known(app.sql))) {
    await leftFor(app, { userId: who.id, wallet: me.wallet }, units);
    await withMoney(app, me.wallet, async (tx, enough) => {
      const [pay] = await tx<PaymentRow[]>`SELECT * FROM payments WHERE id::text = ${asked.payment} AND owner = ${who.id} AND kind = 'pay'`;
      if (!pay) throw notFound();
      await oneAtATime(tx, `backs:${pay.member_id}`);
      if (await known(tx)) return;
      if (!isIn(pay)) throw over('This hasn’t arrived, so there is nothing to give back.');
      if (pay.from_wallet === me.wallet) throw over('This came from your own wallet.');
      const left = await leftOf(tx, pay);
      if (units > left) throw more(left);
      await enough(units);
      const id = ownId(who.id, asked.id);
      const [last] = await tx<{ n: number }[]>`
        SELECT coalesce(max(n), 0)::int AS n FROM payments WHERE member_id = ${pay.member_id} AND kind = 'back'`;
      await tx`
        INSERT INTO payments (id, given, kind, member_id, offer_id, owner, back_of, n, from_wallet, to_wallet, units, valid_after, valid_before, nonce, request_hash)
        VALUES (${id}, ${asked.id}, 'back', ${pay.member_id}, ${pay.offer_id}, ${who.id}, ${pay.id}, ${(last?.n ?? 0) + 1}, ${me.wallet},
          ${pay.from_wallet}, ${units.toString()}, 0, ${seenNow(app).time + DAY}, ${nonceOf(id)}, ${hash})`;
    });
  }
  const { back, pay } = await mine(app.sql, who, asked.id);
  const open = back.signature === null && back.outcome === null && back.seen === null;
  return { back: await backOf(app, back, pay), toSign: open ? [{ id: back.id, typedData: app.network.payData(termsOf(back)) }] : [] };
}

/** Nobody signed it and it can't be done any more. Gone from here first, so that nobody can sign it, and then nothing is promised for it either. */
async function drop({ sql, promises }: App, id: string): Promise<void> {
  if (promises === null) return;
  const gone = await sql`DELETE FROM payments WHERE id = ${id} AND signature IS NULL AND seen IS NULL AND outcome IS NULL RETURNING id`;
  if (gone.length > 0) await promises.letGo(id).catch(() => undefined);
}

export async function signBack(app: App, who: Who, { id, signatures }: { id: string; signatures: readonly Signed[] }): Promise<Back> {
  const { back } = await mine(app.sql, who, id);
  if (back.signature === null) {
    if (back.outcome !== null || back.valid_before <= seenNow(app).time) throw over('This took too long. Start again.');
    const good = await fitting([back], signatures, (p) => app.network.payData(termsOf(p)));
    await app.promises?.take({ userId: who.id, wallet: back.from_wallet }, [back]);
    const signed = withMoney(app, back.from_wallet, async (tx, enough) => {
      await oneAtATime(tx, `backs:${back.member_id}`);
      const now = await mine(tx, who, id);
      if (now.back.signature !== null) return;
      if (!isIn(now.pay)) throw over('This payment isn’t there any more, so there is nothing to give back.');
      // Two of them can be open side by side. Only as much as came is ever signed.
      const left = await leftOf(tx, now.pay, back.id);
      if (BigInt(back.units) > left) throw more(left);
      await enough(BigInt(back.units));
      const done = await tx`
        UPDATE payments SET signature = ${good.get(back.id) ?? null}, signed_at = now()
        WHERE id = ${back.id} AND outcome IS NULL AND seen IS NULL RETURNING id`;
      if (done.length === 0) throw over('It changed at this very moment. Look at it again.');
    });
    await signed.catch(async (err: unknown) => {
      if (err instanceof Refusal && ['get_paid.more_than_came', 'get_paid.not_enough'].includes(err.code)) await drop(app, back.id);
      throw err;
    });
  }
  const { back: now, pay } = await mine(app.sql, who, id);
  return backOf(app, now, pay);
}
