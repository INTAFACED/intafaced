import { randomUUID } from 'node:crypto';
import { hexOf, Refusal } from '@intafaced/feature-kit';
import { offerData, type Group, type Member, type Offer, type Sale } from '@intafaced/get-paid-contract';
import type { App } from './app.js';
import { transact, type Db } from './db.js';
import { hashOf, idFrom, newCode, ownId } from './ids.js';
import { sumOf, toAmount, toUnits } from './money.js';
import { signedBy } from './network.js';
import { BY_HAND, looseFor } from './by-hand.js';
import { isStillPaid, paidWallet } from './paid-into.js';
import type { Who } from './people.js';
import { oneAtATime } from './purse.js';
import { isOnlyOnce, isUnsigned, unfunded, wholes, type GroupRow, type OfferRow, notOnlyOpened } from './rows.js';
import { takenNow } from './taken.js';
import { cameOf, cameTo, groupOf, memberOf, iso, offerViews, undoneOf } from './views.js';

const MOST_OFFERS = 200;
const MOST_GROUPS = 20;
/** TEST: so long a sale at a till can be paid, and so many can wait for it at once. */
export const SALE_LASTS_MS = 15 * 60_000;
const MOST_SALES = 100;
export const notFound = () => new Refusal('get_paid.not_found', 'There is nothing of yours here.');
const over = (why: string) => new Refusal('get_paid.over', why);

export function positive(amount: string): bigint {
  const units = toUnits(amount);
  if (units <= 0n) throw new Refusal('get_paid.amount_zero', 'How much?');
  return units;
}
/** They made this before under the same id: `true`. With something else in it: a refusal. */
export function madeBefore(row: { readonly request_hash: string } | undefined, hash: string): boolean {
  if (!row) return false;
  if (row.request_hash !== hash) throw new Refusal('get_paid.id_used', 'This id stands for something else already.');
  return true;
}

export async function myOffer(db: Db, who: Who, id: string): Promise<OfferRow> {
  const [row] = await db<OfferRow[]>`SELECT * FROM offers WHERE given::text = ${id} AND owner = ${who.id}`;
  if (!row) throw notFound();
  return row;
}
async function oneOffer(app: App, who: Who, id: string): Promise<Offer> {
  const [view] = await offerViews(app, [await myOffer(app.sql, who, id)]);
  if (!view) throw notFound();
  return view;
}
async function myGroup(db: Db, who: Who, id: string): Promise<GroupRow> {
  const [row] = await db<GroupRow[]>`SELECT * FROM groups WHERE given::text = ${id} AND owner = ${who.id}`;
  if (!row) throw notFound();
  return row;
}

