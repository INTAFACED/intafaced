import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { messageOf, Refusal } from '@intafaced/feature-kit';
import {
  HOOK_SIGNATURE_HEADER,
  SHOP_KEY_HEADER,
  shopKeySchema,
  shopOrderSchema,
  type Page,
  type Shop,
  type ShopMessage,
  type ShopMessageType,
  type ShopOrder,
} from '@intafaced/get-paid-contract';
import { readsAsOurs } from '@intafaced/contracts/our-names';
import type { Address } from 'viem';
import type { App } from './app.js';
import { transact, type Db } from './db.js';
import type { Settings } from './env.js';
import { hashOf, idFrom, newCode, ownId } from './ids.js';
import { sumOf, toAmount } from './money.js';
import { madeBefore, notFound, positive } from './offers.js';
import { isPaidNow, isStillPaid, paidWallet } from './paid-into.js';
import type { Who } from './people.js';
import { oneAtATime } from './purse.js';
import { cameUnits, isSold, wholes, type OfferRow, type Whole, notOnlyOpened } from './rows.js';
import { takenBy, type Taken } from './taken.js';
import { cameTo, iso, transactionOf } from './views.js';

interface ShopRow {
  readonly id: string;
  readonly given: string;
  readonly owner: string;
  readonly name: string;
  readonly site: string;
  readonly hook: string | null;
  readonly to_wallet: Address;
  readonly request_hash: string;
  readonly ended_at: Date | null;
  readonly created_at: Date;
}
interface OrderRow {
  readonly offer_id: string;
  readonly shop_id: string;
  readonly ref: string;
  readonly request_hash: string;
  readonly version: number;
  readonly said: string | null;
  readonly said_at: Date;
}
/** TEST: so many shops of one seller, and so many of its orders that wait to be paid. */
const MOST_SHOPS = 20;
const MOST_OPEN = 1_000;
const MOST_LISTED = 200;
/** After how many seconds a message that nobody heard goes again, and how often. The last wait repeats, for a day. */
const AGAIN = [10, 30, 120, 600, 3_600] as const;
const MOST_TRIES = AGAIN.length + 24;
const A_ROUND = 200;
const AT_ONCE = 20;
const HEARS_MS = 8_000;

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
/** What the shop checks our messages with. It follows from its key, so a shop has one secret to keep. */
export const hookKeyOf = (key: string): string => sha256(`get-paid:hook:${key}`);
export const signatureOf = (body: string, { hookKey, at }: { hookKey: string; at: number }): string =>
  `t=${at},v1=${createHmac('sha256', hookKey).update(`${at}.${body}`).digest('hex')}`;

/** Our own settings name where messages may go. Otherwise anybody could have this server call whatever it can reach. */
export const mayBeSent = ({ GET_PAID_HOOK_ORIGINS: origins }: Settings['env'], hook: string): boolean =>
  URL.canParse(hook) && (origins ?? '').split(',').some((one) => one.trim() !== '' && new URL(hook).origin === one.trim());
const wrongPlace = (what: string) => new Refusal('get_paid.site_wrong', what);
/** The address of a shop, and nothing else in it. Only a shop on this very machine goes without a certificate. */
function siteFrom(site: string): string {
  const at = URL.canParse(site) ? new URL(site) : null;
  const isHere = at?.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(at.hostname);
  if (at === null || at.origin !== site.replace(/\/$/, '') || (at.protocol !== 'https:' && !isHere))
    throw wrongPlace('Write the address of the shop like https://shop.example.');
  return at.origin;
}

const shopOf = (s: ShopRow): Shop => ({
  id: s.given,
  name: s.name,
  site: s.site,
  hook: s.hook,
  wallet: s.to_wallet,
  createdAt: s.created_at.toISOString(),
  endedAt: s.ended_at?.toISOString() ?? null,
});

