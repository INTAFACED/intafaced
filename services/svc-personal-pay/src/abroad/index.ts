import { setTimeout as sleep } from 'node:timers/promises';
import { messageOf, Refusal } from '@intafaced/feature-kit';
import type { ABROAD_PAY, AbroadPrice, AbroadShop } from '@intafaced/personal-pay-contract';
import type { WayId } from '@intafaced/money-contract/ways';
import {
  agreedText,
  isAbroad,
  partsOf,
  plain,
  priceAbroad,
  RATE_LIMITS,
  readCode,
  totalOf,
  type Abroad,
  type Agreed,
  type Rate,
  type ScannedShop,
} from '@intafaced/rail-kit';
import { formatUnits, type Hex } from 'viem';
import type { z } from 'zod';
import type { App } from '../app.js';
import { tellOnce } from '../freeze.js';
import { toAmount } from '../money.js';
import type { Who } from '../people.js';
import { inTime } from '../in-time.js';
import { isFixed, offer, said, seen, spendById, spendTermsOf } from '../spends.js';
import type { KnownShop, Order, Partner } from './partner.js';
import type { Rates } from './rates.js';

const WAY: Readonly<Record<Abroad, WayId>> = { SGD: 'shop-sg', THB: 'shop-th', MYR: 'shop-my', BRL: 'shop-br', INR: 'shop-in' };
/** They have said yes already when this is asked for, so their wallet signs at once. */
const SIGN_SECONDS = 120;
/** The partner isn't asked about more than so many at once. */
const AT_ONCE = 20;
/** Whoever got no answer is asked about again after so long, behind everybody who waits longer. */
const AGAIN_MS = 1_000;
export const shopsClosed = () =>
  new Refusal('personal_pay.shops_closed', 'Shops abroad can’t be paid right now. Nothing was paid. Pay another way.');
const unknown = () => new Refusal('personal_pay.shop_unknown', 'This shop can’t be paid here. Nothing was paid.');
const wrongAmount = () => new Refusal('personal_pay.amount_wrong', 'This code can’t be paid with that amount. Nothing was paid.');

interface Said {
  readonly code: string;
  readonly amount?: string | undefined;
  readonly tip?: string | undefined;
}
type Read = ScannedShop & { readonly currency: Abroad };
/** Null: it isn't a code of one of these countries, or it can't be read for certain. */
function readAbroad(code: string): Read | null {
  const read = readCode(code);
  if (!read.ok) return null;
  const { currency } = read.shop;
  return isAbroad(currency) ? { ...read.shop, currency } : null;
}

/** Shops in other countries. Whoever pays one pays its partner out of their own wallet, and the partner pays the shop. */
export class ShopsAbroad {
  private going = true;
  private round: Promise<void> = Promise.resolve();
  constructor(
    private readonly app: App,
    readonly partner: Partner,
    private readonly rates: Rates,
  ) {}

  private async known(code: string): Promise<KnownShop | null> {
    try {
      return await this.partner.shop(code);
    } catch (err) {
      this.app.log.warn({ err: messageOf(err) }, 'the partner for shops abroad doesn’t answer');
      throw shopsClosed();
    }
  }
  /** Their own payment of this bill, unless nothing came of it. */
  private async paidBy(who: Who, code: string): Promise<string | null> {
    const [row] = await this.app.sql<{ id: string }[]>`
      SELECT a.id FROM abroad_payments a JOIN spends s ON s.id = a.id
      WHERE a.owner = ${who.id} AND a.once AND md5(a.code) = md5(${code}) AND a.code = ${code} AND (s.is_signed OR s.seen IS NOT NULL)
        AND s.outcome IS DISTINCT FROM 'returned' AND s.outcome IS DISTINCT FROM 'missed' AND s.seen IS DISTINCT FROM 'returned'
      ORDER BY a.created_at DESC LIMIT 1`;
    return row?.id ?? null;
  }

  async shop(who: Who, code: string): Promise<{ shop: AbroadShop | null }> {
    const read = readAbroad(code);
    const known = read && (await this.known(code));
    if (!read || !known) return { shop: null };
    const { currency, amount, charge, asksTip, once } = read;
    return { shop: { ...known, currency, amount, charge, asksTip, once, paid: once ? await this.paidBy(who, code) : null } };
  }

  /** What it comes to at this rate. */
  private reckon(read: Read, { amount, tip }: Said, rate: Rate): Pick<Agreed, 'parts' | 'price'> {
    const parts = partsOf(read, { amount, tip });
    if (parts === null) throw wrongAmount();
    return { parts, price: priceAbroad(totalOf(parts), rate.perDollar) };
  }
  async price(input: Said): Promise<AbroadPrice> {
    const read = readAbroad(input.code);
    if (!read) throw unknown();
    const rate = await this.rates.take(read.currency);
    const { parts, price } = this.reckon(read, input, rate);
    return {
      ...{ total: plain(totalOf(parts)), bill: plain(parts.bill), charge: plain(parts.charge), tip: plain(parts.tip) },
      ...{ amount: toAmount(price.amount), ours: toAmount(price.ours) },
      ...{
        perDollar: formatUnits(rate.perDollar, 18),
        rateAt: rate.at,
        goodUntil: new Date(rate.at + RATE_LIMITS.oldAfterMs).toISOString(),
      },
    };
  }