interface OfferInput {
  readonly id: string;
  readonly title: string;
  readonly amount: string;
  readonly kind: Offer['kind'];
  readonly every?: Offer['every'] | undefined;
  readonly freeDays: number;
  readonly group?: string | undefined;
  readonly to?: string | undefined;
  readonly lines?: NonNullable<Offer['invoice']>['lines'] | undefined;
  readonly dueAt?: string | undefined;
  readonly shop?: string | undefined;
}
export async function createOffer(app: App, who: Who, input: OfferInput): Promise<Offer> {
  // This is where the money goes for as long as the link stands, so nothing that was true a moment ago will do.
  const { into } = await paidWallet(app, who, true);
  const units = positive(input.amount);
  const { id, ...rest } = input;
  const hash = hashOf(['offer', rest]);
  if (input.every === 'minute' && app.practice === null)
    throw new Refusal('get_paid.practice_only', 'A month of one minute is only for trying it.');
  // A card counts in whole cents, and nothing is ever rounded on the way to it.
  if (input.kind === 'sale' && units % 10_000n !== 0n) throw new Refusal('get_paid.whole_cents', 'Ask for whole cents.');
  // The lines are what whoever pays reads, so they are the amount to the last cent or nothing is made.
  if (input.lines && sumOf(input.lines.map((l) => toUnits(l.each) * BigInt(l.count))) !== units)
    throw new Refusal('get_paid.lines_do_not_add_up', 'The lines don’t come to the amount.');
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `leader:${who.id}`);
    const [known] = await tx<OfferRow[]>`SELECT * FROM offers WHERE given = ${id} AND owner = ${who.id}`;
    if (madeBefore(known, hash)) return;
    if (!(await isStillPaid(tx, who.id, into))) throw over('You just changed the wallet you’re paid into. Try again.');
    const sale = input.kind === 'sale';
    const [{ n, bills } = { n: 0, bills: 0 }] = await tx<{ n: number; bills: number }[]>`
      SELECT (count(*) FILTER (WHERE state = 'open' AND (kind = 'sale') = ${sale} AND (kind <> 'sale' OR (due_at > now()
          AND NOT EXISTS (SELECT 1 FROM shop_orders s WHERE s.offer_id = offers.id)))))::int AS n,
        (count(*) FILTER (WHERE kind = 'invoice'))::int AS bills FROM offers WHERE owner = ${who.id}`;
    const dueAt = sale ? new Date(Date.now() + SALE_LASTS_MS) : (input.dueAt ?? null);
    if (n >= (sale ? MOST_SALES : MOST_OFFERS))
      throw new Refusal('get_paid.too_many', 'You have a lot of links open. Close some of them first.');
    const group = input.group === undefined ? null : await myGroup(tx, who, input.group);
    await tx`
      INSERT INTO offers (id, given, owner, code, kind, title, units, every, free_days, group_id, to_wallet, number, bill_to, lines, due_at, shop, request_hash)
      VALUES (${ownId(who.id, id)}, ${id}, ${who.id}, ${newCode()}, ${input.kind}, ${input.title}, ${units.toString()}, ${input.every ?? null}, ${input.freeDays},
        ${group?.id ?? null}, ${into}, ${input.kind === 'invoice' ? `INV-${String(bills + 1).padStart(4, '0')}` : null}, ${input.to ?? null},
        ${input.lines ? tx.json(input.lines.map((l) => ({ ...l }))) : null}, ${dueAt}, ${input.shop ?? null}, ${hash})`;
  });
  return oneOffer(app, who, id);
}

export type Change = { amount: string } | { state: Offer['state'] } | { group: string };
export async function changeOffer(app: App, who: Who, { id, change }: { id: string; change: Change }): Promise<Offer> {
  await transact(app.sql, async (tx) => {
    const offer = await myOffer(tx, who, id);
    await oneAtATime(tx, `offer:${offer.id}`);
    if (offer.state === 'ended') throw over('This one has ended.');
    if ('amount' in change) {
      if (isOnlyOnce(offer)) throw over('This stays as it was made. End it, and make a new one.');
      await tx`UPDATE offers SET units = ${positive(change.amount).toString()}, signed = NULL WHERE id = ${offer.id}`;
    } else if ('state' in change) await tx`UPDATE offers SET state = ${change.state} WHERE id = ${offer.id} AND state <> 'ended'`;
    else {
      if (offer.kind !== 'member') throw over('Only a membership has a group.');
      const group = await myGroup(tx, who, change.group);
      // Whoever sits in the old group would be charged for a new one that they never opened.
      const [taken] =
        await tx`SELECT 1 FROM members m WHERE offer_id = ${offer.id} AND buyer IS NOT NULL AND request_hash <> ${BY_HAND} AND NOT ${unfunded(tx)} LIMIT 1`;
      if (taken && offer.group_id !== null && offer.group_id !== group.id)
        throw over('It has members already. Make a new link for the other group.');
      await tx`UPDATE offers SET group_id = ${group.id} WHERE id = ${offer.id}`;
    }
  });
  return oneOffer(app, who, id);
}