export async function createShop(
  app: App,
  who: Who,
  { id, ...asked }: { id: string; name: string; site: string; hook?: string | undefined },
): Promise<{ shop: Shop; key: string | null }> {
  if (readsAsOurs(asked.name)) throw new Refusal('get_paid.name_ours', 'Use your shop’s own name. This one reads as ours.');
  // All of its money goes there for as long as the key stands.
  const { into: wallet } = await paidWallet(app, who, true);
  const site = siteFrom(asked.site);
  const hook = asked.hook ?? null;
  if (hook !== null && !mayBeSent(app.settings, hook))
    throw new Refusal('get_paid.hook_refused', 'We don’t send messages to this address. Your shop can still ask us itself.');
  const hash = hashOf(['shop', asked]);
  const key = `gpk_${randomBytes(32).toString('base64url')}`;
  const made = await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `leader:${who.id}`);
    const [known] = await tx<ShopRow[]>`SELECT * FROM shops WHERE given = ${id} AND owner = ${who.id}`;
    if (madeBefore(known, hash)) return false;
    if (!(await isStillPaid(tx, who.id, wallet)))
      throw new Refusal('get_paid.over', 'You just changed the wallet you’re paid into. Try again.');
    const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM shops WHERE owner = ${who.id} AND ended_at IS NULL`;
    if (n >= MOST_SHOPS) throw new Refusal('get_paid.too_many', 'You have a lot of shops connected. End one of them first.');
    await tx`
      INSERT INTO shops (id, given, owner, name, site, hook, to_wallet, key_hash, hook_key, request_hash)
      VALUES (${ownId(who.id, id)}, ${id}, ${who.id}, ${asked.name}, ${site}, ${hook}, ${wallet}, ${keyOf(key)}, ${hookKeyOf(key)}, ${hash})`;
    return true;
  });
  return { shop: shopOf(await myShop(app.sql, who, id)), key: made ? key : null };
}
const keyOf = (key: string): string => sha256(`get-paid:shop:${key}`);
async function myShop(db: Db, who: Who, id: string): Promise<ShopRow> {
  const [row] = await db<ShopRow[]>`SELECT * FROM shops WHERE given::text = ${id} AND owner = ${who.id}`;
  if (!row) throw notFound();
  return row;
}
export async function shopsOf({ sql }: App, who: Who): Promise<{ shops: Shop[] }> {
  return { shops: (await sql<ShopRow[]>`SELECT * FROM shops WHERE owner = ${who.id} ORDER BY created_at DESC LIMIT 100`).map(shopOf) };
}
export async function endShop({ sql }: App, who: Who, id: string): Promise<Shop> {
  await sql`UPDATE shops SET ended_at = coalesce(ended_at, now()) WHERE given::text = ${id} AND owner = ${who.id}`;
  return shopOf(await myShop(sql, who, id));
}

/** Which shop is asking. Its key says so, and nothing else in the call does. */
export async function shopBy({ sql }: App, headers: IncomingHttpHeaders): Promise<ShopRow> {
  const key = shopKeySchema.safeParse(headers[SHOP_KEY_HEADER]);
  const [shop] = key.success ? await sql<ShopRow[]>`SELECT * FROM shops WHERE key_hash = ${keyOf(key.data)} AND ended_at IS NULL` : [];
  if (!shop) throw new Refusal('get_paid.shop_key_wrong', 'This key opens no shop here. Make a new one in Get paid.');
  return shop;
}

interface OrderInput {
  readonly order: string;
  readonly title: string;
  readonly amount: string;
  readonly minutes: number;
  readonly back?: string | undefined;
}
export async function createOrder(app: App, shop: ShopRow, { order: ref, ...asked }: OrderInput): Promise<ShopOrder> {
  const units = positive(asked.amount);
  if (asked.back !== undefined && !(URL.canParse(asked.back) && new URL(asked.back).origin === shop.site))
    throw wrongPlace('Whoever has paid can only be sent back to the shop itself.');
  const hash = hashOf(['order', units.toString(), asked.title, asked.minutes, asked.back ?? null]);
  const known = (db: Db) => db<OrderRow[]>`SELECT * FROM shop_orders WHERE shop_id = ${shop.id} AND ref = ${ref}`;
  const [before] = await known(app.sql);
  if (madeBefore(before, hash)) return orderNow(app, before?.offer_id ?? '');
  // The key is older than this moment, and nobody is signed in who could be asked.
  const elsewhere = () => new Refusal('get_paid.no_wallet', 'The seller has another wallet now. Connect the shop again.');
  if (!(await isPaidNow(app, shop.owner, shop.to_wallet))) throw elsewhere();
  const id = await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `shop:${shop.id}`);
    const [theirs] = await known(tx);
    if (theirs && madeBefore(theirs, hash)) return theirs.offer_id;
    await oneAtATime(tx, `leader:${shop.owner}`);
    if (!(await isStillPaid(tx, shop.owner, shop.to_wallet))) throw elsewhere();
    const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM shop_orders s JOIN offers o ON o.id = s.offer_id
      WHERE s.shop_id = ${shop.id} AND NOT s.quiet AND o.state = 'open' AND o.due_at > now()`;
    if (n >= MOST_OPEN && !(await makesRoom(tx, shop)))
      throw new Refusal('get_paid.too_many', 'A lot of orders wait to be paid already. End some of them first.');
    const given = idFrom(shop.id, `order:${ref}`);
    const offer = ownId(shop.owner, given);
    await tx`
      INSERT INTO offers (id, given, owner, code, kind, title, units, to_wallet, due_at, shop, request_hash)
      VALUES (${offer}, ${given}, ${shop.owner}, ${newCode()}, 'sale', ${asked.title}, ${units.toString()}, ${shop.to_wallet},
        ${new Date(Date.now() + asked.minutes * 60_000)}, ${shop.name}, ${hash})`;
    await tx`
      INSERT INTO shop_orders (offer_id, shop_id, ref, back, request_hash) VALUES (${offer}, ${shop.id}, ${ref}, ${asked.back ?? null}, ${hash})`;
    return offer;
  });
  return orderNow(app, id);
}
/**
 * Anybody can fill a basket and leave. So where so many wait, the oldest that nobody is paying is over, and a shop that is asked for it again makes a new
 * one. What is younger than this, somebody may still be reading.
 */
