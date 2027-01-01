import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { messageOf } from '@intafaced/feature-kit';
import { Dice } from '@intafaced/pretend-chain';
import postgres from 'postgres';
import { A_DAY, GONE } from './allowance.js';
import { settles, type BankDay, type BankDayOptions } from './day.js';
import { amountOf, Look, OURS } from './look.js';
import { dollars, strangers, type Card, type Somebody } from './people.js';
import { Paydays } from './paydays.js';
import { Shops } from './shops.js';
import { DAY_MS, fewest, pause, Story } from './story.js';
import { BankTown } from './town.js';
import { Clock } from './year.js';

export interface MonthOptions extends BankDayOptions {
  readonly people: number;
  readonly shops: number;
  readonly days: number;
  /** So many people act at the same moment. */
  readonly busy: number;
  /** What every process of this town reads the time from (libfaketime). */
  readonly clock: string;
  /** What each evening came to, as soon as it did. */
  readonly evening?: (one: Evening) => void;
}
/** The books of one evening, in cents. */
export interface Evening {
  readonly day: number;
  readonly date: string;
  readonly weather: string;
  /** What lies free in Spending, everybody together. */
  readonly have: string;
  /** What is set aside: for shops that haven't taken it yet, for bills to come, and on its way. */
  readonly waits: string;
  /** What has left everybody and lies with those who were paid. */
  readonly paid: string;
  /** All that ever came in. The three before it are as much. */
  readonly came: string;
  /** Whole rupiah that lie with the shops by their own books. */
  readonly rupiah: string;
  /** So far, by what they were. */
  readonly payments: Readonly<Record<string, number>>;
  readonly faults: number;
  readonly starts: number;
  /** New today. */
  readonly wrong: number;
  readonly ms: number;
}
export interface Month extends BankDay {
  readonly evenings: readonly Evening[];
}

const own = new AsyncLocalStorage<Dice>();
/** Everybody has dice of their own, and so has each hour of the town: what one of them does never depends on how fast another is. */
class TownDice extends Dice {
  override next = (): number => (own.getStore() ?? this.rest).next();
  private readonly rest: Dice;
  constructor(seed: string) {
    super(seed);
    this.rest = new Dice(`${seed} rest`);
  }
}
/** So many at once, and nobody waits for the slowest. */
async function each<T>(all: readonly T[], most: number, does: (one: T) => Promise<unknown>): Promise<void> {
  const left = [...all];
  const worker = async (): Promise<void> => {
    for (let one = left.shift(); one !== undefined; one = left.shift()) await does(one);
  };
  await Promise.all(Array.from({ length: most }, worker));
}
/** Whoever has so much unclear puts the phone away for today. */
const PATIENCE = 4;
const HOUR = 3_600_000;
const sumOf = (all: readonly bigint[]): bigint => all.reduce((sum, one) => sum + one, 0n);

/** A town that lives for a month with our bank, its card, its shops and its wallets. Every evening everything is added up. */
class Town {
  readonly shops: Shops;
  readonly folk: readonly Somebody[];
  readonly evenings: Evening[] = [];
  /** Until which day somebody's account stays shut. */
  private readonly shut = new Map<Somebody, number>();
  private day = 0;
  private readonly clock: Clock;
  private isOpen = false;
  private starting: Promise<void> | null = null;
  constructor(
    private readonly story: Story,
    private readonly look: Look,
    private readonly paydays: Paydays,
    private readonly options: MonthOptions,
  ) {
    this.clock = new Clock(options.clock);
    this.folk = story.people.slice(0, options.people);
    this.shops = new Shops(story, story.people.slice(options.people));
  }
  /** What this one does today, by dice that nobody else throws. */
  private as<T>(name: string, does: (dice: Dice) => Promise<T>): Promise<T> {
    const dice = new Dice(`town ${this.options.seed} day ${this.day} ${name}`);
    return own.run(dice, () => does(dice));
  }