/** The wallet that is paid says so itself. It stays with the offer, and whoever opens the link checks it without having to believe us. */
export async function signOffer(app: App, who: Who, { id, signature }: { id: string; signature: string }): Promise<Offer> {
  const offer = await myOffer(app.sql, who, id);
  if (offer.state === 'ended') throw over('This one has ended.');
  const { to_wallet: wallet, code, title, units } = offer;
  const asked = offerData({ wallet, code, title, amount: toAmount(BigInt(units)), network: app.network.at });
  if (!(await signedBy(wallet, asked, hexOf(signature))))
    throw new Refusal('get_paid.signature_wrong', 'The signature doesn’t fit. Nothing was sent.');
  // Another price is another word. Only the one that was signed is written down.
  await app.sql`UPDATE offers SET signed = ${signature} WHERE id = ${offer.id} AND units = ${units}`;
  return oneOffer(app, who, id);
}

/** Whoever sells it finds it by its link, also when it has long left the list of the morning. */
export async function readSale(app: App, who: Who, code: string): Promise<Sale> {
  const [offer] = await app.sql<OfferRow[]>`SELECT * FROM offers WHERE code = ${code} AND owner = ${who.id}`;
  if (!offer) throw notFound();
  const all = await wholes(app.sql, app.sql`m.offer_id = ${offer.id} AND NOT ${unfunded(app.sql)} AND ${notOnlyOpened(app.sql)}`, 5_000);
  const [view] = await offerViews(app, [offer], all);
  if (!view) throw notFound();
  const { refusedUntil } = await takenNow(app.sql, offer);
  return {
    offer: view,
    came: all.flatMap((w) => cameTo(w).map((line) => cameOf(app, line))),
    undone: undoneOf(app, all),
    loose: await looseFor(app, offer),
    refusedUntil: refusedUntil === null ? null : iso(refusedUntil),
  };
}

export async function membersOf(app: App, who: Who, id: string): Promise<{ members: Member[] }> {
  const offer = await myOffer(app.sql, who, id);
  const all = await wholes(
    app.sql,
    app.sql`m.offer_id = ${offer.id} AND m.request_hash <> ${BY_HAND} AND NOT ${unfunded(app.sql)} AND ${notOnlyOpened(app.sql)}`,
    2_000,
  );
  // Somebody who only looked at what to sign is nobody's member yet.
  return { members: all.map((w) => memberOf(app, w)).filter((m) => m.brought || m.state !== 'to_sign') };
}
export async function bring(
  app: App,
  who: Who,
  { id, people }: { id: string; people: readonly { name: string; paidUntil: string }[] },
): Promise<{ members: Member[] }> {
  const offer = await myOffer(app.sql, who, id);
  if (offer.kind !== 'member' || offer.state === 'ended') throw over('Members can only be brought to a membership that runs.');
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `offer:${offer.id}`);
    for (const { name, paidUntil } of people) {
      const until = BigInt(Math.floor(Date.parse(paidUntil) / 1000));
      // Until they have signed the day can still be put right. What somebody has opened by then was made out for the old day, so they open it again.
      const [put] = await tx<{ id: string }[]>`
        INSERT INTO members (id, given, offer_id, name, free_until, brought, invite, door, request_hash)
        VALUES (${idFrom(offer.id, `brought:${name.toLowerCase()}`)}, ${randomUUID()}, ${offer.id}, ${name}, ${until}, true, ${newCode()}, ${newCode()}, '')
        ON CONFLICT (offer_id, lower(name)) WHERE brought DO UPDATE SET free_until = excluded.free_until, buyer = NULL, user_id = NULL, wallet = NULL
          WHERE members.free_until <> excluded.free_until AND NOT EXISTS (
            SELECT 1 FROM payments p WHERE p.member_id = members.id AND (p.signature IS NOT NULL OR p.seen IS NOT NULL OR p.outcome = 'paid'))
        RETURNING id`;
      if (put) await tx`DELETE FROM payments WHERE member_id = ${put.id}`;
    }
  });
  return membersOf(app, who, id);
}

