import { randomUUID } from 'node:crypto';
import { isRecord } from '@intafaced/contracts/guards';
import type { Dice } from '@intafaced/pretend-chain';
import { backOf } from './allowance.js';
import { centsOf, dollars, type GivenBack, type Payee, type Sale, type Somebody, type Wire } from './people.js';
import { Story } from './story.js';
import type { Answer } from './town.js';
import { at } from './wires.js';

type Row = Readonly<Record<string, unknown>>;
const rowsOf = (value: unknown): readonly Row[] => (Array.isArray(value) ? value.filter(isRecord) : []);
/** What a dollar is at the pretend partner. It says so itself with each price, and the book here takes nobody's word for it. */
const RUPIAH = 18_522n;
/** A till shows the newest hundred. */
const SHOWN = 100;
const MINUTE = 60_000;
const DAY = 86_400_000;
/** What a shop can still give back. After a week it can't. */
const WEEK = 7 * DAY;
/** The bank goes on with these by itself. */
const ENDS: readonly (string | null)[] = ['arrived', 'cancelled', 'refused', 'returned', 'stopped'];

/** What a shop's owner has closed so far, by this book. */
interface Counter {
  readonly sales: Sale[];
  /** Bills and refunds that are on a closed day. */
  readonly closed: Set<string>;
  days: number;
}

/**
 * The shops of a town. Each has an owner with an account, bills in whole rupiah, and a code for each of them that is paid once. Its rupiah lie at the partner.
 * Whoever pays does it from dollars. Both sides have a book, and so has the partner: every bill has to be in all three, once and with the same figures.
 */
export class Shops {
  private readonly counters = new Map<Somebody, Counter>();
  /** Bills of which money went back to somebody who can't look just now. */
  private readonly unseen = new Set<Sale>();
  constructor(
    private readonly story: Story,
    readonly owners: readonly Somebody[],
  ) {
    for (const owner of owners) this.counters.set(owner, { sales: [], closed: new Set(), days: 0 });
  }
  private of(owner: Somebody): Counter {
    const one = this.counters.get(owner);
    if (one === undefined) throw new Error(`${owner.name} has no shop`);
    return one;
  }
  get sales(): readonly Sale[] {
    return [...this.counters.values()].flatMap((one) => one.sales);
  }
  paidBy = (sale: Sale): readonly Wire[] => sale.payers.filter((one) => one.stage === 'arrived');

