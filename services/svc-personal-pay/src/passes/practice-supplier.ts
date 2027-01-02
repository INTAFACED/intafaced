import { createHmac } from 'node:crypto';
import { passesFor, readAgreedPass } from '@intafaced/rail-kit';
import { notPaidTypedData, paidTypedData, purposeOf, spendId } from '@intafaced/personal-pay-vault';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Hex } from 'viem';
import type { Order } from '../abroad/partner.js';
import { transact, type Sql } from '../db.js';
import type { Made, PassShopSold, Supplier } from './supplier.js';

interface PracticeShop extends PassShopSold {
  /** It has none left, so the dollars come back. */
  readonly none?: true;
  /** `once`: the first answer gets lost. `always`: it makes the pass and never says so. */
  readonly silent?: 'once' | 'always';
}
/** Made-up shops. No till of theirs exists, and no code of theirs can be one of a real shop's. */
export const PRACTICE_SHOPS: readonly PracticeShop[] = [
  { id: 'station-books', name: 'Station Books', about: 'Any amount from $5', sells: { min: 500n, max: 20_000n, step: 1n } },
  {
    id: 'grocer-one',
    name: 'Grocer One',
    about: '$10, $25, $50 or $100',
    sells: { min: 1_000n, max: 10_000n, amounts: [1_000n, 2_500n, 5_000n, 10_000n] },
  },
  { id: 'coffee-two', name: 'Coffee Two', about: 'Whole dollars from $5', sells: { min: 500n, max: 10_000n, step: 100n } },
  {
    id: 'outdoor-three',
    name: 'Outdoor Three',
    about: 'Steps of $5. Its first answer gets lost, and it is one pass',
    sells: { min: 1_000n, max: 50_000n, step: 500n },
    silent: 'once',
  },
  {
    id: 'paper-four',
    name: 'Paper Four',
    about: 'Has none left, so your money comes back',
    sells: { min: 500n, max: 10_000n, step: 1n },
    none: true,
  },
  {
    id: 'cinema-five',
    name: 'Cinema Five',
    about: 'Never answers, so your money comes back after a day',
    sells: { min: 500n, max: 10_000n, step: 1n },
    silent: 'always',
  },
];
interface Row {
  readonly made: boolean;
}

/**
 * A made-up supplier for practice, with a book of its own (`practice_supplier`). Its codes open no till. What it does is everything a real one has to do before
 * and after that: it works the payment's number out from its terms, looks whether the dollars wait, makes one pass, and signs one word.
 */
export class PracticeSupplier implements Supplier {
  private readonly account: PrivateKeyAccount;
  constructor(
    private readonly sql: Sql,
    /** Whether the dollars of this payment wait for them, as they see it on the network themselves. */
    private readonly waits: (id: Hex) => Promise<boolean>,
    private readonly secret: string,
    private readonly now: () => number = Date.now,
  ) {
    this.account = privateKeyToAccount(`0x${createHmac('sha256', secret).update('intafaced practice pass supplier 1').digest('hex')}`);
  }
  get address() {
    return this.account.address;
  }
  readonly shops = (): readonly PassShopSold[] => PRACTICE_SHOPS.map(({ id, name, about, sells }) => ({ id, name, about, sells }));

  async make({ id: payment, at, terms, agreed, before }: Order): Promise<Made> {
    const id = spendId(at, terms);
    const shop = this.sold({ id: payment, terms, agreed });
    const { isNew, made } = await transact(this.sql, async (tx) => {
      // One at a time for one payment.
      await tx`SELECT pg_advisory_xact_lock(hashtext('practice_supplier'), hashtext(${id}))`;
      const [was] = await tx<Row[]>`SELECT made FROM practice_supplier WHERE id = ${id}`;
      if (was) return { isNew: false, made: was.made };
      if (this.now() >= before) throw new Error('too late to make a pass for this');
      if (!(await this.waits(id))) throw new Error('the dollars of this payment don’t wait here');
      const makes = shop !== null && !shop.none;
      await tx`INSERT INTO practice_supplier (id, shop, made) VALUES (${id}, ${shop?.id ?? ''}, ${makes})`;
      return { isNew: true, made: makes };
    });
    if (shop?.silent === 'always' || (shop?.silent === 'once' && isNew)) throw new Error('the answer got lost');
    return this.word(at, id, made);
  }
  async found({ id: payment, at, terms, agreed }: Order): Promise<Made | null> {
    const id = spendId(at, terms);
    const [was] = await this.sql<Row[]>`SELECT made FROM practice_supplier WHERE id = ${id}`;
    if (!was) return null;
    if (this.sold({ id: payment, terms, agreed })?.silent === 'always') throw new Error('the answer got lost');
    return this.word(at, id, was.made);
  }
  async end(order: Order): Promise<Made> {
    const id = spendId(order.at, order.terms);
    await transact(this.sql, async (tx) => {
      // The same lock as in `make`, so one of the two comes first and the other one finds it.
      await tx`SELECT pg_advisory_xact_lock(hashtext('practice_supplier'), hashtext(${id}))`;
      await tx`INSERT INTO practice_supplier (id, shop, made) VALUES (${id}, '', false) ON CONFLICT (id) DO NOTHING`;
    });
    const its = await this.found(order);
    if (its === null) throw new Error('what was just written down isn’t there');
    return its;
  }
  private async word(at: Order['at'], id: Hex, made: boolean): Promise<Made> {
    const { domain, types, primaryType, message } = made ? paidTypedData(at, id) : notPaidTypedData(at, id);
    const signature = await this.account.signTypedData({ domain, types, primaryType, message });
    return made ? { made, code: this.codeOf(id), signature } : { made, signature };
  }
  /** Follows from the payment, so the same one always has the same code and the book needn't hold it. */
  private codeOf(id: Hex): string {
    const digest = createHmac('sha256', this.secret).update(`intafaced practice pass code 1 ${id}`).digest();
    return `SIM${String(digest.readBigUInt64BE() % 10n ** 16n).padStart(16, '0')}`;
  }
  /** Null: something in it doesn't follow from what they sell. */
  private sold({ id, terms, agreed }: Pick<Order, 'id' | 'terms' | 'agreed'>): PracticeShop | null {
    const all = readAgreedPass(agreed);
    if (all === null || terms.partner.toLowerCase() !== this.address.toLowerCase() || purposeOf(id, agreed) !== terms.purpose) return null;
    if (terms.amount !== all.face * 10_000n || terms.ours !== 0n) return null;
    const shop = PRACTICE_SHOPS.find((one) => one.id === all.shop);
    return shop && shop.name === all.name && passesFor(shop.sells, all.price).some(({ face }) => face === all.face) ? shop : null;
  }
}