  async begins(): Promise<void> {
    const { story, paydays } = this;
    story.calm = true;
    // Three at once: what happens when many open a card at the same moment is a scene of its own.
    await each(story.people, 3, (who) =>
      this.as(`${who.name} begins`, async (dice) => {
        await story.at.remembers(who.id, who.wallet, 0n);
        await story.funds(who, BigInt(dice.whole(150, 2_500)) * 100n);
        await story.issues(who, undefined, BigInt(dice.one([5_000, 20_000, 60_000])));
        await paydays.wants(who);
      }),
    );
    // Only then the bank knows that their money lies here, and not before.
    await story.keeps();
    await each(story.people, this.options.busy, (who) =>
      this.as(`${who.name} looks around`, async () => {
        await story.findsSpace(who);
        await story.saves(who, 'us');
      }),
    );
    await each(this.shops.owners, this.options.busy, async (owner) => {
      if (!(await this.shops.opens(owner))) story.wrong('6 settles', `${owner.name} can't open a shop`);
    });
  }

  // ---- by day
  private unclear(who: Somebody): number {
    const moves = [...who.funds, ...who.spends, ...who.sends, ...who.gets, ...who.pays].filter(({ took }) => took === null).length;
    return moves + [...who.wires, ...who.bills].filter(({ stage }) => stage === null).length;
  }
  private cardsOf = (who: Somebody): readonly Card[] => who.cards.filter((one) => one.took === true && one.status.now === 'active');
  private async lives(who: Somebody, dice: Dice): Promise<void> {
    const { story, paydays, shops } = this;
    const free = fewest(story.free(who));
    const some = (most: number): bigint => BigInt(dice.whole(50, Math.max(51, Math.min(most, Number(free / 3n)))));
    const friend = dice.one(this.folk.filter((one) => one !== who));
    const payee = who.payees.find(({ token }) => token === 'us');
    const day = Math.floor(Date.now() / DAY_MS) * DAY_MS;
    const acts: readonly (readonly [number, () => Promise<unknown>])[] = [
      // They look whether a week's earnings are there, and take them out.
      [0.6, async () => (await paydays.reads(who), paydays.takesOut(who))],
      [0.45, async () => paydays.earns(who)],
      [0.02, () => paydays.skips(who)],
      // Wages, and a top-up when there is too little.
      [this.day % 7 === Number(who.name.slice(1)) % 7 ? 1 : 0.02, async () => paydays.sendsIn(who)],
      [free < 5_000n ? 0.8 : 0.03, () => story.funds(who, BigInt(dice.whole(50, 400)) * 100n)],
      [
        0.55,
        async () => {
          const [card] = this.cardsOf(who);
          if (card === undefined) return;
          const fault = dice.chance(0.15) ? dice.one(['drop', 'stand-in', 'late', 'duplicate', 'delay-advice', 'down']) : null;
          const cents = some(8_000);
          await story.asks(card, dice.chance(0.03) ? card.limit + 1n : cents < card.limit ? cents : card.limit, fault);
        },
      ],
      [
        0.75,
        () =>
          shops.buys(who, dice.one(shops.owners), {
            minor: BigInt(dice.whole(10, 400)) * 1_000n + BigInt(dice.one([0, 0, 500, 777])),
            dice,
            friend,
          }),
      ],
      [0.3, () => shops.buys(who, dice.one(shops.owners), { minor: BigInt(dice.whole(5_000, 300_000)), dice, friend })],
      [0.25, () => story.passes(who, friend, { cents: some(6_000) })],
      // Both send each other something at the same moment.
      [0.05, () => Promise.all([story.passes(who, friend, { cents: some(4_000) }), story.passes(friend, who, { cents: some(4_000) })])],
      [0.2, () => story.pays(who, some(9_000))],
      [0.08, () => story.spends(who, some(8_000))],
      [0.08, () => story.bills(who, some(12_000), dice.whole(1, 12))],
      [
        0.1,
        async () => {
          if (payee === undefined) return story.saves(who, 'us');
          const isNamed = dice.chance(0.4);
          const ahead = dice.one([isNamed ? 30 * HOUR : 0, 3 * HOUR, 30 * HOUR, 5 * DAY_MS]);
          await story.wires(who, payee, { minor: some(15_000), ahead, isNamed });
          const wire = who.wires.at(-1);
          // Twice at once, from two devices.
          if (wire?.stage === null && wire.sale === undefined) await story.tellsWire(wire);
        },
      ],
      [0.03, () => story.sameAgain(who)],
      [
        0.02,
        async () => {
          if (who.payees.length < 2) await story.saves(who, dice.one(['returned', 'stopped'] as const));
          const other = who.payees.find(({ token }) => token !== 'us');
          const isPound = other?.currency === 'GBP';
          if (other !== undefined) await story.wires(who, other, { minor: isPound ? some(4_000) : some(5_000), ahead: 0, isNamed: false });
        },
      ],
      [
        0.05,
        async () => {
          const open = [
            ...who.bills.filter((one) => one.took === true && Date.parse(one.due) > day),
            ...who.wires.filter((one) => one.firstMs > Date.now()),
          ].filter((one) => !one.wantsOff && !GONE.includes(one.stage) && one.stage !== 'cancelled' && one.stage !== 'refused');
          if (open.length === 0) return;
          const one = dice.one(open);
          await ('due' in one ? story.tellsBill(one, 'cancel') : story.stopsWire(one));
        },
      ],
      [
        0.06,
        async () => {
          const till = story.tills.length;
          await story.opensTill(friend, some(5_000));
          const [open, card] = [story.tills[till], this.cardsOf(who)[0]];
          if (open?.took === true && card !== undefined) await story.paysTill(open, card);
        },
      ],
      [
        0.03,
        async () => {
          const card = who.cards.find((one) => one.took === true && one.status.now !== 'closed');
          if (card !== undefined) await story.sets(card, card.status.now === 'active' ? 'frozen' : 'active');
        },
      ],
      [
        1,
        async () => {
          const shown = [...who.bills, ...who.wires].filter((one) => one.shown);
          if (shown.length > 0 && !this.shut.has(who)) await story.looksAt(dice.one(shown));
        },
      ],
      // The phone is gone, or they shut everything to be sure.
      [
        0.012,
        async () => {
          if (this.shut.has(who)) return;
          this.shut.set(who, this.day + dice.whole(1, 3));
          story.shuts(who, dice.chance(0.5));
        },
      ],
    ];
    const order = acts.map((one) => ({ one, at: dice.next() })).sort((a, b) => a.at - b.at);
    for (const {
      one: [chance, does],
    } of order) {
      if (!dice.chance(chance) || this.unclear(who) >= PATIENCE) continue;
      await does();
      if (dice.chance(0.2)) await pause(dice.whole(0, 120));
    }
  }
  /** What a shop does besides selling: it takes what it was promised, gives something back, or calls a code off. */
  private async tends(owner: Somebody, dice: Dice): Promise<void> {
    const { shops } = this;
    const recent = shops.recent(owner);
    for (let n = dice.whole(0, 2); n > 0 && recent.length > 0; n--) {
      const sale = dice.one(recent);
      const left = sale.minor - sumOf(sale.backs.filter(({ took }) => took !== false).map(({ minor }) => minor));
      const part = dice.chance(0.4) ? left : left / BigInt(dice.whole(2, 9));
      if (dice.chance(0.05)) await shops.givesBack(sale, left + 1n);
      else if (part > 0n) await shops.givesBack(sale, part);
      const last = sale.backs.at(-1);
      if (last?.took === null) await shops.givesBack(sale, last.minor, last);
    }
  }
  private async cards(): Promise<void> {
    const { story } = this;
    const open = story.visits.filter(
      (one) => one.open !== null || (one.yes === true && !one.isOver && Date.now() - (one.purchase.heard[0]?.first ?? 0) < 6 * DAY_MS),
    );
    await each(open, this.options.busy, (one) =>
      this.as(one.purchase.id, async (dice) => {
        for (let n = dice.whole(0, 2); n > 0; n--) await story.goesOn(one);
      }),
    );
  }

