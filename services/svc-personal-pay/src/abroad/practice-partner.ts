import { createHmac } from 'node:crypto';
import { readAgreed, wrongIn, type Abroad, type RateQuote } from '@intafaced/rail-kit';
import { notPaidTypedData, paidTypedData, purposeOf, spendId } from '@intafaced/personal-pay-vault';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Hex } from 'viem';
import { transact, type Sql } from '../db.js';
import { samples, shopOf } from './practice-shops.js';
import type { KnownShop, Order, Partner, RateSource, Sample, Word } from './partner.js';

/** They honour what somebody agreed to for so long after the rate was taken. */
const HONOURED_MS = 10 * 60_000;
interface Row {
  readonly made: boolean;
  readonly told: boolean;
}

/**
 * A made-up licensed partner for practice, with a book of their own (`practice_partner`). They hold no shop's money and pay nobody: what they do is
 * everything a real one has to do before and after that. They read the code themselves, work out the payment's number from its terms, and sign one word.
 */
export class PracticePartner implements Partner {
  private readonly account: PrivateKeyAccount;
  constructor(
    private readonly sql: Sql,
    /** Whether the dollars of this payment wait for them, as they see it on the network themselves. */
    private readonly waits: (id: Hex) => Promise<boolean>,
    secret: string,
    private readonly now: () => number = Date.now,
  ) {
    this.account = privateKeyToAccount(`0x${createHmac('sha256', secret).update('intafaced practice partner 1').digest('hex')}`);
  }
  get address() {
    return this.account.address;
  }
  readonly samples = (): readonly Sample[] => samples();

  async shop(code: string): Promise<KnownShop | null> {
    const known = shopOf(code, this.now());
    if (known === null) return null;
    const { name, city } = known.shop;
    return { name, city, taken: known.once && (await this.isTaken(this.sql, code)), closed: false };
  }
  private async isTaken(sql: Pick<Sql, 'unsafe'>, code: string): Promise<boolean> {
    return (await sql.unsafe('SELECT 1 FROM practice_partner WHERE code = $1 AND made', [code])).length > 0;
  }

  async pay({ id: payment, at, terms, agreed, before }: Order): Promise<Word> {
    const id = spendId(at, terms);
    const silent = { now: false };
    const made = await transact(this.sql, async (tx) => {
      // One at a time for one code: two people with the same bill wait for each other here.
      await tx`SELECT pg_advisory_xact_lock(hashtext(${agreed.slice(0, 2_000)})), pg_advisory_xact_lock(hashtext('practice_partner'))`;
      const [was] = await tx<Row[]>`SELECT made, told FROM practice_partner WHERE id = ${id}`;
      if (was) {
        await tx`UPDATE practice_partner SET told = true WHERE id = ${id}`;
        return was.made;
      }
      if (this.now() >= before) throw new Error('too late to pay a shop for this');
      if (!(await this.waits(id))) throw new Error('the dollars of this payment don’t wait here');
      const known = this.payable({ id: payment, terms, agreed });
      const pays = known !== null && !known.shop.fails && !(known.once && (await this.isTaken(tx, known.code)));
      silent.now = pays && known.shop.silent === true;
      await tx`
        INSERT INTO practice_partner (id, code, made, told) VALUES (${id}, ${known?.code ?? ''}, ${pays}, ${!silent.now})`;
      return pays;
    });
    if (silent.now) throw new Error('the answer got lost');
    return this.word(at, id, made);
  }
  async found({ at, terms }: Order): Promise<Word | null> {
    const id = spendId(at, terms);
    const [was] = await this.sql<Row[]>`SELECT made FROM practice_partner WHERE id = ${id}`;
    return was ? this.word(at, id, was.made) : null;
  }
  async end({ at, terms, agreed }: Order): Promise<Word> {
    const id = spendId(at, terms);
    const made = await transact(this.sql, async (tx) => {
      // The same locks as in `pay`, so one of the two comes first and the other one finds it.
      await tx`SELECT pg_advisory_xact_lock(hashtext(${agreed.slice(0, 2_000)})), pg_advisory_xact_lock(hashtext('practice_partner'))`;
      const [was] = await tx<Row[]>`SELECT made, told FROM practice_partner WHERE id = ${id}`;
      if (!was) await tx`INSERT INTO practice_partner (id, code, made, told) VALUES (${id}, '', false, true)`;
      return was?.made ?? false;
    });
    return this.word(at, id, made);
  }
  private async word(at: Order['at'], id: Hex, made: boolean): Promise<Word> {
    const { domain, types, primaryType, message } = made ? paidTypedData(at, id) : notPaidTypedData(at, id);
    return { made, signature: await this.account.signTypedData({ domain, types, primaryType, message }) };
  }
  /** Null: something in it doesn't follow from the code that was scanned. */
  private payable({ id, terms, agreed }: Pick<Order, 'id' | 'terms' | 'agreed'>) {
    const all = readAgreed(agreed);
    const now = this.now();
    if (all === null || terms.partner.toLowerCase() !== this.address.toLowerCase() || purposeOf(id, agreed) !== terms.purpose) return null;
    if (terms.amount !== all.price.amount || terms.ours !== all.price.ours || wrongIn(all, now) !== null) return null;
    if (now - all.rate.at > HONOURED_MS) return null;
    const known = shopOf(all.code, now);
    return known && known.shop.name === all.shop && known.shop.currency === all.currency ? { ...known, code: all.code } : null;
  }
}

/** So many of each for a dollar. Made up, near what they were at the end of 2026. */
const A_DOLLAR_BUYS: Readonly<Record<Abroad, string>> = {
  SGD: '1290000',
  THB: '31500000',
  MYR: '4050000',
  BRL: '5400000',
  INR: '89900000',
};
/** Two sources for practice. Each makes its own up, a tenth of a percent from the other, and says that it did so now. */
export const practiceRates = (now: () => number = Date.now): readonly RateSource[] =>
  (['first', 'second'] as const).map((id) => ({
    id,
    read: (currency): Promise<RateQuote> => {
      const base = BigInt(A_DOLLAR_BUYS[currency]) * 10n ** 12n;
      return Promise.resolve({
        source: id,
        origin: `made up by the ${id}`,
        perDollar: id === 'first' ? base : (base * 1_001n) / 1_000n,
        at: now(),
      });
    },
  }));
