import { setTimeout as sleep } from 'node:timers/promises';
import { messageOf, Refusal } from '@intafaced/feature-kit';
import { WAYS } from '@intafaced/money-contract/ways';
import type { Pass, PASS_BUY, PASS_USED, PassShop } from '@intafaced/personal-pay-contract';
import { agreedPassText, passesFor } from '@intafaced/rail-kit';
import type { Hex } from 'viem';
import type { z } from 'zod';
import type { App } from '../app.js';
import { transact, type Db } from '../db.js';
import type { Order } from '../abroad/partner.js';
import { awake, tellOnce } from '../freeze.js';
import { inTime } from '../in-time.js';
import { toAmount, toUnits } from '../money.js';
import type { Who } from '../people.js';
import { isFixed, offer, said, seen, spendById, spendTermsOf, stateOfSpend, type SpendRow } from '../spends.js';
import type { Box } from './box.js';
import type { Supplier } from './supplier.js';

/** They have said yes already when this is asked for, so their wallet signs at once. */
const SIGN_SECONDS = 120;
/** The supplier isn't asked about more than so many at once. */
const AT_ONCE = 20;
/** Whoever got no answer is asked about again after so long, behind everybody who waits longer. */
const AGAIN_MS = 1_000;
/** What a till can read from a phone. */
const CODE = /^[!-~]{4,48}$/;
const CENT = 10_000n;
const cents = (amount: string): bigint => toUnits(amount) / CENT;
const dollars = (of: bigint): string => toAmount(of * CENT);
/** "$25.00", as it stands in a list. */
const written = (of: bigint): string => `$${of / 100n}.${String(of % 100n).padStart(2, '0')}`;

const notFound = () => new Refusal('personal_pay.not_found', 'There is nothing of yours here.');
const notReady = () => new Refusal('personal_pay.pass_not_ready', 'This pass isn’t there. Look at what became of its payment.');
export const passesClosed = () =>
  new Refusal('personal_pay.passes_closed', 'Shop passes can’t be bought right now. Nothing was paid. Pay another way.');

interface PassRow {
  readonly id: string;
  readonly owner: string;
  readonly shop: string;
  readonly name: string;
  readonly price: bigint;
  readonly face: bigint;
  readonly used: bigint;
  readonly word: 'made' | 'not_made' | null;
  readonly word_signature: Hex | null;
  readonly box: string | null;
  readonly created_at: Date;
  /** When its supplier was first told to make it. They may have made it from then on. */
  readonly ordered_at: Date | null;
}

/** Passes of shops that take nothing of ours. Whoever buys one pays its supplier out of their own wallet, and the supplier makes the code. */
export class ShopPasses {
  private going = true;
  private round: Promise<void> = Promise.resolve();
  constructor(
    private readonly app: App,
    readonly supplier: Supplier,
    private readonly box: Box,
  ) {}

  shops(): { shops: PassShop[] } {
    return {
      shops: this.supplier.shops().map(({ id, name, about, sells }) => ({
        ...{ id, name, about, min: dollars(sells.min), max: dollars(sells.max) },
        ...{ step: 'step' in sells ? dollars(sells.step) : null, amounts: 'step' in sells ? null : sells.amounts.map(dollars) },
      })),
    };
  }

  /** The pass they chose, made into a payment that only they can sign, and that says every word of it. */
  async buy(who: Who, { id, shop: shopId, ...input }: z.output<(typeof PASS_BUY)['input']>): Promise<{ id: string }> {
    const { sql } = this.app;
    const [price, face] = [cents(input.price), cents(input.face)];
    const find = async () => (await sql<PassRow[]>`SELECT * FROM shop_passes WHERE id = ${id}`)[0];
    const isThis = (row: PassRow) => row.owner === who.id && row.shop === shopId && row.price === price && row.face === face;
    const used = () => new Refusal('personal_pay.id_used', 'This id stands for something else already.');
    const before = await find();
    if (before) {
      if (!isThis(before)) throw used();
      return { id };
    }
    const shop = this.supplier.shops().find((one) => one.id === shopId);
    if (!shop || !passesFor(shop.sells, price).some((one) => one.face === face))
      throw new Refusal('personal_pay.pass_unsold', 'This shop doesn’t sell that pass. Nothing was paid.');
    if (face > cents(WAYS.pass.most))
      throw new Refusal('personal_pay.amount_wrong', `At most $${WAYS.pass.most} at a time this way. Nothing was paid.`);
    // The payment first: where that is refused, because the id is somebody else's already, no pass stands here under it. The same press again completes it.
    await offer(this.app, {
      ...{ id, userId: who.id, way: 'pass', payee: shop.name, title: `Shop pass ${written(face)}` },
      ...{ partner: this.supplier.address, amount: dollars(face), ours: '0' },
      ...{ agreed: agreedPassText({ shop: shopId, name: shop.name, price, face }), signWithin: SIGN_SECONDS },
    });
    await sql`
      INSERT INTO shop_passes (id, owner, shop, name, price, face)
      VALUES (${id}, ${who.id}, ${shopId}, ${shop.name}, ${price.toString()}, ${face.toString()}) ON CONFLICT (id) DO NOTHING`;
    const row = await find();
    if (!row || !isThis(row)) throw used();
    return { id };
  }