const ROOM_AFTER = '15 minutes';
async function makesRoom(tx: Db, shop: ShopRow): Promise<boolean> {
  const old = await tx<OfferRow[]>`
    SELECT o.* FROM shop_orders s JOIN offers o ON o.id = s.offer_id
    WHERE s.shop_id = ${shop.id} AND NOT s.quiet AND o.state = 'open' AND o.due_at > now() AND o.created_at < now() - ${ROOM_AFTER}::interval
      AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.offer_id = o.id AND (p.signature IS NOT NULL OR p.how = 'card' OR p.agreed OR p.seen IS NOT NULL))
    ORDER BY o.created_at, o.id LIMIT 5`;
  for (const offer of old) {
    // The turn that a wallet takes when it signs: whoever is first has it.
    await oneAtATime(tx, `offer:${offer.id}`);
    if ((await takenBy(tx, offer)) !== null) continue;
    await tx`UPDATE offers SET state = 'ended' WHERE id = ${offer.id}`;
    return true;
  }
  return false;
}
async function theirOrder({ sql }: App, shop: ShopRow, ref: string): Promise<string> {
  const [row] = await sql<OrderRow[]>`SELECT * FROM shop_orders WHERE shop_id = ${shop.id} AND ref = ${ref}`;
  if (!row) throw notFound();
  return row.offer_id;
}
export const readOrder = async (app: App, shop: ShopRow, ref: string): Promise<ShopOrder> =>
  orderNow(app, await theirOrder(app, shop, ref));
export async function endOrder(app: App, shop: ShopRow, ref: string): Promise<ShopOrder> {
  const id = await theirOrder(app, shop, ref);
  await transact(app.sql, async (tx) => {
    // The same turn that a wallet takes when it signs: whoever is first has it.
    await oneAtATime(tx, `offer:${id}`);
    const [offer] = await tx<OfferRow[]>`SELECT * FROM offers WHERE id = ${id}`;
    if (!offer) throw notFound();
    if (offer.state === 'ended') return;
    const taken = await takenBy(tx, offer);
    if (taken === 'paid' || taken === 'busy')
      throw new Refusal('get_paid.over', taken === 'paid' ? 'This is paid already.' : 'Somebody is paying this at this moment.');
    await tx`UPDATE offers SET state = 'ended' WHERE id = ${id}`;
  });
  return orderNow(app, id);
}
/** As each of them was last told: the rounds keep it up to the second. */
export async function ordersOf({ sql }: App, who: Who) {
  const rows = await sql<(OrderRow & { shop_given: string; shop_name: string })[]>`
    SELECT s.*, k.given AS shop_given, k.name AS shop_name FROM shop_orders s JOIN shops k ON k.id = s.shop_id
    WHERE k.owner = ${who.id} AND s.said IS NOT NULL ORDER BY s.created_at DESC, s.offer_id LIMIT ${MOST_LISTED}`;
  return { orders: rows.map((row) => ({ ...orderOf(row), shop: { id: row.shop_given, name: row.shop_name } })) };
}

