/**
 * Somebody pays from an exchange. It can't sign, it can only send, and nobody says which purchase a transfer is for. So their page makes a wallet for this
 * one purchase and signs with it before any money is in it. That signature takes the price to this seller and nothing else, so we can hold it without
 * holding anything: once the money is there it goes like any other payment, and whatever is left there only that page can send on.
 */
import { lowerHex, Refusal } from '@intafaced/feature-kit';
import type { Purchase, Signed, ToSign } from '@intafaced/get-paid-contract';
import { isNobodys } from '@intafaced/personal-pay-vault/nobodys';
import type { Address } from 'viem';
import type { App } from './app.js';
import { fitting, whole } from './buys.js';
import { transact, type Db } from './db.js';
import { nonceOf, ownId } from './ids.js';
import { judge } from './judge.js';
import { toAmount } from './money.js';
import { DAY, LASTS } from './months.js';
import { positive } from './offers.js';
import type { Buyer } from './people.js';
import { unseen } from './promises.js';
import { freeAt, heldBy, liesNow, oneAtATime, seenNow, type At } from './purse.js';
import { paysOf } from './real-money.js';
import { caseOf, isProven, isUnfunded, termsOf, wholes, type PaymentRow } from './rows.js';
import { settle } from './settle.js';
import { purchaseOf } from './views.js';
import { takenBy } from './taken.js';

const notFound = () => new Refusal('get_paid.not_found', 'There is nothing here.');
const over = (why: string) => new Refusal('get_paid.over', why);
/** So often what is left can go on, for one purchase. Each time costs us a fee. */
const MOST_RESTS = 20;

/**
 * The money is there, or was taken by the very payment that waited for it: from now on this is a purchase like any other. Whoever pays from an exchange
 * waits hours sometimes, so the time they pay for begins only now, and every later month with it. What is signed for those lasts so much longer from the
 * start (`months`), and what isn't signed yet gets the new days. It never ends sooner than the words they were shown before: whoever signed those can
 * still send them, so until then nobody says that it is over for good.
 */
export async function fund(app: App, id: string, { at, came }: { at: At; came: boolean }): Promise<void> {
  const [before] = await wholes(app.sql, app.sql`m.id = ${id}`, 1);
  const wallet = before?.member.wallet;
  if (!before || !wallet) return;
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `wallet:${wallet}`);
    await oneAtATime(tx, `offer:${before.offer.id}`);
    await tx`SELECT 1 FROM members WHERE id = ${id} FOR UPDATE`;
    const [now] = await wholes(tx, tx`m.id = ${id}`, 1);
    const [first] = now?.payments ?? [];
    if (!now || !first || !isUnfunded(now)) return;
    if (!came) {
      if (judge(caseOf(now, at.time)).state !== 'to_fund') return;
      const taken = await takenBy(tx, now.offer);
      // Somebody else was faster. What was sent stays theirs, and this never takes it.
      if (taken === 'paid') await noMore(tx, id);
      if (taken !== null) return;
      if (at.has - (await heldBy(tx, wallet, at)) < BigInt(first.units)) return;
    }
    const late = first.covers_from === null || first.covers_from > at.time ? 0n : at.time - first.covers_from;
    await tx`UPDATE members SET funded_at = now() WHERE id = ${id}`;
    const { grace } = LASTS[now.offer.every ?? 'month'];
    await tx`
      UPDATE payments SET waits = false, covers_from = covers_from + ${late}, covers_until = covers_until + ${late},
        valid_after = CASE WHEN signature IS NULL AND n > 1 THEN covers_from + ${late} - 1 ELSE valid_after END,
        valid_before = CASE WHEN signature IS NULL AND n > 1 THEN greatest(valid_before, covers_from + ${late} + ${grace}) ELSE valid_before END
      WHERE member_id = ${id} AND kind = 'pay'`;
  });
}
/**
 * Its time is over, or its offer has ended, or somebody else has paid what is paid only once: then it never takes anything any more, and whoever still
 * has the address open is told before they send.
 */
export async function letGo(app: App, id: string): Promise<void> {
  const [now] = await wholes(app.sql, app.sql`m.id = ${id}`, 1);
  if (!now || !isUnfunded(now)) return;
  const { state } = await settle(app, now);
  if (state === 'to_fund' && (await takenBy(app.sql, now.offer)) === 'paid') await noMore(app.sql, id);
}
const noMore = (db: Db, id: string) =>
  db`UPDATE payments SET dead_at = now() WHERE member_id = ${id} AND kind = 'pay' AND waits AND outcome IS NULL AND seen IS NULL AND dead_at IS NULL`;