  /** What goes wrong today. */
  private weather(dice: Dice): {
    readonly name: string;
    readonly cuts: number;
    readonly away: 'bank' | 'issuer' | 'rail' | 'money' | null;
  } {
    const name =
      this.day === 1
        ? 'fair'
        : dice.byWeight(
            [
              ['fair', 3],
              ['rough', 4],
              ['storm', 1],
              ['other bank away', 1],
              ['card firm away', 1],
              ['our bank away', 1],
              ['wallets away', 1],
            ] as const,
            ([, n]) => n,
          )[0];
    const away = { 'other bank away': 'rail', 'card firm away': 'issuer', 'our bank away': 'bank', 'wallets away': 'money' } as const;
    return {
      name,
      away: name === 'fair' || name === 'rough' || name === 'storm' ? null : away[name],
      cuts: name === 'fair' ? 1 : name === 'storm' ? 12 : 4,
    };
  }
  private async holdsUp(away: ReturnType<Town['weather']>['away']): Promise<void> {
    const { at: town } = this.story;
    while (this.isOpen) {
      if (!town.bank.on && away !== 'bank') this.starting ??= town.bank.start().finally(() => (this.starting = null));
      if (town.wallets?.station.on === false && away !== 'money') await town.wallets.station.start();
      if (town.wallets !== null) await town.wallets.grows();
      await this.starting;
      await pause(300);
    }
  }
  private async breaks(cuts: number, dice: Dice): Promise<void> {
    const { story } = this;
    for (let n = 0; n < cuts && this.isOpen; n++) {
      await pause(dice.whole(200, 4_000));
      if (!this.isOpen) return;
      if (story.at.bank.on) story.plans(story.cut());
      if (dice.chance(0.15) && story.at.wallets !== null) {
        story.rough = Date.now();
        story.at.wallets.station.plan({ ...story.cut(), what: 'service' });
      }
    }
  }