/** What there is to say about it, out of its payments alone. */
function standingOf(
  app: App,
  { ref, offer, all, taken }: { ref: string; offer: OfferRow; all: readonly Whole[]; taken: Taken },
): Omit<ShopOrder, 'version' | 'at'> {
  const lines = all
    .flatMap(cameTo)
    .filter(({ p }) => isSold(p))
    .sort((a, b) => (a.at < b.at ? -1 : 1));
  const [first] = lines;
  const due = offer.due_at ?? offer.created_at;
  const isOver = offer.state === 'ended' || due.getTime() <= Date.now();
  return {
    order: ref,
    code: offer.code,
    title: offer.title,
    amount: toAmount(BigInt(offer.units)),
    state: lines.some(({ p }) => p.outcome === 'paid')
      ? 'paid'
      : first !== undefined
        ? 'received'
        : taken === 'busy'
          ? 'busy'
          : isOver
            ? 'over'
            : 'open',
    received: toAmount(sumOf(lines.map(({ p }) => cameUnits(p)))),
    givenBack: toAmount(sumOf(lines.map(({ back }) => back))),
    dueAt: due.toISOString(),
    paidAt: first === undefined ? null : iso(first.at),
    payment: first?.p.id ?? null,
    transaction: first === undefined ? null : transactionOf(app, first.p.seen_tx),
    to: offer.to_wallet,
  };
}
const standingSchema = shopOrderSchema.omit({ version: true, at: true });
const orderOf = ({ said, version, said_at }: Pick<OrderRow, 'said' | 'version' | 'said_at'>): ShopOrder => ({
  ...standingSchema.parse(JSON.parse(said ?? '{}')),
  version,
  at: said_at.toISOString(),
});
/** What a shop has to hear of. That somebody is about to pay is nothing it can do anything with. */
function newsOf(was: ShopOrder | null, now: Pick<ShopOrder, 'state' | 'givenBack'>): ShopMessageType | null {
  if (was === null) return null;
  if (was.state !== now.state) {
    if (now.state === 'received') return 'order.received';
    if (now.state === 'paid') return 'order.paid';
    if (was.state === 'received') return 'order.undone';
    if (now.state === 'over') return 'order.over';
  }
  return was.givenBack === now.givenBack ? null : 'order.given_back';
}
/** Reads it anew. Where something has changed it gets the next number, and its shop a message in place of any that it hasn't heard. */
export async function orderNow(app: App, id: string): Promise<ShopOrder> {
  return transact(app.sql, async (tx) => {
    const [row] = await tx<OrderRow[]>`SELECT * FROM shop_orders WHERE offer_id = ${id} FOR UPDATE`;
    const [offer] = await tx<OfferRow[]>`SELECT * FROM offers WHERE id = ${id}`;
    if (!row || !offer) throw notFound();
    const all = await wholes(tx, tx`m.offer_id = ${id} AND ${notOnlyOpened(tx)}`, 5_000);
    const now = standingOf(app, { ref: row.ref, offer, all, taken: await takenBy(tx, offer) });
    const said = JSON.stringify(now);
    // Also what somebody only opened: they have the words, and it can still come.
    const [waits] = await tx`SELECT 1 FROM payments WHERE offer_id = ${id} AND kind IN ('pay', 'back') AND outcome IS NULL LIMIT 1`;
    const quiet = (now.state === 'paid' || now.state === 'over') && !waits;
    if (said === row.said) {
      await tx`UPDATE shop_orders SET quiet = ${quiet}, looked_at = now() WHERE offer_id = ${id}`;
      return orderOf(row);
    }
    const [next] = await tx<OrderRow[]>`
      UPDATE shop_orders SET said = ${said}, said_at = now(), version = version + 1, quiet = ${quiet}, looked_at = now() WHERE offer_id = ${id} RETURNING *`;
    if (!next) throw new Error('an order that was there is gone');
    const order = orderOf(next);
    const type = newsOf(row.said === null ? null : orderOf(row), now);
    const [shop] = await tx<ShopRow[]>`SELECT * FROM shops WHERE id = ${row.shop_id}`;
    if (type !== null && shop?.hook != null) {
      await tx`DELETE FROM shop_messages WHERE offer_id = ${id} AND heard_at IS NULL`;
      const message: ShopMessage = { id: idFrom(id, `said:${next.version}`), type, order };
      await tx`INSERT INTO shop_messages (id, offer_id, body) VALUES (${message.id}, ${id}, ${JSON.stringify(message)})`;
    }
    return order;
  });
}
/** Something begins to go back of it, so there will be news again. */
export const stir = (db: Db, offerId: string) => db`UPDATE shop_orders SET quiet = false WHERE offer_id = ${offerId}`;
/** Where whoever has paid an order goes on. */
export async function backTo(db: Db, offer: Pick<OfferRow, 'id' | 'shop'>): Promise<Page['backTo']> {
  const [row] = await db<{ back: string | null }[]>`SELECT back FROM shop_orders WHERE offer_id = ${offer.id}`;
  return row?.back == null ? null : { shop: offer.shop ?? '', url: row.back };
}