async function goes(db: Db, { wallet, units }: { wallet: Address; units: bigint }, at: At): Promise<void> {
  const free = await freeAt(db, wallet, at);
  if (units > free)
    throw new Refusal(
      'get_paid.not_enough',
      free > 0n ? `Only $${toAmount(free)} of it can go right now.` : 'Nothing of it can go right now.',
    );
}
/** Says what to sign, so that what is left goes to another address. The same call again says the same. */
export async function createRest(
  app: App,
  buyer: Buyer,
  asked: { purchase: string; id: string; to: string; amount: string },
): Promise<{ toSign: ToSign[] }> {
  const w = await whole(app, buyer, asked.purchase);
  const { wallet, by_address: byAddress, id: member } = w.member;
  if (!byAddress || wallet === null || !isProven(w)) throw notFound();
  const to = lowerHex(asked.to);
  const units = positive(asked.amount);
  if (to === wallet || isNobodys(to, { token: app.network.at.token }))
    throw new Refusal('get_paid.address_wrong', 'Nobody would get it there. Look at the address again.');
  const id = ownId(buyer.of, asked.id);
  const { time } = seenNow(app);
  const at = await liesNow(app, wallet);
  if (at === null) throw unseen();
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `wallet:${wallet}`);
    const mine = await tx<PaymentRow[]>`SELECT * FROM payments WHERE member_id = ${member} AND kind = 'rest'`;
    const known = mine.find((p) => p.id === id);
    if (known) {
      if (known.to_wallet !== to || BigInt(known.units) !== units)
        throw new Refusal('get_paid.id_used', 'This id stands for something else already.');
      return;
    }
    if (mine.length >= MOST_RESTS)
      throw new Refusal('get_paid.too_many', 'You have done this very often here. Ask us for help with the rest.');
    await goes(tx, { wallet, units }, at);
    await tx`
      INSERT INTO payments (id, kind, member_id, offer_id, owner, n, from_wallet, to_wallet, units, valid_after, valid_before, nonce, request_hash)
      VALUES (${id}, 'rest', ${member}, ${w.offer.id}, ${w.offer.owner}, ${mine.length + 1}, ${wallet}, ${to}, ${units.toString()}, 0, ${time + DAY}, ${nonceOf(id)}, '')`;
  });
  const [rest] = await app.sql<PaymentRow[]>`SELECT * FROM payments WHERE id = ${id}`;
  if (!rest) throw new Error('a transfer that was made is gone');
  const open = rest.signature === null && rest.outcome === null;
  if (open) await app.gate.take(paysOf(rest));
  return {
    toSign: open ? [{ id, typedData: app.network.payData(termsOf(rest)) }] : [],
  };
}
export async function signRest(
  app: App,
  buyer: Buyer,
  { id, signatures }: { id: string; signatures: readonly Signed[] },
): Promise<Purchase> {
  const w = await whole(app, buyer, id);
  const { wallet } = w.member;
  const rows = w.rests.filter((p) => p.signature === null && signatures.some((s) => s.id === p.id));
  if (wallet === null || (rows.length === 0 && !w.rests.some((p) => signatures.some((s) => s.id === p.id)))) throw notFound();
  if (rows.some((p) => p.outcome !== null || p.valid_before <= seenNow(app).time)) throw over('This took too long. Start again.');
  for (const p of rows) await app.gate.take(paysOf(p));
  const good = await fitting(rows, signatures, (p) => app.network.payData(termsOf(p)));
  if (rows.length > 0) {
    const at = await liesNow(app, wallet);
    if (at === null) throw unseen();
    await transact(app.sql, async (tx) => {
      await oneAtATime(tx, `wallet:${wallet}`);
      for (const p of rows) {
        const [now] = await tx<PaymentRow[]>`SELECT * FROM payments WHERE id = ${p.id}`;
        if (!now || now.signature !== null) continue;
        await goes(tx, { wallet, units: BigInt(p.units) }, at);
        await tx`UPDATE payments SET signature = ${good.get(p.id) ?? null}, signed_at = now() WHERE id = ${p.id} AND outcome IS NULL AND seen IS NULL`;
      }
    });
  }
  return purchaseOf(app, await whole(app, buyer, id));
}