  async livesADay(day: number): Promise<void> {
    const began = performance.now();
    const { story } = this;
    const { at: town } = story;
    this.day = day;
    story.step = day;
    const wrong = story.wrongs.length;
    const { name, away, cuts } = await this.as('weather', async (dice) => this.weather(dice));
    story.say(`day ${day}, ${new Date().toISOString()}, ${name}`);
    for (const [who, until] of this.shut)
      if (until <= day) {
        this.shut.delete(who);
        if (who.frozen.now) story.shuts(who, true);
        if (who.locked.now) story.shuts(who, false);
      }
    this.isOpen = true;
    story.calm = false;
    if (away === 'rail') town.rail?.kill();
    if (away === 'issuer') town.issuer.kill();
    if (away === 'money') {
      story.rough = Date.now();
      town.wallets?.station.kill();
    }
    const upkeep = this.holdsUp(away === 'bank' ? null : away);
    const trouble = this.as('trouble', (dice) => this.breaks(cuts, dice));
    await this.cards();
    await each(this.folk, this.options.busy, (who) => this.as(who.name, (dice) => this.lives(who, dice)));
    if (away === 'bank') {
      story.rough = Date.now();
      town.bank.kill();
      story.say('(the bank loses its power)');
    }
    await each(this.shops.owners, this.options.busy, (who) => this.as(who.name, (dice) => this.tends(who, dice)));
    await this.as('exchange', async (dice) => {
      for (let n = dice.whole(2, 12); n > 0; n--) await this.paydays.exchangeWorks();
    });
    this.isOpen = false;
    await Promise.all([trouble, upkeep]);
    const sums = await this.evening();
    const one: Evening = {
      day,
      date: new Date().toISOString().slice(0, 10),
      weather: name,
      ...sums,
      payments: this.payments(),
      faults: story.log.filter((line) => /\((the|svc)[^)]*\)$|never got back/.test(line)).length,
      starts: town.bank.starts + (town.wallets?.station.starts ?? 0),
      wrong: story.wrongs.length - wrong,
      ms: Math.round(performance.now() - began),
    };
    this.evenings.push(one);
    this.options.evening?.(one);
  }
  private payments(): Readonly<Record<string, number>> {
    const { story } = this;
    const count = (pick: (who: Somebody) => readonly unknown[]): number => story.people.reduce((sum, one) => sum + pick(one).length, 0);
    return {
      'bills at shops': count((one) => one.wires.filter((w) => w.sale !== undefined && w.stage === 'arrived')),
      'given back by shops': this.shops.sales.reduce((sum, one) => sum + one.backs.filter(({ took }) => took === true).length, 0),
      'by card': [...story.purchases.values()].filter((one) => one.heard.some((h) => h.notice.is === 'ask' && h.approved === true)).length,
      'to each other': count((one) => one.sends.filter(({ took }) => took === true)),
      'out of wallets': count((one) => one.pays.filter(({ took }) => took === true)),
      'bank transfers': count((one) => one.wires.filter((w) => w.sale === undefined && GONE.includes(w.stage))),
      'bills on their day': count((one) => one.bills.filter(({ stage }) => stage === 'paid')),
      'sent out of Spending': count((one) => one.spends.filter(({ took }) => took === true)),
      'came in': count((one) => [...one.funds, ...one.arrivals].filter(({ took }) => took === true)),
    };
  }

  // ---- by night
  /** Nothing goes wrong any more until the morning. Whoever had no answer gets one, and then everything is added up. */
  private async evening(): Promise<Pick<Evening, 'have' | 'waits' | 'paid' | 'came' | 'rupiah'>> {
    const { story, paydays, shops, look } = this;
    const { at: town } = story;
    story.say('evening: nothing goes wrong any more');
    story.calm = true;
    town.bank.plan(null);
    town.wallets?.station.plan(null);
    await story.starts();
    await town.wallets?.grows(2);
    await story.stays('not everybody has their money back after a start', async () => (await story.keeps(), town.isWhole), 60_000);
    await town.issuer.tell({ recover: true });
    await each(story.people, this.options.busy, (who) => this.hears(who));
    for (const visit of story.visits)
      if (visit.open !== null)
        await story.stays(
          `the bank takes no ${visit.open.is} for ${visit.purchase.id}`,
          async () => (await story.sends(visit), visit.open === null),
          15_000,
        );
    await each(
      story.tills.filter((one) => one.took === true && one.payers.length > 0 && (one.said === null || one.said === 'checking')),
      this.options.busy,
      (till) =>
        story.stays(
          'a till is still checking',
          async () => {
            const said = await town.app(till.seller.id, 'cards.bill', { id: till.id, reads: true });
            if (said?.status === 200) story.readsTill(till, till.seller, said.data);
            return till.said !== 'checking' && till.said !== null;
          },
          30_000,
        ),
    );
    await each(story.people, this.options.busy, async (who) => {
      await story.stays(
        `money that arrived for ${who.name} isn't in Spending`,
        async () =>
          who.arrivals.every(({ took }) => took === true) || (await paydays.reads(who), who.arrivals.every(({ took }) => took === true)),
        60_000,
      );
      await shops.ends(who);
    });
    let rupiah = 0n;
    await each(shops.owners, 4, async (owner) => {
      rupiah += (await shops.closes(owner))?.held ?? 0n;
    });
    await shops.partner();
    await shops.ours();
    await each(story.people, this.options.busy, async (who) => {
      await look.person(who);
      await look.bills(who);
      await look.today(who);
      for (const card of who.cards) await look.card(card);
    });
    await this.as('strangers', (dice) => this.strangers(dice));
    return { ...(await this.adds()), rupiah: rupiah.toString() };
  }
  private async hears(who: Somebody): Promise<void> {
    const { story } = this;
    const until = story.stays;
    // Whose account is shut gets no answer to some of this. It stays unclear until they open it again, and both can be true.
    if (who.isShut(Date.now(), Date.now())) return;
    for (const one of who.funds)
      if (one.took === null) await until(`${one.key} is unclear`, async () => (await story.funds(who, 0n, one), one.took !== null), 8_000);
    for (const one of who.spends)
      if (one.took === null)
        await until(
          `${one.key} is unclear`,
          async () => (await story.spends(who, 0n, one), one.took !== null || one.cents > A_DAY / 4n),
          8_000,
        );
    for (const one of who.pays)
      if (one.took === null) await until(`${one.key} is unclear`, async () => (await story.pays(who, 0n, one), one.took !== null), 15_000);
    for (const one of who.sends)
      if (one.took === null)
        await until(
          `${one.key} is unclear`,
          async () => (await story.passes(who, one.to, { cents: one.cents, again: one }), one.took !== null),
          8_000,
        );
    for (const card of who.cards) {
      if (card.took === null) await until(`${card.id} is unclear`, async () => (await story.issues(who, card), card.took !== null), 8_000);
      if (card.took === true && !card.status.isSure) await story.sets(card, card.status.now);
    }
    for (const bill of who.bills) if (bill.stage === null) await story.tellsBill(bill, bill.wantsOff ? 'cancel' : 'reserve');
    await story.counted(who);
  }
  /** Somebody asks for what is another one's, by its exact number. */
  private async strangers(dice: Dice): Promise<void> {
    const { story } = this;
    const { at: town } = story;
    for (let n = 0; n < 12; n++) {
      const [who, other] = [story.who(), story.who()];
      if (who === other) continue;
      const wire = other.wires.at(-1);
      const bill = other.bills.at(-1);
      const card = other.cards.find((one) => one.took === true);
      const sale = this.shops.sales.filter((one) => one.seller !== who && one.code !== null).at(-1);
      const asks: readonly (readonly [string, string | undefined, () => Promise<Awaited<ReturnType<BankTown['app']>>>])[] = [
        ['a card', card?.id, () => town.app(who.id, 'cards.partnerHeld', { cardId: card?.id, limit: 20, reads: true })],
        ['a transfer', wire?.id, () => town.app(who.id, 'bankPay.cancel', { id: wire?.id })],
        [
          'a bill',
          bill?.id,
          () =>
            town.app(who.id, 'payYourself.bill', {
              action: 'cancel',
              id: bill?.id,
              name: bill?.name,
              amount: dollars(bill?.cents ?? 1n),
              dueAt: bill?.due,
            }),
        ],
        ['a sale', sale?.id, () => town.app(who.id, 'bankPay.tillVoid', { id: sale?.id })],
        ['a refund', sale?.id, () => town.app(who.id, 'bankPay.tillRefund', { id: randomUUID(), sale: sale?.id, minor: '1' })],
      ];
      const [what, id, ask] = dice.one(asks);
      if (id === undefined) continue;
      const said = await ask();
      if (said?.status !== 200) continue;
      const words = JSON.stringify(said.data);
      if (words.includes(id) || (what !== 'a transfer' && !/^(null|\[\]|\{"figures":null)/.test(words)))
        story.wrong(
          '5 private',
          `${who.name} asks for ${what} of ${other.name} and is given something: ${words.slice(0, 200)}`,
          `${what} ${id}`,
        );
    }
  }
  /** What people have, what waits and what was paid are together what came in. Nothing is taken from what our services say about a payment here. */
  private async adds(): Promise<Pick<Evening, 'have' | 'waits' | 'paid' | 'came'>> {
    const { story } = this;
    let sums = { have: 0n, waits: 0n, paid: 0n, came: 0n };
    await story.stays(
      'the town can’t be added up',
      async () => {
        let isRead = true;
        sums = { have: 0n, waits: 0n, paid: 0n, came: 0n };
        await each([...story.people.map(({ id }) => id), ...OURS], this.options.busy, async (owner) => {
          const rows = await story.at.partner('/accounts', owner);
          if (rows === null) isRead = false;
          for (const row of rows ?? []) {
            const part = OURS.includes(owner)
              ? owner === 'partner:card-holds'
                ? 'waits'
                : 'paid'
              : row['spaceId'] === null
                ? 'have'
                : 'waits';
            sums[part] += amountOf(row);
          }
        });
        const came = story.people.flatMap((one) => [...one.funds, ...one.arrivals]);
        const sure = sumOf(came.filter(({ took }) => took === true).map(({ cents }) => cents));
        const open = sumOf(came.filter(({ took }) => took === null).map(({ cents }) => cents));
        sums.came = sure;
        const all = sums.have + sums.waits + sums.paid;
        return isRead && (open === 0n ? all === sure : all >= sure && all <= sure + open);
      },
      30_000,
    );
    const all = sums.have + sums.waits + sums.paid;
    if (all !== sums.came)
      story.wrong(
        '1 every cent',
        `people have ${dollars(sums.have)}, ${dollars(sums.waits)} wait and ${dollars(sums.paid)} are paid: ${dollars(all)}. ${dollars(sums.came)} came in`,
        `town ${this.day}`,
      );
    return { have: `${sums.have}`, waits: `${sums.waits}`, paid: `${sums.paid}`, came: `${sums.came}` };
  }
  /** It gets dark, whatever is due goes, and a new day begins: a little more than a day later each time, so that every hour has its turn. */
  readonly night = async (): Promise<void> => {
    const { story } = this;
    for (const ms of [12 * HOUR, 12 * HOUR + 47 * 60_000]) {
      this.clock.to(Date.now() + ms);
      await story.at.wallets?.passesBy(ms);
      await pause(6_000);
      await story.at.wallets?.grows(3);
    }
    story.nights.push(Date.now());
    story.say('(a night goes by)');
    await story.starts();
  };
}