/** Looks at what is open, and tells each shop what is new until it has heard it. */
export class ShopDoor {
  private readonly over = new AbortController();
  private work: Promise<void> = Promise.resolve();
  constructor(private readonly app: App) {}
  start(): void {
    this.work = this.run();
  }
  async stop(): Promise<void> {
    this.over.abort();
    await this.work;
  }
  private async run(): Promise<void> {
    const { app, over } = this;
    while (!over.signal.aborted) {
      await this.round().catch((err: unknown) => app.log.warn({ err: messageOf(err) }, 'the orders of web shops could not be looked at'));
      await sleep(app.settings.GET_PAID_POLL_MS, undefined, { signal: over.signal }).catch(() => undefined);
    }
  }
  private async round(): Promise<void> {
    const { sql } = this.app;
    // Until somebody opens its page or its time is over, nothing about an order can change.
    const open = await sql<{ offer_id: string }[]>`
      SELECT s.offer_id FROM shop_orders s JOIN offers o ON o.id = s.offer_id
      WHERE NOT s.quiet AND (o.due_at <= now() OR o.state <> 'open' OR EXISTS (SELECT 1 FROM payments p WHERE p.offer_id = s.offer_id))
      ORDER BY s.looked_at NULLS FIRST LIMIT ${A_ROUND}`;
    for (const { offer_id: id } of open) await orderNow(this.app, id);
    await this.tell();
  }
  private async tell(): Promise<void> {
    const { sql, settings, log } = this.app;
    // Counted before it goes. Whatever happens then, it goes again after its wait, and the shop knows it by its number.
    const due = await sql<{ id: string; body: string; hook: string | null; hook_key: string }[]>`
      UPDATE shop_messages m SET tries = m.tries + 1,
        next_at = now() + (string_to_array(${AGAIN.join()}, ',')::int[])[least(m.tries + 1, ${AGAIN.length})] * interval '1 second'
      FROM shop_orders s JOIN shops k ON k.id = s.shop_id
      WHERE s.offer_id = m.offer_id AND m.id IN (
        SELECT id FROM shop_messages WHERE heard_at IS NULL AND next_at <= now() AND tries < ${MOST_TRIES}
        ORDER BY next_at LIMIT ${AT_ONCE} FOR UPDATE SKIP LOCKED)
      RETURNING m.id, m.body, k.hook, k.hook_key`;
    await Promise.all(
      due.map(async ({ id, body, hook, hook_key: hookKey }) => {
        if (hook === null || !mayBeSent(settings, hook)) return;
        try {
          const at = Math.floor(Date.now() / 1000);
          const answer = await fetch(hook, {
            method: 'POST',
            headers: { 'content-type': 'application/json', [HOOK_SIGNATURE_HEADER]: signatureOf(body, { hookKey, at }) },
            body,
            redirect: 'error',
            signal: AbortSignal.any([this.over.signal, AbortSignal.timeout(HEARS_MS)]),
          });
          await answer.body?.cancel();
          if (answer.ok) await sql`UPDATE shop_messages SET heard_at = now() WHERE id = ${id}`;
        } catch (err) {
          log.info({ err: messageOf(err) }, 'a web shop didn’t hear a message, and hears it again later');
        }
      }),
    );
  }
}