  /** What a pass is stands in two rows under one id: this one, and the payment's. Only the payment says whether it is paid. */
  private passOf(row: PassRow, spend: SpendRow): Pass {
    const state = stateOfSpend(this.app, spend);
    return {
      ...{ id: row.id, shop: row.name, price: dollars(row.price), face: dollars(row.face), state },
      ...{ used: dollars(row.used), left: dollars(state === 'paid' ? row.face - row.used : 0n) },
      createdAt: row.created_at.toISOString(),
    };
  }
  async list(who: Who): Promise<{ passes: Pass[] }> {
    const { sql } = this.app;
    const rows = await sql<PassRow[]>`
      SELECT p.* FROM shop_passes p JOIN spends s ON s.id = p.id WHERE p.owner = ${who.id} AND s.owner = ${who.id} AND (s.is_signed OR s.seen IS NOT NULL)
      ORDER BY (s.seen = 'paid' AND p.used < p.face) DESC NULLS LAST, p.created_at DESC, p.id LIMIT 300`;
    if (rows.length === 0) return { passes: [] };
    const spends = await sql<SpendRow[]>`SELECT * FROM spends WHERE id IN ${sql(rows.map((one) => one.id))}`;
    const by = new Map(spends.map((one) => [one.id, one]));
    return {
      passes: rows.flatMap((row) => {
        const spend = by.get(row.id);
        return spend ? [this.passOf(row, spend)] : [];
      }),
    };
  }
  private async payment(db: Db, who: Who, row: PassRow | undefined): Promise<{ row: PassRow; spend: SpendRow }> {
    if (!row) throw notFound();
    const spend = await spendById(db, row.id);
    if (spend.owner !== who.id || spend.way !== 'pass') throw notFound();
    return { row, spend };
  }
  /** To its buyer alone, and only once it is paid: a code that came too late is never seen. */
  async code(who: Who, id: string): Promise<{ id: string; code: string }> {
    const { sql } = this.app;
    const [mine] = await sql<PassRow[]>`SELECT * FROM shop_passes WHERE id::text = ${id} AND owner = ${who.id}`;
    const { row, spend } = await this.payment(sql, who, mine);
    if (stateOfSpend(this.app, spend) !== 'paid' || row.box === null) throw notReady();
    await awake(this.app, who.id, { pays: false });
    return { id: row.id, code: this.box.open(row.id, row.box) };
  }
  /** What they say they have paid with it. It moves no money: no till tells us, and it only says what is left. */
  async used(who: Who, id: string, input: z.output<(typeof PASS_USED)['input']>): Promise<Pass> {
    const [was, used] = [cents(input.was), cents(input.used)];
    return transact(this.app.sql, async (tx) => {
      const [mine] = await tx<PassRow[]>`SELECT * FROM shop_passes WHERE id::text = ${id} AND owner = ${who.id} FOR UPDATE`;
      const { row, spend } = await this.payment(tx, who, mine);
      if (stateOfSpend(this.app, spend) !== 'paid') throw notReady();
      if (used > row.face) throw new Refusal('personal_pay.amount_wrong', 'That is more than the pass is worth.');
      if (row.used !== used) {
        if (row.used !== was) throw new Refusal('personal_pay.pass_changed', 'This pass was changed elsewhere. Look at it again.');
        await tx`UPDATE shop_passes SET used = ${used.toString()} WHERE id = ${row.id}`;
      }
      return this.passOf({ ...row, used }, spend);
    });
  }