  /** The price they saw, made into a payment that only they can sign, and that says every word of it. */
  async pay(who: Who, input: z.output<(typeof ABROAD_PAY)['input']>): Promise<{ id: string }> {
    const { id, code } = input;
    const { sql } = this.app;
    const [before] = await sql<{ owner: string; code: string }[]>`SELECT owner, code FROM abroad_payments WHERE id = ${id}`;
    if (before) {
      const mine = before.owner === who.id && before.code === code;
      const [made] = mine ? await sql`SELECT 1 FROM spends WHERE id = ${id}` : [];
      if (made) return { id };
      if (!mine) throw new Refusal('personal_pay.id_used', 'This id stands for something else already.');
    }
    const read = readAbroad(code);
    const known = read && (await this.known(code));
    if (!read || !known || known.closed) throw unknown();
    if (known.taken || (read.once && (await this.paidBy(who, code)) !== null))
      throw new Refusal('personal_pay.bill_paid', 'This bill has already been paid. Nothing was sent.');
    const over = () => new Refusal('personal_pay.price_over', 'The price has changed. Look at the new one. Nothing was paid.');
    const rate = await this.rates.shown(read.currency, input.rateAt);
    if (rate === null) throw over();
    const { parts, price } = this.reckon(read, input, rate);
    if (toAmount(price.amount) !== input.dollars) throw over();
    const agreed: Agreed = { code, shop: known.name, currency: read.currency, parts, rate, price };
    await sql`INSERT INTO abroad_payments (id, owner, code, once) VALUES (${id}, ${who.id}, ${code}, ${read.once}) ON CONFLICT (id) DO NOTHING`;
    await offer(this.app, {
      ...{ id, userId: who.id, way: WAY[read.currency], payee: known.name, title: `${read.currency} ${plain(totalOf(parts))}` },
      ...{ partner: this.partner.address, amount: toAmount(price.amount), ours: toAmount(price.ours) },
      ...{ agreed: agreedText(agreed), signWithin: SIGN_SECONDS },
    });
    return { id };
  }
  readonly codes = () => ({ codes: [...this.partner.samples()] });

  /** One round: whoever's dollars are held is paid for, and the partner's word is handed on. Both can be said again, and count once. */
  async look(): Promise<void> {
    const { app } = this;
    // Whoever waited longest since the last try comes first, so that payments nobody answers for never keep the others waiting. Without a word, one that is
    // past its time for asking isn't begun any more (`askBefore` in spends.ts). What was begun is asked about for as long as a word counts.
    const rows = await app.sql<{ id: string; word: 'made' | 'not_made' | null; word_signature: Hex | null; ordered_at: Date | null }[]>`
      UPDATE abroad_payments SET asked_at = clock_timestamp() WHERE id IN (
        SELECT a.id FROM abroad_payments a JOIN spends s ON s.id = a.id
        WHERE s.seen = 'held' AND s.said IS NULL AND s.outcome IS NULL
          AND (a.word IS NOT NULL OR s.until - CASE WHEN a.ordered_at IS NULL THEN ceil(s.open_for / 3.0) ELSE 0 END > ${Math.floor(Date.now() / 1000)})
          AND (a.asked_at IS NULL OR a.asked_at < clock_timestamp() - ${AGAIN_MS} * interval '1 millisecond')
        ORDER BY COALESCE(a.asked_at, a.created_at), a.id LIMIT ${AT_ONCE} FOR UPDATE OF a SKIP LOCKED)
      RETURNING id, word, word_signature, ordered_at`;
    await Promise.all(
      rows.map(async ({ id, word, word_signature: signature, ordered_at }) => {
        try {
          const its = word !== null && signature !== null ? { word, signature } : await this.ask(id, ordered_at !== null);
          if (its !== null) await said(app, { id, said: its.word, signature: its.signature });
        } catch (err) {
          app.log.warn({ err: messageOf(err) }, 'a shop abroad isn’t settled yet');
        }
      }),
    );
  }
  /** Null: it isn't certain yet that the dollars are held, it is too late for the partner's word to count, or their account was paused before the partner heard of it. */
  private async ask(id: string, wasTold: boolean): Promise<{ word: 'made' | 'not_made'; signature: Hex } | null> {
    const { app } = this;
    const { spend, askBefore } = await seen(app, { id });
    const row = await spendById(app.sql, id);
    if (spend.state !== 'held' || askBefore === null || !isFixed(row)) return null;
    const at = { chainId: app.network.at.chainId, pay: app.network.pay };
    const order: Order = { id, at, terms: spendTermsOf(row), agreed: row.agreed, before: Date.parse(askBefore) };
    const its = await tellOnce(app, {
      ...{ row, before: order.before, wasTold },
      tells: async () => void (await app.sql`UPDATE abroad_payments SET ordered_at = now() WHERE id = ${id} AND ordered_at IS NULL`),
      ...{ found: () => inTime(this.partner.found(order)), tell: () => inTime(this.partner.pay(order)) },
    });
    if (its === null) return null;
    const { made, signature } = its;
    const word = made ? 'made' : 'not_made';
    await app.sql`UPDATE abroad_payments SET word = ${word}, word_signature = ${signature} WHERE id = ${id} AND word IS NULL`;
    return { word, signature };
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
        this.app.log.warn({ err: messageOf(err) }, 'payments abroad could not be read');
        await sleep(200);
      }
      await this.app.nextRound(this.app.settings.PERSONAL_PAY_POLL_MS);
    }
  }
}