/**
 * A new link for somebody whom the leader brought along, because another person came by the old one. Whoever that was is out and is never charged, and the
 * place waits for the right one again. Not once it was paid for: then it is the place of whoever paid.
 */
export async function inviteAgain(app: App, who: Who, id: string): Promise<{ members: Member[] }> {
  const offer = await transact(app.sql, async (tx) => {
    const [first] = await wholes(tx, tx`m.id::text = ${id} AND o.owner = ${who.id} AND m.brought AND o.kind = 'member'`, 1);
    if (!first) throw notFound();
    await oneAtATime(tx, `offer:${first.offer.id}`);
    await tx`SELECT 1 FROM members WHERE id = ${first.member.id} FOR UPDATE`;
    const [now] = await wholes(tx, tx`m.id = ${first.member.id} AND m.brought AND o.kind = 'member'`, 1);
    if (!now) throw notFound();
    const { member } = now;
    if (now.payments.some((p) => p.seen === 'paid' || p.outcome === 'paid')) throw over('Somebody has paid for this place already.');
    if (isUnsigned(now)) {
      await tx`UPDATE members SET invite = ${newCode()}, buyer = NULL, user_id = NULL, wallet = NULL, given = ${randomUUID()} WHERE id = ${member.id}`;
      await tx`DELETE FROM payments WHERE member_id = ${member.id}`;
      return first.offer;
    }
    await tx`UPDATE members SET brought = false, invite = NULL, free_until = 0, stop_asked_at = coalesce(stop_asked_at, now()) WHERE id = ${member.id}`;
    await tx`UPDATE payments SET stop_asked_at = coalesce(stop_asked_at, now()) WHERE member_id = ${member.id} AND kind = 'pay' AND outcome IS NULL AND seen IS NULL`;
    await tx`
      INSERT INTO members (id, given, offer_id, name, free_until, brought, invite, door, request_hash)
      VALUES (${idFrom(member.id, 'again')}, ${randomUUID()}, ${first.offer.id}, ${member.name}, ${member.free_until}, true, ${newCode()}, ${newCode()}, '')`;
    return first.offer;
  });
  return membersOf(app, who, offer.given);
}

export async function createGroup(app: App, who: Who, { id, chat }: { id: string; chat: Group['chat'] }): Promise<Group> {
  if (!app.chats.has(chat)) throw new Refusal('get_paid.chat_unset', 'Our bot isn’t in this chat yet.');
  const [known] = await app.sql<GroupRow[]>`SELECT * FROM groups WHERE given = ${id} AND owner = ${who.id}`;
  if (known && known.chat !== chat) throw new Refusal('get_paid.id_used', 'This id stands for something else already.');
  if (!known)
    await transact(app.sql, async (tx) => {
      await oneAtATime(tx, `leader:${who.id}`);
      const [{ n } = { n: 0 }] = await tx<
        { n: number }[]
      >`SELECT count(*)::int AS n FROM groups WHERE owner = ${who.id} AND chat_id IS NULL`;
      if (n >= MOST_GROUPS) {
        // Doors that nobody went through. The oldest one makes room.
        await tx`DELETE FROM groups WHERE id = (SELECT g.id FROM groups g WHERE g.owner = ${who.id} AND g.chat_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.group_id = g.id) ORDER BY g.created_at LIMIT 1)`;
      }
      await tx`INSERT INTO groups (id, given, owner, chat, code) VALUES (${ownId(who.id, id)}, ${id}, ${who.id}, ${chat}, ${newCode()}) ON CONFLICT DO NOTHING`;
    });
  return readGroup(app, who, id);
}
export async function readGroup(app: App, who: Who, id: string): Promise<Group> {
  return groupOf(app, await myGroup(app.sql, who, id));
}
