import { readsAsOurs } from '@intafaced/contracts/our-names';
import { lowerHex, Refusal } from '@intafaced/feature-kit';
import type { CounterSale } from '@intafaced/get-paid-contract';
import type { Address } from 'viem';
import type { App } from './app.js';
import { transact, type Db } from './db.js';
import { hashOf, newCode, ownId } from './ids.js';
import { sumOf, toAmount } from './money.js';
import { madeBefore, notFound, positive, SALE_LASTS_MS } from './offers.js';
import { isPaidNow, isStillPaid, paidIntoOf } from './paid-into.js';
import { oneAtATime } from './purse.js';
import { cameUnits, isGone, isIn, isSold, wholes, type OfferRow, type Whole, notOnlyOpened } from './rows.js';
import { takenBy, takenNow } from './taken.js';
import { iso } from './views.js';

/**
 * Sales of a shop whose cashiers, drawer and days `svc-bank` keeps. A cashier isn't the seller, so nobody is signed in here who could be asked: `svc-bank`
 * says whose till it is, and the money goes to the wallet that is that person's at this moment. Who sold it stays there. What became of it is ours to say.
 */
interface Asked {
  readonly owner: string;
  readonly id: string;
}
const A_LOT = 5_000;

const elsewhere = () => new Refusal('get_paid.no_wallet', 'The seller has to open Take a payment once with the wallet they have now.');
/** The wallet they are paid into now. One they had before is never paid into. */
async function walletOfSeller(app: App, owner: string): Promise<Address> {
  const { wallet } = await paidIntoOf(app, owner);
  if (wallet === null || !(await isPaidNow(app, owner, lowerHex(wallet)))) throw elsewhere();
  return lowerHex(wallet);
}

export async function sell(
  app: App,
  { owner, id, ...asked }: Asked & { readonly title: string; readonly amount: string; readonly shop: string },
): Promise<CounterSale> {
  const units = positive(asked.amount);
  const hash = hashOf(['counter', units.toString(), asked.title]);
  const known = async (db: Db) =>
    madeBefore((await db<OfferRow[]>`SELECT * FROM offers WHERE given = ${id} AND owner = ${owner}`)[0], hash);
  if (!(await known(app.sql))) {
    // Whoever pays reads this name.
    if (readsAsOurs(asked.shop)) throw new Refusal('get_paid.name_ours', 'The shop needs its own name. This one reads as ours.');
    const wallet = await walletOfSeller(app, owner);
    await transact(app.sql, async (tx) => {
      await oneAtATime(tx, `leader:${owner}`);
      if (await known(tx)) return;
      if (!(await isStillPaid(tx, owner, wallet))) throw elsewhere();
      await tx`
        INSERT INTO offers (id, given, owner, code, kind, title, units, to_wallet, due_at, shop, request_hash)
        VALUES (${ownId(owner, id)}, ${id}, ${owner}, ${newCode()}, 'sale', ${asked.title}, ${units.toString()}, ${wallet},
          ${new Date(Date.now() + SALE_LASTS_MS)}, ${asked.shop}, ${hash})`;
    });
  }
  return one(app, { owner, id });
}

/** Calls it off. Whoever is paying at this moment was first, and then it says so instead. */
export async function end(app: App, { owner, id }: Asked): Promise<CounterSale> {
  const offer = ownId(owner, id);
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `offer:${offer}`);
    const [now] = await tx<OfferRow[]>`SELECT * FROM offers WHERE id = ${offer} AND kind = 'sale'`;
    if (!now) throw notFound();
    const taken = await takenBy(tx, now);
    if (taken === null || taken === 'declined') await tx`UPDATE offers SET state = 'ended' WHERE id = ${offer}`;
  });
  return one(app, { owner, id });
}

async function one(app: App, { owner, id }: Asked): Promise<CounterSale> {
  const [sale] = (await read(app, { owner, ids: [id] })).sales;
  if (!sale) throw notFound();
  return sale;
}
interface Which {
  readonly owner: string;
  readonly ids: readonly string[];
  readonly backSince?: string | undefined;
}
/** How each of them stands. One that isn't this seller's isn't in the answer. */
export async function read(app: App, { owner, ids, backSince }: Which): Promise<{ sales: CounterSale[] }> {
  const since = backSince === undefined ? null : Math.floor(Date.parse(backSince) / 1000);
  const offers = await app.sql<OfferRow[]>`
    SELECT * FROM offers o WHERE owner = ${owner} AND kind = 'sale' AND (id = ANY(${ids.map((id) => ownId(owner, id))}::uuid[])
      OR (${since}::bigint IS NOT NULL AND EXISTS (
        SELECT 1 FROM payments b WHERE b.offer_id = o.id AND b.kind = 'back'
          AND (b.seen_at >= ${since} OR (b.outcome IS NULL AND (b.signature IS NOT NULL OR b.how = 'card'))))))
    ORDER BY created_at DESC LIMIT ${A_LOT}`;
  if (offers.length === 0) return { sales: [] };
  const all = await wholes(app.sql, app.sql`m.offer_id IN ${app.sql(offers.map((o) => o.id))} AND ${notOnlyOpened(app.sql)}`, A_LOT);
  const sales = await Promise.all(offers.map(async (offer) => standing(offer, all, await takenNow(app.sql, offer))));
  return { sales };
}
function standing(offer: OfferRow, all: readonly Whole[], { taken, refusedUntil }: Awaited<ReturnType<typeof takenNow>>): CounterSale {
  const mine = all.filter((w) => w.offer.id === offer.id);
  // What came without anybody's yes paid for nothing, and is the seller's to give back.
  const pay = mine.flatMap((w) => w.payments).find(isSold);
  const backs = mine.flatMap((w) => w.backs).filter((b) => b.back_of === pay?.id);
  const isOver = offer.state === 'ended' || (offer.due_at ?? offer.created_at).getTime() <= Date.now();
  const state = pay
    ? pay.outcome === 'paid'
      ? 'paid'
      : 'received'
    : taken === 'paid' || taken === 'busy'
      ? 'busy'
      : isOver
        ? 'over'
        : 'open';
  return {
    id: offer.given,
    code: offer.code,
    amount: toAmount(BigInt(offer.units)),
    state,
    refusedUntil: state !== 'open' || refusedUntil === null ? null : iso(refusedUntil),
    payment: pay?.id ?? null,
    how: pay?.how ?? null,
    at: pay?.seen_at == null ? null : iso(pay.seen_at),
    backs: backs
      .filter((b) => isIn(b) && b.seen_at !== null)
      .map((b) => ({ id: b.id, amount: toAmount(cameUnits(b)), at: iso(b.seen_at ?? 0n), final: b.outcome === 'paid' })),
    backOpen: toAmount(
      sumOf(backs.filter((b) => !isIn(b) && !isGone(b) && (b.signature !== null || b.how === 'card')).map((b) => BigInt(b.units))),
    ),
  };
}