export async function playMonth(options: MonthOptions): Promise<Month> {
  const began = performance.now();
  const { seed, days } = options;
  const dice = new TownDice(`town ${seed}`);
  const people = strangers(seed, [
    ...Array.from({ length: options.people }, (_, i) => `p${i + 1}`),
    ...Array.from({ length: options.shops }, (_, i) => `s${i + 1}`),
  ]);
  const story = new Story(seed, dice, people);
  story.live = options.live ?? null;
  const look = new Look(story);
  const folder = mkdtempSync(join(tmpdir(), 'money-judge-town-'));
  const money = options.money === undefined ? undefined : { ...options.money, seed };
  const bank = await BankTown.open({ ...options, money, folder, name: `town${seed}x${Date.now().toString(36)}` }, story);
  story.opens(bank);
  const book = postgres(options.database, { max: 1, onnotice: () => undefined });
  // The weeks of this town go by themselves.
  const paydays = new Paydays(story, () => Promise.resolve(false));
  const town = new Town(story, look, paydays, options);
  let failure: unknown = null;
  try {
    await bank.issuer.start();
    await bank.rail?.start();
    await book`INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee)
      VALUES ('USDC', 100000000, 100000000, 0) ON CONFLICT (asset_id) DO UPDATE SET per_transfer_limit = 100000000, daily_limit = 100000000, fee = 0`;
    await bank.wallets?.begins(story.people);
    await bank.bank.start();
    await town.begins();
    for (let day = 1; day <= days; day++) {
      await town.livesADay(day);
      if (day < days) await town.night();
    }
    story.step = days + 1;
    story.opensAll();
    await settles(story, { look, night: town.night }, async (notice) => {
      const rows = await book`SELECT reason FROM bank.card_notices WHERE purchase = ${notice} ORDER BY seq LIMIT 1`.catch(() => null);
      return rows === null ? 'nobody could read why' : String(rows[0]?.['reason'] ?? 'no reason');
    });
  } catch (err) {
    failure = err;
    story.wrong('6 settles', `the month ended with ${messageOf(err).slice(0, 400)}`, 'end');
  } finally {
    await book.end({ timeout: 2 });
    await bank.close();
    rmSync(folder, { recursive: true, force: true });
  }
  return {
    seed,
    wrongs: story.wrongs,
    log: story.log,
    told: `${failure instanceof Error ? `${failure.stack}\n` : ''}${bank.bank.said.slice(-60).join('')}\n${bank.wallets?.station.said.slice(-20).join('') ?? ''}\n${bank.said
      .filter((line) => !line.startsWith('loop: '))
      .slice(-200)
      .join('\n')}`,
    purchases: story.purchases.size,
    calls: story.calls,
    starts: bank.bank.starts,
    looks: look.seen,
    ms: Math.round(performance.now() - began),
    evenings: town.evenings,
  };
}