  /** Opens it under a name of its own. Asked again after a lost answer, it is the same shop. */
  async opens(owner: Somebody): Promise<boolean> {
    const said = await this.story.app(owner, 'bankPay.tillShop', { name: `Toko ${owner.name}`, city: 'Ubud' });
    return said?.status === 200;
  }
  /** Writes a bill and shows its code. */
  async sells(owner: Somebody, minor: bigint, tries = 3): Promise<Sale> {
    const sale: Sale = {
      id: randomUUID(),
      seller: owner,
      minor,
      code: null,
      payers: [],
      backs: [],
      wantsOff: false,
      receipt: null,
      isBack: true,
    };
    this.of(owner).sales.push(sale);
    for (let n = 0; n < tries && sale.code === null; n++) {
      const said = await this.story.app(owner, 'bankPay.till', { id: sale.id, minor: minor.toString(), what: 'Breakfast' });
      const code = at(said?.data, 'code');
      if (typeof code === 'string') sale.code = code;
    }
    return sale;
  }
  /** They scan the code and read what it costs. Null: they don't pay it, or nobody could say. */
  async scans(who: Somebody, sale: Sale): Promise<Wire | null> {
    const isHome = who.isHome && this.story.at.wallets?.pay !== null;
    const { story } = this;
    if (sale.code === null) return null;
    const read = await story.app(who, 'bankPay.shop', { code: sale.code });
    const shop = at(read?.data, 'shop');
    const id = at(shop, 'payee');
    if (typeof id !== 'string') return null;
    if (at(shop, 'minor') !== sale.minor.toString())
      story.wrong('4 as it is', `a bill of ${sale.minor} rupiah is read as ${String(at(shop, 'minor'))}`, sale.id);
    const said = await story.app(who, 'bankPay.quote', { payee: id, minor: sale.minor.toString(), shopCode: sale.code, reads: true });
    const debit = at(said?.data, 'debit');
    if (typeof debit !== 'string' || at(said?.data, 'preview', 'notNow') === true) return null;
    const cents = BigInt(debit);
    const least = (sale.minor * 100n + RUPIAH - 1n) / RUPIAH;
    if (cents < least || (cents > least && cents * RUPIAH > sale.minor * 102n))
      story.wrong('4 as it is', `${sale.minor} rupiah cost ${dollars(cents)}, and ${dollars(least)} with two percent is the most`, sale.id);
    const payee: Payee = { id, token: 'us', currency: 'IDR' };
    const now = Date.now();
    const wire: Wire = {
      id: randomUUID(),
      name: `the bill ${this.of(sale.seller).sales.indexOf(sale)} of ${sale.seller.name}, paid by ${who.name}`,
      owner: who,
      payee,
      minor: sale.minor,
      cents,
      label: null,
      firstMs: now,
      isNow: true,
      asked: now,
      stage: null,
      wasOut: null,
      wasGone: null,
      wantsOff: false,
      flying: 0,
      sale,
      // Whoever has their dollars at home pays from there.
      ...(isHome ? { from: 'wallet' as const } : {}),
    };
    sale.payers.push(wire);
    who.wires.push(wire);
    return wire;
  }
  /** The yes. Pressed again, it is the same payment. */
  async pays(wire: Wire, isFirst = true): Promise<void> {
    const { story } = this;
    const { owner, sale } = wire;
    const from = Date.now();
    wire.flying++;
    const asks = (): Promise<Answer | null> =>
      story.app(owner, 'bankPay.schedule', {
        id: wire.id,
        payee: wire.payee.id,
        minor: wire.minor.toString(),
        currency: 'IDR',
        debit: wire.cents.toString(),
        fee: '0',
        cadence: 'once',
        times: '1',
        source: 'new',
        firstMs: 'now',
        shopCode: sale?.code,
        ...(wire.from === undefined ? {} : { from: wire.from }),
      });
    let said = await asks();
    // Nothing of it has left by that: their wallet signs next, and then the shop's side goes on.
    if (wire.from === 'wallet' && at(said?.data, 'stage') === 'waiting') {
      await this.signs(wire);
      said = await asks();
    }
    wire.flying--;
    const stage = at(said?.data, 'stage');
    if (isFirst && stage === 'arrived' && owner.isShut(from, Date.now()))
      story.wrong('3 shut', `${wire.name} went while the account was shut`, wire.id);
    if (typeof stage === 'string') story.hearsWire(wire, stage);
    else if (isFirst && Story.took(said) === false) wire.stage = 'refused';
  }
  /** Their wallet shows what it is asked for, and they sign it. Now and then they press twice. */
  private async signs(wire: Wire): Promise<void> {
    const { story } = this;
    const { wallets } = story.at;
    if (wallets === null) return;
    const from = Date.now();
    const one = (): Promise<string | null> => wallets.signs(wire.owner, wire.id);
    const all = await Promise.all(!story.calm && story.dice.chance(0.1) ? [one(), one()] : [one()]);
    story.calls += all.length;
    story.say(
      `${wire.owner.name} signs for ${wire.name} (${dollars(wire.cents)}): ${all.map((said) => said ?? 'no answer').join(' and ')}`,
    );
    if (all.some((said) => ['sending', 'held', 'paid'].includes(said ?? '')) && wire.owner.isShut(from, Date.now()))
      story.wrong('3 shut', `${wire.name} was signed while the account was shut`, `signed ${wire.id}`);
  }
  /** Somebody buys something. Now and then they press twice, hold two phones, or a friend pays the same bill at that moment. */
  async buys(who: Somebody, owner: Somebody, { minor, dice, friend }: { minor: bigint; dice: Dice; friend: Somebody }): Promise<void> {
    const sale = await this.sells(owner, minor);
    const first = await this.scans(who, sale);
    if (first === null) return;
    const way = dice.byWeight(
      [
        ['once', 14],
        ['twice', 2],
        ['two phones', 1],
        ['a friend too', 1],
        ['called off', 1],
      ] as const,
      ([, weight]) => weight,
    )[0];
    const second = way === 'two phones' ? await this.scans(who, sale) : way === 'a friend too' ? await this.scans(friend, sale) : null;
    await Promise.all([
      this.pays(first),
      ...(way === 'twice' ? [this.pays(first, false)] : []),
      ...(second === null ? [] : [this.pays(second)]),
      ...(way === 'called off' ? [this.callsOff(sale)] : []),
    ]);
    // Whoever got no answer looks at their phone and presses once more.
    if (first.stage === null && dice.chance(0.6)) await this.pays(first, false);
  }
  async callsOff(sale: Sale): Promise<void> {
    sale.wantsOff = true;
    await this.story.app(sale.seller, 'bankPay.tillVoid', { id: sale.id });
  }
  /** The shop gives some of it back, or all of it. */
  async givesBack(sale: Sale, minor: bigint, again?: GivenBack): Promise<void> {
    const { story } = this;
    const one: GivenBack = again ?? { id: randomUUID(), minor, took: null };
    const isMore =
      again === undefined && sale.backs.reduce((sum, other) => (other.took === true ? sum + other.minor : sum), 0n) + minor > sale.minor;
    if (again === undefined) sale.backs.push(one);
    sale.isBack = false;
    const said = await story.app(sale.seller, 'bankPay.tillRefund', { id: one.id, sale: sale.id, minor: one.minor.toString() });
    if (said?.status === 200 && isMore) story.wrong('2 once', `a shop gave back more than a bill of ${sale.minor} rupiah was`, sale.id);
    if (said?.status === 200) one.took = at(said.data, 'state') !== 'refused';
    else if (again === undefined && Story.took(said) === false) one.took = false;
  }
  /** Something that was paid in the last week, so that it can go back. */
  recent(owner: Somebody): readonly Sale[] {
    return this.of(owner).sales.filter((one) => this.paidBy(one).some((wire) => Date.now() - wire.asked < WEEK - MINUTE));
  }