  /** One round: whoever's dollars are held gets their pass made, and the supplier's word is handed on. Both can be said again, and count once. */
  async look(): Promise<void> {
    const { app } = this;
    // The dollars went back before it counted. Nobody paid for that code, so nobody may ever read it.
    await app.sql`
      UPDATE shop_passes p SET box = NULL FROM spends s
      WHERE s.id = p.id AND p.box IS NOT NULL AND s.outcome IN ('returned', 'missed')`;
    // Whoever waited longest since the last try comes first, so that passes nobody answers for never keep the others waiting. Without a word, one that is past
    // its time for asking isn't begun any more (`askBefore` in spends.ts). What was begun is asked about for as long as a word counts.
    const rows = await app.sql<Pick<PassRow, 'id' | 'word' | 'word_signature' | 'ordered_at'>[]>`
      UPDATE shop_passes SET asked_at = clock_timestamp() WHERE id IN (
        SELECT p.id FROM shop_passes p JOIN spends s ON s.id = p.id
        WHERE s.seen = 'held' AND s.said IS NULL AND s.outcome IS NULL
          AND (p.word IS NOT NULL OR s.until - CASE WHEN p.ordered_at IS NULL THEN ceil(s.open_for / 3.0) ELSE 0 END > ${Math.floor(Date.now() / 1000)})
          AND (p.asked_at IS NULL OR p.asked_at < clock_timestamp() - ${AGAIN_MS} * interval '1 millisecond')
        ORDER BY COALESCE(p.asked_at, p.created_at), p.id LIMIT ${AT_ONCE} FOR UPDATE OF p SKIP LOCKED)
      RETURNING id, word, word_signature, ordered_at`;
    await Promise.all(
      rows.map(async ({ id, word, word_signature: signature, ordered_at }) => {
        try {
          const its = word !== null && signature !== null ? { word, signature } : await this.ask(id, ordered_at !== null);
          if (its !== null) await said(app, { id, said: its.word, signature: its.signature });
        } catch (err) {
          app.log.warn({ err: messageOf(err) }, 'a shop pass isn’t settled yet');
        }
      }),
    );
  }
  /** Null: it isn't certain yet that the dollars are held, it is too late for the supplier's word to count, or their account was paused before the supplier heard of it. */
  private async ask(id: string, wasTold: boolean): Promise<{ word: 'made' | 'not_made'; signature: Hex } | null> {
    const { app } = this;
    const { spend, askBefore } = await seen(app, { id });
    const row = await spendById(app.sql, id);
    if (spend.state !== 'held' || askBefore === null || !isFixed(row)) return null;
    const at = { chainId: app.network.at.chainId, pay: app.network.pay };
    const order: Order = { id, at, terms: spendTermsOf(row), agreed: row.agreed, before: Date.parse(askBefore) };
    const its = await tellOnce(app, {
      ...{ row, before: order.before, wasTold },
      tells: async () => void (await app.sql`UPDATE shop_passes SET ordered_at = now() WHERE id = ${id} AND ordered_at IS NULL`),
      ...{ found: () => inTime(this.supplier.found(order)), tell: () => inTime(this.supplier.make(order)) },
    });
    if (its === null) return null;
    // Without a code that a till can read there is no pass, whatever they signed. Nothing of it is handed on, and the dollars come back.
    if (its.made && !CODE.test(its.code)) throw new Error('the supplier’s code can’t be read by a till');
    const word = its.made ? 'made' : 'not_made';
    // The code lies here before anybody hears that it is made, so nobody ever pays for one that got lost.
    await app.sql`
      UPDATE shop_passes SET word = ${word}, word_signature = ${its.signature}, box = ${its.made ? this.box.close(id, its.code) : null}
      WHERE id = ${id} AND word IS NULL`;
    return { word, signature: its.signature };
  }

  start(): void {
    this.round = this.run();
  }
  async stop(): Promise<void> {
    this.going = false;
    await this.round;
  }
  private async run(): Promise<void> {
    while (this.going) {
      try {
        await this.look();
      } catch (err) {
        this.app.log.warn({ err: messageOf(err) }, 'shop passes could not be read');
        await sleep(200);
      }
      await this.app.nextRound(this.app.settings.PERSONAL_PAY_POLL_MS);
    }
  }
}