  // ---- in the evening, when nothing goes wrong any more
  /** Each bill that somebody wanted to pay comes to its end. */
  async ends(who: Somebody): Promise<void> {
    const { story } = this;
    const isOver = (): boolean => who.wires.every((one) => one.sale === undefined || ENDS.includes(one.stage));
    await story.listsWires(who);
    if (isOver() || who.isShut(Date.now(), Date.now())) return;
    for (const one of who.wires) if (one.from === 'wallet' && !ENDS.includes(one.stage)) await this.pays(one, false);
    // What nobody signed in time, or had no money for, is called off two minutes after it was asked for.
    await story.stays(`a bill at a shop of ${who.name} comes to no end`, async () => (await story.listsWires(who), isOver()), 200_000);
  }
  /** What the owner reads of every bill, held against who paid it. Then they close the day. */
  async closes(owner: Somebody): Promise<{ readonly gross: bigint; readonly held: bigint } | null> {
    const { story } = this;
    const mine = this.of(owner);
    if (owner.isShut(Date.now(), Date.now())) return null;
    const heard: { sales: Answer | null; closed: Answer | null } = { sales: null, closed: null };
    const isRead = await story.stays(
      `${owner.name} can't read what came into the shop`,
      async () => {
        heard.sales = await story.at.app(owner.id, 'bankPay.tillSales', { reads: true });
        return heard.sales?.status === 200 && at(heard.sales.data, 'checked') === true;
      },
      30_000,
    );
    const data = heard.sales?.data;
    if (!isRead) return null;
    const rows = rowsOf(at(data, 'sales'));
    for (const row of rows) {
      const wire = mine.sales.find((one) => one.id === row['id'])?.payers.find((one) => one.id === row['receipt']);
      if (wire === undefined || ENDS.includes(wire.stage)) continue;
      await story.listsWires(wire.owner);
      // Whoever lost their phone today can't look. The shop has the money all the same, and their own list has to say so when they are back.
      if (!ENDS.includes(wire.stage) && wire.owner.isShut(Date.now(), Date.now())) story.hearsWire(wire, 'arrived');
    }
    for (const row of rows) this.reads(owner, row);
    for (const sale of rows.length < SHOWN ? mine.sales : [])
      if (sale.code !== null && !rows.some((row) => row['id'] === sale.id))
        story.wrong('4 as it is', `a bill of ${sale.minor} rupiah isn't in the list of ${owner.name}`, sale.id);
    for (const sale of mine.sales) for (const back of sale.backs) if (back.took === null) await this.givesBack(sale, back.minor, back);
    await this.comesBack(mine.sales);
    const given = (sale: Sale): bigint => sale.backs.reduce((sum, one) => (one.took === true ? sum + one.minor : sum), 0n);
    const came = mine.sales.filter((one) => this.paidBy(one).length > 0);
    const held = came.reduce((sum, one) => sum + one.minor - given(one), 0n);
    const sales = came.filter((one) => !mine.closed.has(one.id));
    const backs = came.flatMap((one) => one.backs).filter((one) => one.took === true && !mine.closed.has(one.id));
    const gross = sales.reduce((sum, one) => sum + one.minor, 0n);
    const back = backs.reduce((sum, one) => sum + one.minor, 0n);
    const id = randomUUID();
    const nothing = sales.length === 0 && backs.length === 0;
    await story.stays(
      `${owner.name} can't close the day`,
      async () => {
        const closed = await story.at.app(owner.id, 'bankPay.tillClose', { id });
        heard.closed = closed;
        return closed?.status === 200 || (nothing && closed?.status !== undefined && closed.status < 500);
      },
      45_000,
    );
    const book = heard.closed?.status === 200 ? heard.closed.data : null;
    if (nothing || book === null || book === undefined) return { gross, held };
    const [day] = rowsOf(at(book, 'days'));
    mine.days++;
    for (const one of [...sales, ...backs]) mine.closed.add(one.id);
    const says = [day?.['no'], day?.['sales'], day?.['gross'], day?.['back'], day?.['fee'], at(book, 'held')].map(String).join(' ');
    const is = [mine.days, sales.length, gross, back, 0, held].join(' ');
    if (says !== is)
      story.wrong(
        '1 every cent',
        `${owner.name} closes day, bills, rupiah, back, fee, held with ${says}, and it was ${is}`,
        `close ${owner.name} ${mine.days}`,
      );
    if (rowsOf(at(book, 'gaps')).length > 0)
      story.wrong('1 every cent', `a closed day of ${owner.name} has something unexplained`, `gaps ${owner.name} ${mine.days}`);
    return { gross, held };
  }
  private reads(owner: Somebody, row: Row): void {
    const { story } = this;
    const sale = this.of(owner).sales.find((one) => one.id === row['id']);
    if (sale === undefined) return story.wrong('5 private', `${owner.name} reads a bill of another shop`, String(row['id']));
    const paid = this.paidBy(sale);
    const receipt = typeof row['receipt'] === 'string' ? row['receipt'] : null;
    const what = `a bill of ${sale.minor} rupiah at ${owner.name}`;
    if (row['minor'] !== sale.minor.toString()) story.wrong('4 as it is', `${what} is shown as ${String(row['minor'])}`, sale.id);
    if (paid.length > 1) story.wrong('2 once', `${what} was paid by ${paid.length}`, sale.id);
    // Somebody whose account is shut can't look, so what became of theirs isn't known here yet.
    const isOpen = sale.payers.some((one) => !ENDS.includes(one.stage));
    if (!isOpen && receipt !== (paid[0]?.id ?? null))
      story.wrong(
        '4 as it is',
        `${what} is ${receipt === null ? 'open' : 'paid'} for the shop, and ${paid.length === 0 ? 'nobody' : paid[0]?.owner.name} paid it`,
        sale.id,
      );
    if (sale.receipt !== null && receipt !== sale.receipt)
      story.wrong('4 as it is', `${what} had another receipt before`, `receipt ${sale.id}`);
    if (row['closed'] === true && receipt !== null) story.wrong('4 as it is', `${what} is called off, and paid`, `void ${sale.id}`);
    sale.receipt = receipt;
    for (const back of sale.backs) {
      const shown = rowsOf(row['refunds']).find((one) => one['id'] === back.id);
      if (shown === undefined && back.took === true) story.wrong('4 as it is', `what ${owner.name} gave back isn't in the list`, back.id);
      if (shown !== undefined) back.took = shown['state'] !== 'refused';
    }
  }
  /** At the end everybody can look again, so nobody is waited for any longer: all that shops ever gave back has to be there. */
  async allBack(): Promise<void> {
    await this.comesBack([...new Set([...this.unseen, ...this.sales])]);
    for (const sale of this.unseen) this.story.wrong('6 settles', `nobody could see whether ${sale.minor} rupiah came back`, sale.id);
  }
  /** Whatever a shop gave back is where the payer paid from, to the cent. */
  private async comesBack(sales: readonly Sale[]): Promise<void> {
    const { story } = this;
    for (const sale of sales) {
      const [wire] = this.paidBy(sale);
      if (sale.isBack || sale.backs.length === 0 || wire === undefined) continue;
      const taken = sale.backs.filter((one) => one.took === true);
      const due = backOf(
        wire,
        taken.reduce((sum, one) => sum + one.minor, 0n),
      );
      // Only the payer can see it, and whoever lost their phone today can't look. It stays owed until somebody has.
      if (wire.owner.isShut(Date.now(), Date.now())) {
        this.unseen.add(sale);
        continue;
      }
      this.unseen.delete(sale);
      // Each has a minute. To a wallet they go one after the other: the next one of a payment leaves when the last is there for good.
      const isThere = await story.stays(
        `${dollars(due)} of ${wire.name} don't come back`,
        async () => (await story.listsWires(wire.owner), wire.backCents === due),
        60_000 * (wire.from === 'wallet' ? Math.max(1, taken.length) : 1),
      );
      if (!isThere) continue;
      sale.isBack = true;
      story.say(`${dollars(due)} of ${wire.name} came back, in ${taken.length}`);
    }
  }
  /** The partner's own list: every payment that left somebody, once, and nothing else. */
  async partner(): Promise<void> {
    const { story } = this;
    const shown: { rows: readonly Row[] | null } = { rows: null };
    await story.stays('the other bank shows no statement', async () => (shown.rows = await story.at.statement()) !== null, 20_000);
    const wires = new Map(story.people.flatMap((one) => one.wires).map((one) => [one.id, one]));
    const seen = new Map<string, string>();
    for (const row of shown.rows ?? []) {
      const ref = String(row['ref']);
      const wire = wires.get(ref);
      if (seen.has(ref)) story.wrong('2 once', `the other bank has ${wire?.name ?? 'something'} twice`, ref);
      seen.set(ref, String(row['state']));
      if (wire === undefined) story.wrong('2 once', 'the other bank has a payment that nobody asked for', ref);
      else if (row['minor'] !== wire.minor.toString() || row['debit'] !== (wire.cents - (wire.ours ?? 0n)).toString())
        story.wrong(
          '1 every cent',
          `${wire.name} costs ${String(row['debit'])} for ${String(row['minor'])} at the other bank`,
          `rail ${ref}`,
        );
      if (wire?.sale !== undefined && ENDS.includes(wire.stage) && (wire.stage === 'arrived') !== (row['state'] === 'arrived'))
        story.wrong('4 as it is', `${wire.name} is ${wire.stage}, and ${String(row['state'])} at the other bank`, `state ${ref}`);
    }
    for (const wire of wires.values())
      if (wire.sale !== undefined && wire.stage === 'arrived' && !seen.has(wire.id))
        story.wrong('4 as it is', `${wire.name} is paid, and the other bank never got it`, `never ${wire.id}`);
  }
  /** Our own part of each bill is in our one ledger, once, and what went back of it too. */
  async ours(): Promise<void> {
    const { story } = this;
    const { books } = story.at;
    for (const text of books.wrong) story.wrong('2 once', text, text);
    const paid = this.sales.flatMap((sale) => this.paidBy(sale));
    // Of what came straight out of a wallet ours waits in the contract, and isn't booked before nothing of it can go back.
    const due = new Map(
      paid.filter((one) => one.from === undefined && (one.ours ?? 0n) > 0n).map((one) => [`partnerShareEarn:${one.id}`, one.ours ?? 0n]),
    );
    await story.stays(
      'our part of a bill is missing in the ledger',
      async () => [...due.keys()].every((key) => books.booked.has(key)),
      60_000,
    );
    let [earned, back] = [0n, 0n];
    for (const [key, { recipe, amount }] of books.booked) {
      if (recipe === 'partnerShareReturn') back += centsOf(amount);
      if (recipe !== 'partnerShareEarn') continue;
      earned += centsOf(amount);
      if (due.get(key) !== centsOf(amount))
        story.wrong('1 every cent', `our part is booked as ${amount}, and the payer reads ${dollars(due.get(key) ?? 0n)}`, key);
    }
    if (back > earned) story.wrong('1 every cent', `of our ${dollars(earned)} ${dollars(back)} went back`, 'ours back');
  }
}
