import { randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hexOf } from '@intafaced/feature-kit';
import * as call from '@intafaced/get-paid-contract';
import { lower, secondOf, type Block } from '@intafaced/pretend-chain';
import { unitsOf, usd, type Book, type Deal } from '../book.js';
import { Front, type Heard } from '../front.js';
import type { Act, Part, PartKind, Town } from '../part.js';
import { betweenServices, pretendKey, type Human } from '../people.js';
import type { Station } from '../power.js';
import { signWords } from './words.js';

const PART = 'get-paid';
type Procedure = Parameters<Front<never>['ask']>[1];

/** Something that somebody sells, and its link. */
interface Offer {
  readonly id: string;
  readonly by: Human;
  readonly kind: call.Offer['kind'];
  readonly marker: string;
  readonly make: () => Promise<Heard>;
  /** Every price that its seller ever asked for, whether or not they heard that it holds. */
  readonly prices: bigint[];
  code: string | null;
  /** Every change of its price that hasn't been answered yet: a late one can still come in. And how many there have been. */
  readonly changing: Set<bigint>;
  changes: number;
  /** Its seller has said that it is over. From then on nobody is charged. */
  isEnded: boolean;
}
/** Somebody who asks: signed in, or as the one browser that has the key of a purchase. */
type Asker = { readonly who: Human; readonly key: string | null };
interface Month {
  readonly deal: Deal;
  readonly n: number;
  /** What it was agreed to for, as they were told last. A lower one that was refused changes nothing. */
  agreed: bigint | null;
  /** What they signed when they heard a yes to it. */
  sure: bigint | null;
  /** When they signed it last, in the network's seconds. */
  signedAt: bigint;
}
/** One thing that somebody buys: a payment, or a row of months. */
interface Buy extends Asker {
  readonly id: string;
  readonly offer: Offer;
  readonly make: () => Promise<Heard>;
  readonly parts: Map<string, Month>;
  /** They have said stop. */
  isStopped: boolean;
  /** Each time is theirs once: the days that they have signed for, by the payment. */
  readonly covers: Map<string, { readonly from: string; readonly until: string }>;
}
/** Money that a seller gives back. */
interface Back {
  readonly id: string;
  readonly by: Human;
  readonly of: Deal;
  readonly make: () => Promise<Heard>;
  deal: Deal | null;
}

/** So many days before today the shorter stories begin. A page shows what came within 366 days. */
const NEAR_DAYS = 350;
const FINAL = new Set<call.PaymentState>(['paid', 'stopped', 'missed']);
const least = (all: readonly bigint[]): bigint => all.reduce((a, b) => (a < b ? a : b));

export const GET_PAID: PartKind = {
  name: PART,
  service: 'svc-get-paid',
  asks: ['svc-money'],
  // Longer than any story: one goes on for months, and in the end until the last of twelve signed ones is over.
  // Somebody can pay for a year ahead, and a page lists what came within the last one. So some days have room for all of that year, and the others lie within it.
  begins: (dice) => (dice.chance(0.5) ? 1_100 : NEAR_DAYS) * 86_400,
  givesBack: true,
  settings: ({ seed, people, usdc, folder, services }, node) => {
    const money = services.get('svc-money');
    const keyFile = join(folder, 'get-paid.json');
    writeFileSync(keyFile, JSON.stringify({ relayer: pretendKey(`${seed} get paid relayer`) }), { mode: 0o600 });
    return {
      ...people.door.settings,
      GET_PAID_RPC_URL: node,
      GET_PAID_TOKEN: usdc.address,
      GET_PAID_KEY_FILE: keyFile,
      GET_PAID_POLL_MS: '20',
      GET_PAID_RETRY_SECONDS: '1',
      IDENTITY_URL: people.url,
      PROTOCOL_URL: people.url,
      INTERNAL_SERVICE_SECRET: betweenServices(seed),
      INTERNAL_SERVICE_BODY_BIND: 'require',
      ...(money === undefined ? {} : { GET_PAID_MONEY_URL: money }),
    };
  },
  open: (town, stations) => new GetPaid(town, stations),
};

/** How people sell and buy by links: `services/svc-get-paid`, by its written calls and as its pages sign. */
export class GetPaid implements Part {
  readonly front: Front<Asker>;
  readonly acts: readonly Act[];
  private readonly offers: Offer[] = [];
  private readonly buys: Buy[] = [];
  private readonly backs: Back[] = [];
  private count = 0;
  /** They heard that these never go, and signed nothing since. */
  private readonly never = new Set<Deal>();
  /** They heard that it costs this much, before the day that these begin. */
  private readonly most = new Map<Deal, bigint>();
  /** They heard that these didn't come through our own fault, so they stay in without having paid them. Nothing is waived for it: `isOurs` decides. */
  private readonly excused = new Set<Deal>();
  private readonly handed = new Set<Deal>();
  handsIn(deal: Deal): void {
    if (deal.part !== PART) return;
    this.handed.add(deal);
    this.book.asked(deal);
  }
  /** Whether they had the money at some block while it could be taken, or no block fell into that time. */
  private hadIt(deal: Deal): boolean {
    const { world, usdc } = this.book;
    const [from, until] = [Number(deal.validAfter), Number(deal.validBefore)];
    const all = [world.chain, ...world.left].flatMap((branch) =>
      Array.from({ length: branch.top + 1 }, (_, n) => branch.get(n) ?? []).flat(),
    );
    const own = all.filter((block) => secondOf(block) > from && secondOf(block) < until);
    return own.length === 0 || own.some((block) => usdc.units(deal.who.address, block) >= least(deal.amounts));
  }
  /**
   * That it never went can only be our own fault, by the network alone: no block ever held it, and it was never tried, or they had the money while it could
   * be taken. Whoever was short all that time has missed it, whatever the service calls it.
   */
  private isOurs = (deal: Deal): boolean => !this.book.everPaid(deal) && (!this.handed.has(deal) || this.hadIt(deal));
  /** Whether the token has put its number out of use, on whichever branch. */
  private isCancelled = (deal: Deal): boolean => this.book.everUsed(deal) && !this.book.everPaid(deal);

  constructor(
    private readonly town: Town,
    stations: readonly Station[],
  ) {
    const { book, people, services, dice } = town;
    if (services.has('svc-money')) book.asksFirst.add(PART);
    else book.soon = -1n;
    book.ended.push(this.isOut);
    this.front = new Front(town, {
      prefix: 'get_paid',
      stations,
      proof: ({ who, key }) => (key === null ? people.door.says(who.key) : { [call.BUYER_KEY_HEADER]: key }),
      nameOf: ({ who, key }) => (key === null ? who.key : `a browser of ${who.key}`),
      reads: ({ who }, about, said) => book.reads(who, about, said),
    });
    const who = (): Human => dice.one(people.all);
    const some =
      <T>(list: () => readonly T[], work: (one: T) => Promise<unknown>) =>
      async (): Promise<unknown> => {
        const from = dice.chance(0.8) ? list().slice(-4) : list();
        return from.length === 0 ? undefined : work(dice.one(from));
      };
    const [offers, buys] = [() => this.offers, () => this.buys];
    this.acts = [
      { weight: 9, does: () => this.sells(who()) },
      { weight: 24, does: some(offers, (o) => this.buy(o)) },
      { weight: 5, does: some(offers, (o) => this.atOnce(o)) },
      { weight: 14, does: some(buys, (b) => this.goesOn(b)) },
      { weight: 5, does: some(buys, (b) => this.stop(b)) },
      { weight: 5, does: some(offers, (o) => this.price(o)) },
      { weight: 2, does: some(offers, (o) => this.shuts(o)) },
      { weight: 9, does: () => this.givesBack(who()) },
      {
        weight: 4,
        does: some(
          () => this.backs,
          (b) => this.backGoesOn(b),
        ),
      },
      { weight: 6, does: some(buys, (b) => this.snoop(b)) },
      { weight: 3, does: some(offers, (o) => this.sale(o)) },
      { weight: 3, does: some(offers, (o) => this.members(o)) },
      { weight: 5, does: () => this.tight(who()) },
      { weight: 9, does: some(buys, (b) => this.nextMonth(b)) },
      {
        weight: 5,
        does: some(
          () => this.buys.filter(this.hasMonths),
          (b) => this.dearer(b),
        ),
      },
    ];
  }
  /** All that this story can reach lies within the year that a page looks back on. */
  private isNear = (): boolean => this.town.world.seconds > Date.now() / 1000 - (NEAR_DAYS + 1) * 86_400;
  private get book(): Book {
    return this.town.book;
  }
  private me = (who: Human): Asker => ({ who, key: null });
  private marker = (): string => `sold-${++this.count}-${randomUUID().slice(0, 8)}`;
  /** The call that does it for whoever is signed in, or the same one for anybody. */
  private either = (by: Asker, mine: Procedure, theirs: Procedure): Procedure => (by.key === null ? mine : theirs);

  // ------------------------------------------------------------------ what sellers do

  private amount(): bigint {
    const { dice } = this.town;
    return BigInt(dice.whole(1, dice.chance(0.7) ? 4_000 : 1)) * (dice.chance(0.5) ? 10_000n : 9_990n);
  }
  private async sells(by: Human, most?: bigint): Promise<Offer> {
    const { dice, world } = this.town;
    const kind = most === undefined ? dice.one(['once', 'once', 'member', 'member', 'member', 'invoice', 'sale'] as const) : 'once';
    const [id, marker] = [randomUUID(), this.marker()];
    const units = most ?? (kind === 'sale' ? BigInt(dice.whole(1, 4_000)) * 10_000n : this.amount());
    const more = {
      once: {},
      sale: { shop: 'A shop' },
      member: { every: this.isNear() ? 'week' : dice.one(['week', 'month'] as const), freeDays: dice.chance(0.25) ? dice.whole(1, 9) : 0 },
      invoice: {
        to: 'Somebody',
        lines: [{ words: 'Work', count: 1, each: usd(units) }],
        dueAt: new Date((world.seconds + dice.one([600, 90_000, 900_000])) * 1000).toISOString(),
      },
    }[kind];
    const body = { id, title: marker, amount: usd(units), kind, ...more };
    this.book.secret(id, `the id of what ${by.key} sells`, (h) => h === by);
    const make = () => this.front.ask(this.me(by), call.OFFERS_CREATE, { body });
    const offer: Offer = { id, by, kind, marker, make, prices: [units], changing: new Set(), changes: 0, code: null, isEnded: false };
    this.offers.push(offer);
    this.book.say(`${by.key} asks ${usd(units)} for ${marker}, ${kind} ${JSON.stringify(more)}`);
    await this.linkOf(offer);
    return offer;
  }
  private async linkOf(o: Offer): Promise<string | null> {
    if (o.code !== null) return o.code;
    const heard = await o.make();
    if (heard.is === 'yes') o.code = call.OFFERS_CREATE.output.parse(heard.json).code;
    return o.code;
  }
  private async price(
    o: Offer,
    units = this.town.dice.chance(0.7) ? (least(o.prices) * BigInt(this.town.dice.whole(30, 99))) / 100n + 1n : this.amount(),
  ): Promise<void> {
    if (o.code === null || o.isEnded) return;
    if (o.kind === 'once' || o.kind === 'member') o.prices.push(units);
    const [before, wasChanging] = [(o.changes += 1), o.changing.size > 0];
    o.changing.add(units);
    const done = (said: Heard): void => {
      o.changing.delete(units);
      o.changes += 1;
      // Once it costs more again, whoever signed something between the two pays what they signed.
      if (said.is === 'no') return;
      for (const deal of this.dealsOf(o)) if ((this.most.get(deal) ?? units) < units) this.most.delete(deal);
    };
    const heard = await this.front.ask(this.me(o.by), call.OFFER_CHANGE, { at: { id: o.id }, body: { amount: usd(units) }, done });
    this.book.say(`${o.marker} costs ${usd(units)} now: ${heard.is === 'no' ? heard.code : heard.is}`);
    // Of two changes at once nobody can say which one holds.
    if (heard.is !== 'yes' || wasChanging || o.changes !== before + 1) return;
    for (const deal of this.ahead(o)) this.most.set(deal, units);
  }
  private dealsOf = (o: Offer): Deal[] =>
    this.buys.filter((b) => b.offer === o).flatMap((b) => [...b.parts.values()].map(({ deal }) => deal));
  private hasMonths = (b: Buy): boolean =>
    b.offer.kind === 'member' && !b.offer.isEnded && !b.isStopped && [...b.parts.values()].some(({ deal }) => deal.yes && deal.no === null);
  /** It costs more from now on, and somebody who has signed some of their months goes on with the others. */
  private async dearer(b: Buy): Promise<void> {
    this.book.say(`${b.offer.marker} gets dearer, and ${b.who.key} goes on with it (${b.id.slice(0, 4)})`);
    await this.price(b.offer, b.offer.prices.reduce((x, y) => (x > y ? x : y)) + BigInt(this.town.dice.whole(1, 9_000_000)));
    await this.goesOn(b);
  }
  /** What is signed for a day that is still to come, of one purchase or of all that bought this. */
  private ahead(of: Offer | Buy): Deal[] {
    const now = BigInt(this.town.world.seconds) + 120n;
    const buys = 'parts' in of ? [of] : this.buys.filter((b) => b.offer === of);
    return buys.flatMap((b) =>
      [...b.parts.values()].map(({ deal }) => deal).filter((d) => d.signed && d.no === null && d.validAfter > now),
    );
  }
  private async shuts(o: Offer): Promise<void> {
    if (o.code === null) return;
    const state = this.town.dice.one(['open', 'closed', 'closed', 'ended'] as const);
    if (state === 'ended') o.isEnded = true;
    const heard = await this.front.ask(this.me(o.by), call.OFFER_CHANGE, { at: { id: o.id }, body: { state } });
    this.book.say(`${o.marker} is ${state}: ${heard.is === 'no' ? heard.code : heard.is}`);
  }
  /** They give back all or some of something that came, as their page shows it to them. */
  private async givesBack(by: Human): Promise<void> {
    const { dice } = this.town;
    // From the list of what came lately, or from the page of one thing that they sell.
    const own = this.offers.filter((o) => o.by === by && o.code !== null);
    const came = dice.chance(0.4) || own.length === 0 ? (await this.morning(by))?.came : await this.sale(dice.one(own));
    const open = came?.filter((c) => unitsOf(c.left) > 0n) ?? [];
    if (open.length === 0) return;
    const c = dice.one(open);
    const of = this.dealOf(c.id);
    if (of === undefined) return;
    const left = unitsOf(c.left);
    // Two devices at once, and there is enough of it left for one of them only.
    const twice = left > 1n && dice.chance(0.25);
    const some = (): bigint => (left * BigInt(dice.whole(51, 100))) / 100n + 1n;
    // Now and then more than there is, which has to be refused.
    const units = twice ? some() : dice.chance(0.45) ? left : (left * BigInt(dice.whole(10, 110))) / 100n + 1n;
    const all = twice ? [units, some()] : [units];
    // Both devices have their words before either of them is signed: only what is looked at while it is signed can still say no.
    if (twice && dice.chance(0.4)) {
      const backs = all.map((one) => this.meansBack(by, one, { of, id: c.id, left }));
      await Promise.all(backs.map((b) => b.make()));
      await Promise.all(backs.map((b, i) => this.backGoesOn(b, all[i])));
    } else await Promise.all(all.map((one) => this.gives(by, one, { of, id: c.id, left })));
  }
  private async gives(by: Human, units: bigint, what: { of: Deal; id: string; left: bigint }): Promise<void> {
    const back = this.meansBack(by, units, what);
    const tries = this.town.dice.chance(0.2)
      ? [this.backGoesOn(back, units), this.backGoesOn(back, units)]
      : [this.backGoesOn(back, units)];
    await Promise.all(tries);
  }
  private meansBack(by: Human, units: bigint, { of, id: came, left }: { of: Deal; id: string; left: bigint }): Back {
    const id = randomUUID();
    this.book.secret(id, `the id of what ${by.key} gives back`, (h) => h === by);
    const make = () =>
      this.front.ask(this.me(by), call.BACKS_CREATE, { at: { id: came }, body: { id, amount: usd(units), left: usd(left) } });
    const back: Back = { id, by, of, make, deal: null };
    this.backs.push(back);
    this.book.say(`${by.key} gives ${usd(units)} of ${of.name} back, of ${usd(left)}`);
    return back;
  }
  private async backGoesOn(b: Back, units = b.deal?.units): Promise<void> {
    const words = await b.make();
    if (words.is !== 'yes') return;
    const { back, toSign } = call.BACKS_CREATE.output.parse(words.json);
    this.backHeard(b, back);
    const [one] = toSign;
    if (one === undefined || this.town.dice.chance(0.08)) return;
    const isMeant = units === undefined || unitsOf(back.amount) === units;
    this.book.must('2 as signed', isMeant, () => `${b.of.name}: ${back.amount} goes back, and not ${usd(units ?? 0n)}`);
    b.deal ??= this.book.add({
      name: `back ${this.marker()} of ${b.of.name}`,
      kind: 'pay',
      who: b.by,
      payees: [b.of.who],
      units: unitsOf(back.amount),
      note: '',
      part: PART,
    });
    b.deal.isBack = true;
    this.looksAt(b.deal, one);
    const signatures = [{ id: one.id, signature: await signWords(b.by, one) }];
    await this.hands(this.me(b.by), [b.deal], { record: call.BACK_SIGN, id: b.id, signatures });
  }
  private backHeard(b: Back, back: call.Back): void {
    if (b.deal === null) return;
    this.payment({ ...back, deal: b.deal, name: `${b.deal.name} as ${b.by.key} reads it` });
  }

  // ------------------------------------------------------------------ what buyers do

  private async buy(o: Offer, who = this.town.dice.one(this.town.people.all.filter((h) => h !== o.by))): Promise<void> {
    const { dice } = this.town;
    const code = await this.linkOf(o);
    if (code === null) return;
    const id = randomUUID();
    const key = dice.chance(0.3) ? randomBytes(32).toString('base64url') : null;
    const by: Asker = { who, key };
    const make = () =>
      key === null
        ? this.front.ask(by, call.BUYS_CREATE, { at: { code }, body: { id } })
        : this.front.ask(by, call.OPEN_BUYS_CREATE, { at: { code }, body: { id, wallet: who.address, name: who.key } });
    this.book.secret(id, `the id of what ${who.key} buys`, (h) => h === who);
    if (key !== null) this.book.secret(key, `the key of what ${who.key} buys`, (h) => h === who);
    const buy: Buy = { ...by, id, offer: o, make, parts: new Map(), isStopped: false, covers: new Map() };
    this.buys.push(buy);
    this.book.say(`${who.key} opens ${o.marker}${key === null ? '' : ' without signing in'}`);
    await this.goesOn(buy, { isNew: true });
  }
  /** Two people, or one on two devices, at the same moment. */
  private async atOnce(o: Offer): Promise<void> {
    await Promise.all([this.buy(o), this.buy(o)]);
  }
  /** They buy two things that they have the money for, and not for both: at one moment, or one right after the other. */
  private async tight(who: Human): Promise<void> {
    const { dice, usdc, people } = this.town;
    const has = usdc.units(who.address);
    if (has < 10_000n) return;
    const part = (): bigint => (has * BigInt(dice.whole(52, 98))) / 100n;
    const by = dice.one(people.all.filter((h) => h !== who));
    const [one, two] = [await this.sells(by, part()), await this.sells(by, part())];
    if (dice.chance(0.6)) await Promise.all([this.buy(one, who), this.buy(two, who)]);
    else {
      await this.buy(one, who);
      await this.buy(two, who);
    }
  }
  /** The next month of somebody comes, and just before it they stop, freeze everything or hear that it costs less. */
  private async nextMonth(b: Buy): Promise<void> {
    const { dice, people, book, world, rounds } = this.town;
    const [next] = this.ahead(b).sort((x, y) => Number(x.validAfter - y.validAfter));
    if (next === undefined) return;
    const how = dice.one(['freezes', 'freezes', 'stops', 'costs less', 'costs less', 'is short', 'is short', 'nothing'] as const);
    if (how === 'freezes' && !b.who.frozen.now) people.freeze(b.who, true);
    book.say(`${b.who.key} ${how}, and then the day of ${next.name} comes`);
    if (how === 'stops') await this.stop(b, dice.chance(0.5));
    if (how === 'costs less') await this.price(b.offer);
    const until = async (second: bigint): Promise<void> => {
      if (second > BigInt(world.seconds)) await world.jump(Number(second) - world.seconds);
      await world.blocks(1);
      await rounds();
      await this.read(b);
      await this.members(b.offer);
    };
    if (how === 'is short') {
      // All of it is elsewhere until that month is over for good. Then they have money again, and the month after it comes.
      const { usdc } = this.town;
      const has = usdc.units(b.who.address);
      const by = dice.one(people.all.filter((h) => h !== b.who));
      if (has > 0n) book.elsewhere.add(usdc.pay(b.who.address, by.address, has));
      await until(next.validAfter + 5n);
      await until(next.validBefore + 5n);
      book.gives(b.who, 200_000_000n);
      const [after] = this.ahead(b).sort((x, y) => Number(x.validAfter - y.validAfter));
      if (after !== undefined) await until(after.validAfter + 5n);
      return;
    }
    await until(next.validAfter + 5n);
    if (dice.chance(0.5)) await until(next.validBefore - BigInt(dice.whole(60, 2_900)));
    if (how === 'freezes' && dice.chance(0.6)) people.freeze(b.who, false);
    if (dice.chance(0.5)) await world.blocks(2);
  }
  /** They get what there is to sign, look at it and sign all of it or the first months. */
  private async goesOn(b: Buy, { isNew = false, all = false } = {}): Promise<void> {
    const { dice } = this.town;
    const words =
      isNew || b.parts.size === 0
        ? await b.make()
        : await this.front.ask(b, this.either(b, call.BUY_WORDS, call.OPEN_BUY_WORDS), { at: { id: b.id }, body: {} });
    if (words.is !== 'yes') {
      this.book.say(`${b.who.key} gets no words for ${b.offer.marker} (${b.id.slice(0, 4)}): ${words.is === 'no' ? words.code : words.is}`);
      return;
    }
    const { purchase, toSign } = call.purchaseToSignSchema.parse(words.json);
    this.purchase(b, purchase);
    if (toSign.length === 0 || (!all && dice.chance(0.08))) return;
    const some = all ? toSign : toSign.slice(0, dice.chance(0.15) ? toSign.length : dice.whole(1, 3));
    const { parts, offer, who } = b;
    const units = unitsOf(purchase.amount);
    this.book.must(
      '2 as signed',
      offer.prices.includes(units),
      () => `${offer.marker} costs ${purchase.amount}, which nobody ever asked for it`,
    );
    // Only what was taken holds the price. A signature that never got there is known to nobody else.
    const before = [...parts.values()].flatMap(({ deal, sure }) => (deal.yes && deal.no === null && sure !== null ? [sure] : []));
    this.book.must(
      '2 as signed',
      before.length === 0 || units <= least(before),
      () => `${who.key} has signed ${offer.marker} for ${usd(least(before))}, and is to sign ${purchase.amount}`,
    );
    const deals = some.map((one) => {
      const p = purchase.payments.find((x) => x.id === one.id);
      if (p === undefined) throw new Error(`words for a payment that isn't in the purchase: ${one.id}`);
      const known = parts.get(one.id);
      const name = `${offer.marker}${offer.kind === 'member' ? ` month ${p.n}` : ''} of ${who.key} (${b.id.slice(0, 4)})`;
      const deal = known?.deal ?? this.book.add({ name, kind: 'pay', who, payees: [offer.by], units, note: '', part: PART });
      parts.set(one.id, known ?? { deal, n: p.n, agreed: null, sure: null, signedAt: 0n });
      // They were told no, and that signature is gone. What they sign now is a new one, for what it costs now.
      if (deal.no !== null) {
        [deal.no, deal.units] = [null, units];
        this.most.delete(deal);
        deal.amounts.splice(0, Infinity, units);
      } else if (!deal.amounts.includes(units)) deal.amounts.push(units);
      this.looksAt(deal, one, units);
      if (p.covers !== null) this.coversOnce(b, p.id, p.covers);
      return deal;
    });
    for (const { id } of some) {
      const part = parts.get(id);
      if (part !== undefined) part.signedAt = BigInt(this.town.world.seconds);
    }
    const signatures = await Promise.all(some.map(async (one) => ({ id: one.id, signature: await signWords(who, one) })));
    const own = some.flatMap(({ id }) => parts.get(id) ?? []);
    const agreed = () => {
      for (const part of own) if (part.deal.yes) part.sure = units;
    };
    await this.hands(b, deals, { record: this.either(b, call.BUY_SIGN, call.OPEN_BUY_SIGN), id: b.id, signatures, agreed });
  }
  private coversOnce(b: Buy, id: string, covers: { from: string; until: string }): void {
    for (const [other, had] of b.covers)
      if (other !== id)
        this.book.must(
          '1 once',
          had.until <= covers.from || covers.until <= had.from,
          () => `${b.who.key} is to pay ${b.offer.marker} twice for the days from ${covers.from}`,
        );
    b.covers.set(id, covers);
  }
  /** Every field of what they are about to sign. */
  private looksAt(deal: Deal, { typedData }: call.ToSign, units = deal.units): void {
    const [to] = deal.payees;
    const { message: m, primaryType, domain } = typedData;
    const { book, usdc } = this.town;
    const fits =
      primaryType === 'TransferWithAuthorization' &&
      domain.chainId === book.world.chainId &&
      lower(hexOf(domain.verifyingContract)) === lower(usdc.address) &&
      lower(hexOf(m.from ?? '0x')) === deal.who.address &&
      lower(hexOf(m.to ?? '0x')) === to?.address &&
      m.value === units.toString();
    book.must(
      '2 as signed',
      fits,
      () => `${deal.name} is ${usd(units)} to ${to?.key}, and its words say ${primaryType} ${JSON.stringify(m)}`,
    );
    book.number(deal, {
      nonce: hexOf(m.nonce ?? '0x'),
      validAfter: BigInt(m.validAfter ?? 0),
      validBefore: BigInt(m.validBefore ?? 0),
    });
  }
  /** The signatures go to the service, sometimes twice at once. What it says to that is held against what then happens. */
  private async hands(
    by: Asker,
    deals: readonly Deal[],
    { record, id, signatures, agreed }: { record: Procedure; id: string; signatures: readonly call.Signed[]; agreed?: () => void },
  ): Promise<void> {
    const { dice, world } = this.town;
    const { book } = this;
    const { who } = by;
    const names = deals.map((d) => d.name).join(', ');
    for (const deal of deals) this.never.delete(deal);
    const once = () => {
      const asked = world.newest;
      const fresh = book.presses(deals);
      const done = (heard: Heard): void => {
        for (const d of deals) d.handing--;
        if (heard.is === 'no') for (const d of deals) if (!d.yes && d.handing === 0) d.no = heard.code;
        // Whoever keeps the promises hasn't answered yet, so each payment says for itself whether it is agreed to.
        const isAgreed = heard.is === 'yes' && this.agreed(heard.json, signatures, deals);
        book.say(
          `${who.key} signed ${names}: ${heard.is === 'no' ? heard.code : heard.is}${heard.is === 'yes' && !isAgreed ? ', and waits' : ''}`,
        );
        if (heard.is === 'yes') agreed?.();
        if (!isAgreed || fresh.length === 0) return;
        book.agrees(fresh);
        book.taken(who, asked, { what: names, deals: fresh });
      };
      return this.front.ask(by, record, { at: { id }, body: { signatures }, done });
    };
    const heard = await Promise.all(dice.chance(0.12) ? [once(), once()] : [once()]);
    if (heard.every((h) => h.is === 'nothing') && dice.chance(0.5)) await once();
  }
  /** It is agreed to: it goes, or is there, or only waits for something else than for that yes. */
  private isTaken({ state, why }: Pick<Told, 'state' | 'why'>, isBack: boolean): boolean {
    if (['sending', 'arrived', 'paid'].includes(state)) return true;
    // What goes back is asked for only once the payment itself is there for good. Until it goes, nobody has said yes to it.
    if (isBack && this.town.services.has('svc-money')) return false;
    return ['planned', 'held'].includes(state) && why !== 'paused';
  }
  /** Whether all that they signed is taken, as the answer to it says. */
  private agreed(json: unknown, signatures: readonly call.Signed[], deals: readonly Deal[]): boolean {
    const purchase = call.purchaseSchema.safeParse(json);
    const states = purchase.success ? purchase.data.payments : [call.backSchema.parse(json)];
    let all = true;
    signatures.forEach(({ id }, i) => {
      const p = purchase.success ? states.find((one) => one.id === id) : states[0];
      const deal = deals[i];
      if (deal === undefined || p === undefined) throw new Error('an answer without what was signed');
      if (this.isTaken(p, deal.isBack)) deal.yes = true;
      else all = false;
    });
    return all;
  }

  /** `only`: they close the page before they sign that nobody else can take it either. */
  private async stop(b: Buy, only = this.town.dice.chance(0.1)): Promise<void> {
    if (b.parts.size === 0) return;
    b.isStopped = true;
    const heard = await this.front.ask(b, this.either(b, call.BUY_STOP, call.OPEN_BUY_STOP), { at: { id: b.id }, body: {} });
    this.book.say(`${b.who.key} stops ${b.offer.marker} (${b.id.slice(0, 4)}): ${heard.is === 'no' ? heard.code : heard.is}`);
    if (heard.is !== 'yes') return;
    for (const deal of this.ahead(b)) if (deal.handing === 0) this.never.add(deal);
    const { toSign } = call.wordsSchema.parse(heard.json);
    for (const { id, typedData: d } of toSign) {
      const number = lower(hexOf(d.message.nonce ?? '0x'));
      this.book.must(
        '2 as signed',
        d.primaryType === 'CancelAuthorization' && b.parts.get(id)?.deal.numbers.includes(number) === true,
        () => `to stop ${b.offer.marker} ${b.who.key} was to sign ${d.primaryType} ${JSON.stringify(d.message)}`,
      );
    }
    if (toSign.length === 0 || only) return;
    const signatures = await Promise.all(toSign.map(async (one) => ({ id: one.id, signature: await signWords(b.who, one) })));
    const said = await this.front.ask(b, this.either(b, call.BUY_STOP_SIGN, call.OPEN_BUY_STOP_SIGN), {
      at: { id: b.id },
      body: { signatures },
    });
    if (said.is === 'yes') this.purchase(b, call.purchaseSchema.parse(said.json));
  }
  /** Somebody else tries the id of a purchase everywhere, signed in or as a browser of their own. */
  private async snoop(b: Buy): Promise<void> {
    const { dice, people } = this.town;
    const who = dice.one(people.all.filter((h) => h !== b.who));
    const by: Asker = { who, key: dice.chance(0.5) ? null : randomBytes(32).toString('base64url') };
    const [paid] = [...b.parts.keys()];
    const signatures = [{ id: paid ?? b.id, signature: `0x${'11'.repeat(65)}` }];
    const tries = [
      [call.BUY_READ, call.OPEN_BUY_READ, {}],
      [call.BUY_WORDS, call.OPEN_BUY_WORDS, {}],
      [call.BUY_STOP, call.OPEN_BUY_STOP, {}],
      [call.BUY_SIGN, call.OPEN_BUY_SIGN, { signatures }],
      [call.BUY_STOP_SIGN, call.OPEN_BUY_STOP_SIGN, { signatures }],
    ] as const;
    const [mine, theirs, body] = dice.one(tries);
    const record: Procedure = by.key === null ? mine : theirs;
    const heard = await this.front.ask(by, record, { at: { id: b.id }, body });
    this.book.must('6 private', heard.is !== 'yes', () => `${who.key} could ${record.name} what ${b.who.key} bought`);
    if (paid === undefined || who === b.offer.by) return;
    const body2 = { id: randomUUID(), amount: '0.01', left: usd(b.parts.get(paid)?.deal.units ?? 1n) };
    const back = await this.front.ask(this.me(who), call.BACKS_CREATE, { at: { id: paid }, body: body2 });
    this.book.must('6 private', back.is !== 'yes', () => `${who.key} could give back what ${b.who.key} paid to ${b.offer.by.key}`);
  }

  // ------------------------------------------------------------------ what they are told

  private dealOf = (id: string): Deal | undefined => this.buys.map((b) => b.parts.get(id)?.deal).find((deal) => deal !== undefined);

  /** One purchase as whoever bought it reads it. */
  private purchase(b: Buy, p: call.Purchase): void {
    const { book } = this;
    const name = `${b.offer.marker} as ${b.who.key} reads it`;
    book.must('4 receipts', p.leader.wallet === b.offer.by.address, () => `${name}: it is said to go to ${p.leader.wallet}`);
    const had: string[] = [];
    for (const one of p.payments) {
      const part = b.parts.get(one.id);
      if (part === undefined) {
        book.must('4 receipts', !['arrived', 'paid'].includes(one.state), () => `${name}: ${one.id} is ${one.state}, and nobody signed it`);
        continue;
      }
      // That one began before a start or a no, and was signed since.
      if (one.state === 'to_sign' && !part.deal.yes && part.deal.handing === 0 && p.refused) part.deal.no ??= p.refused;
      const told = { ...one, deal: part.deal, name: `month ${one.n} of ${name}` };
      this.payment(told);
      // It never went, and they keep that time. That is so only where it wasn't their wallet: one that went in and was short all along is theirs.
      if (one.why === 'ours') {
        const { deal } = part;
        book.must(
          '4 receipts',
          this.isOurs(deal),
          () => `${told.name}: said to be our fault, and a block held it or ${b.who.key} had too little all that time`,
        );
        this.excused.add(deal);
      }
      if (this.isTaken(told, false)) part.agreed = unitsOf(one.amount);
      const isTheirs = one.state === 'arrived' || one.state === 'paid' || (this.excused.has(part.deal) && this.isOurs(part.deal));
      if (isTheirs && one.covers !== null) had.push(one.covers.until);
    }
    const [first] = p.payments;
    // Free days end when the first month begins.
    if (first?.covers != null) had.push(first.covers.from);
    book.must(
      '4 receipts',
      p.paidUntil === null || had.includes(p.paidUntil),
      () => `${name}: paid until ${p.paidUntil}, and what came covers ${had.join(', ') || 'nothing'}`,
    );
    const next = p.next;
    if (next === null) return;
    const deals = [...b.parts.values()].map(({ deal }) => deal);
    const isSigned = deals.some((d) => d.validAfter + 1n === BigInt(Date.parse(next.at) / 1000) && d.signed);
    book.must('4 receipts', isSigned, () => `${name}: the next one goes on ${next.at}, and nobody signed that`);
  }
  /** One payment, or money that goes back, as anybody reads it. */
  private payment(p: Told): void {
    const { book } = this;
    const { deal, name, state } = p;
    if (this.isTaken(p, deal.isBack) && deal.handing === 0 && deal.signed && !deal.yes) {
      deal.yes = true;
      book.agrees([deal]);
    }
    // What nobody has a yes for stands there with an older price, and its words with the one that holds.
    book.must(
      '4 receipts',
      !deal.yes || state === 'to_sign' || deal.amounts.includes(unitsOf(p.amount)),
      () => `${name}: ${p.amount}, and it is ${deal.amounts.map(usd).join(' or ')}`,
    );
    book.must('4 receipts', !p.final || FINAL.has(state), () => `${name}: ${state} for good`);
    if (state === 'arrived' || state === 'paid') this.arrived(p);
    const isOver = deal.validBefore <= BigInt(secondOf(book.world.final)) || this.isCancelled(deal);
    book.must(
      '8 a no is a no',
      state !== 'missed' || !p.final || isOver,
      () => `${name}: missed for good, and it can still go until ${deal.validBefore}`,
    );
    if ((state === 'missed' || state === 'stopped') && p.final) deal.over ??= state;
  }
  private arrived({ deal, name, transaction, amount, state }: Told): void {
    const { book } = this;
    const hash = transaction === null ? null : hexOf(transaction.hash);
    const good =
      hash !== null &&
      book.everMoved(hash).some((m) => usd(m.units) === amount && m.nonce !== null && deal.numbers.includes(lower(m.nonce)));
    book.must('4 receipts', good, () => `${name}: ${state} with ${hash}, and no block ever held that`);
    if (state === 'paid' && hash !== null)
      book.must(
        '4 receipts',
        book.world.where(hash)?.final === true,
        () => `${name}: paid for good, and the network can still take it back`,
      );
  }
  /** What came to somebody who sells. */
  private came(who: Human, lines: readonly call.Came[]): void {
    const { book } = this;
    book.must('1 once', new Set(lines.map((c) => c.id)).size === lines.length, () => `${who.key} reads the same payment twice`);
    for (const c of lines) {
      const deal = this.dealOf(c.id);
      const name = `${c.for} from ${c.from} as ${who.key} reads it`;
      if (deal === undefined || !deal.payees.includes(who)) {
        book.complain('4 receipts', `${name}: nobody meant that`);
        continue;
      }
      book.must('4 receipts', !c.stray, () => `${name}: it is said that nobody said yes to it`);
      this.arrived({ ...c, deal, name, state: c.final ? 'paid' : 'arrived', why: null });
      const [amount, back, coming] = [unitsOf(c.amount), unitsOf(c.back), unitsOf(c.backComing)];
      book.must(
        '4 receipts',
        unitsOf(c.left) === amount - back - coming,
        () => `${name}: ${c.left} left of ${c.amount} less ${c.back} and ${c.backComing}`,
      );
      const gave = this.backs.filter((b) => b.of === deal).flatMap((b) => b.deal ?? []);
      const most = gave.filter((d) => book.everPaid(d)).reduce((sum, d) => sum + d.units, 0n);
      book.must('4 receipts', back <= most, () => `${name}: ${c.back} went back, and ${usd(most)} did`);
    }
  }
  private async morning(who: Human): Promise<call.Morning | null> {
    const { book } = this;
    const { dice, world } = this.town;
    // What came within the last day, or since any earlier one.
    const since = new Date((world.seconds - 86_400 * dice.one([1, 30, 400])) * 1000).toISOString();
    const heard = await this.front.ask(this.me(who), call.MORNING_READ, { query: { since } });
    if (heard.is !== 'yes') return null;
    const seen = call.MORNING_READ.output.parse(heard.json);
    this.came(who, seen.came);
    for (const p of seen.buys) {
      const buy = this.buys.find((b) => b.id === p.id);
      if (buy === undefined || buy.who !== who) book.complain('6 private', `${who.key} reads a purchase ${p.id} that isn't theirs`);
      else this.purchase(buy, p);
    }
    const { parts, arrived } = seen;
    if (parts === null || arrived === null || seen.more > 0) return seen;
    const sum = (of: (c: call.Came) => string) => seen.came.reduce((n, c) => n + unitsOf(of(c)), 0n);
    const [got, back] = [sum((c) => c.amount), sum((c) => c.back)];
    book.must(
      '4 receipts',
      parts.got === usd(got) && parts.back === usd(back) && arrived === usd(got - back) && parts.wallet === arrived,
      () => `${who.key} reads ${JSON.stringify(parts)} and ${arrived}, and the lines come to ${usd(got)} less ${usd(back)}`,
    );
    return seen;
  }
  private async sale(o: Offer): Promise<readonly call.Came[]> {
    if (o.code === null) return [];
    const heard = await this.front.ask(this.me(o.by), call.SALE_READ, { at: { code: o.code } });
    if (heard.is !== 'yes') return [];
    const { offer, came } = call.SALE_READ.output.parse(heard.json);
    this.came(o.by, came);
    const got = came.reduce((n, c) => n + unitsOf(c.amount) - unitsOf(c.back), 0n);
    this.book.must('4 receipts', offer.got === usd(got), () => `${o.marker} says it got ${offer.got}, and its lines come to ${usd(got)}`);
    return came;
  }
  /** Whoever sells sees that something hasn't come, and never that somebody froze their account. */
  private async members(o: Offer): Promise<void> {
    if (o.code === null) return;
    const heard = await this.front.ask(this.me(o.by), call.MEMBERS_READ, { at: { id: o.id } });
    if (heard.is !== 'yes') return;
    for (const m of call.MEMBERS_READ.output.parse(heard.json).members)
      this.book.must(
        '6 private',
        m.state !== 'paused' && m.payments.every((p) => p.why !== 'paused'),
        () => `${o.by.key} reads that the payments of ${m.name} are held back`,
      );
  }

  /** Something is sold and bought from the start, so that there is something to give back. */
  begins = async (): Promise<void> => {
    await this.reading(1);
    const { dice, people } = this.town;
    for (let i = 0; i < 2; i++) await this.buy(await this.sells(dice.one(people.all)));
  };
  looks = async (): Promise<void> => {
    await this.reading(0.5);
    this.holds();
    await this.isLetGo();
  };
  private async reading(chance: number): Promise<void> {
    const { dice, people } = this.town;
    await Promise.all(people.all.filter(() => dice.chance(chance)).map((who) => this.morning(who)));
    const some = this.buys.filter(() => dice.chance(chance / 4));
    await Promise.all(some.map((b) => this.read(b)));
  }
  private async read(b: Buy): Promise<call.Purchase | null> {
    const heard = await this.front.ask(b, this.either(b, call.BUY_READ, call.OPEN_BUY_READ), { at: { id: b.id } });
    if (heard.is !== 'yes') return null;
    const purchase = call.purchaseSchema.parse(heard.json);
    this.purchase(b, purchase);
    return purchase;
  }
  /** By this block they had missed an earlier month, so nobody takes this one from them any more. */
  private isOut = (deal: Deal, block: Block): boolean => {
    // Nothing is taken for what its seller has ended.
    const its = this.buys.find((b) => [...b.parts.values()].some((m) => m.deal === deal));
    if (its?.offer.isEnded === true && this.book.moved(deal).length === 0) return true;
    const months = this.buys.find((b) => b.offer.kind === 'member' && [...b.parts.values()].some((m) => m.deal === deal))?.parts.values();
    const all = months ? [...months] : [];
    const own = all.find((m) => m.deal === deal);
    return all.some(
      ({ n, deal: d }) =>
        n < (own?.n ?? 0) &&
        d.signed &&
        d.no === null &&
        (own?.signedAt ?? 0n) < d.validBefore &&
        d.validBefore <= BigInt(secondOf(block)) &&
        this.book.moved(d).length === 0,
    );
  };
  /**
   * Whoever missed a month is out, and isn't charged for a later one that they had signed before that. Only one that never went through our own fault puts
   * nobody out: the network has to allow that, and they have to have read it.
   */
  private async isLetGo(): Promise<void> {
    const { book } = this;
    for (const b of this.buys) {
      if (b.offer.kind !== 'member') continue;
      const months = [...b.parts.values()].sort((x, y) => x.n - y.n);
      for (const [i, { deal, signedAt }] of months.entries()) {
        if (book.moved(deal).length === 0) continue;
        const missed = months
          .slice(0, i)
          .map((month) => month.deal)
          .filter((d) => d.signed && d.no === null && d.validBefore < deal.validAfter && signedAt < d.validBefore && !book.everPaid(d));
        const theirs = missed.find((d) => !this.isOurs(d));
        book.must('5 off', theirs === undefined, () => `${deal.name} left, and ${theirs?.name} before it never did: they were out by then`);
        if (missed.some((d) => !this.excused.has(d))) await this.read(b);
        const untold = missed.find((d) => !this.excused.has(d));
        book.must('5 off', untold === undefined, () => `${deal.name} left, and nobody was told why ${untold?.name} before it never did`);
      }
    }
  }
  /** What the network says about all of it together. */
  private holds(): void {
    const { book } = this;
    const paid = (deal: Deal): bigint => book.paidBy(deal) ?? 0n;
    for (const deal of this.never) book.must('5 off', paid(deal) === 0n, () => `${deal.name} left, and ${deal.who.key} had stopped it`);
    const rising = new Set(
      this.offers.flatMap((o) => this.dealsOf(o).filter((d) => [...o.changing].some((units) => units > (this.most.get(d) ?? units)))),
    );
    for (const [deal, most] of this.most)
      if (rising.has(deal)) continue;
      else book.must('2 as signed', paid(deal) <= most, () => `${usd(paid(deal))} left for ${deal.name}, and it cost ${usd(most)} by then`);
    for (const deal of new Set(this.backs.map((b) => b.of))) {
      const back = this.backs.filter((b) => b.of === deal).reduce((sum, b) => sum + (b.deal === null ? 0n : paid(b.deal)), 0n);
      book.must('2 as signed', back <= paid(deal), () => `${usd(back)} of ${deal.name} went back, and ${usd(paid(deal))} came`);
    }
    for (const o of this.offers) {
      if (o.kind !== 'invoice' && o.kind !== 'sale') continue;
      const times = this.buys.filter((b) => b.offer === o && [...b.parts.values()].some(({ deal }) => paid(deal) > 0n));
      book.must('1 once', times.length <= 1, () => `${o.marker} is paid by ${times.map((b) => b.who.key).join(' and ')}`);
    }
  }

  // ------------------------------------------------------------------ the end of the day

  /**
   * What somebody signed for more than it costs by now stays in the wallet until they have signed what it costs. So in the end each seller says once more what
   * it costs, and whoever still wants it signs that. Then it has to go like everything else.
   */
  async catchesUp(): Promise<void> {
    // Also what waits without a yes: whoever keeps the promises may only have been away when they signed it.
    const mayGo = (d: Deal): boolean => d.signed && d.no === null && this.book.moved(d).length === 0;
    for (const o of this.offers) {
      const isDear = (b: Buy): boolean =>
        [...b.parts.values()].some(({ deal, agreed }) => mayGo(deal) && (agreed ?? deal.units) > least(o.prices));
      const all = (): Buy[] => this.buys.filter((b) => b.offer === o && !b.isStopped && isDear(b));
      if (o.isEnded || o.code === null || all().length === 0) continue;
      await this.price(o, least(o.prices));
      // The day of the next one comes first, now and then: it costs less by now, so it may not go for what they had signed.
      const { dice, world, rounds } = this.town;
      const [next] = all()
        .flatMap((b) => this.ahead(b))
        .sort((x, y) => Number(x.validAfter - y.validAfter));
      if (next !== undefined && dice.chance(0.5)) {
        if (next.validAfter + 5n > BigInt(world.seconds)) await world.jump(Number(next.validAfter) + 5 - world.seconds);
        await world.blocks(1);
        await rounds();
        await rounds();
        await world.blocks(1);
        this.holds();
      }
      // Right after a start it hasn't seen the network yet and says so, and then they press again.
      for (let i = 0; i < 6 && all().length > 0; i++) {
        await this.town.rounds();
        for (const b of all()) await this.goesOn(b, { all: true });
      }
    }
  }
  /** By what people did and what the network has, and never by what the service says. */
  endedBy(deal: Deal): string | undefined {
    const { book } = this;
    const back = this.backs.find((b) => b.deal === deal);
    if (back !== undefined) return book.moved(back.of).length === 0 ? 'what it gives back never came' : undefined;
    const buy = this.buys.find((b) => [...b.parts.values()].some((part) => part.deal === deal));
    if (buy === undefined) return undefined;
    const n = [...buy.parts.values()].find((part) => part.deal === deal)?.n ?? 0;
    const before = [...buy.parts.values()].filter((part) => part.n < n).map((part) => part.deal);
    const wentBack = (d: Deal) =>
      this.backs.filter((b) => b.of === d).reduce((sum, b) => sum + ((b.deal && book.paidBy(b.deal)) ?? 0n), 0n) >= (book.paidBy(d) ?? 1n);
    if (buy.isStopped) return 'they stopped it';
    if (buy.offer.isEnded) return 'its seller ended it';
    // Whoever has missed a month, or got it back, is out, and is never charged for a later one.
    return before.some((d) => book.moved(d).length === 0 || wentBack(d)) ? 'a month before it never came' : undefined;
  }
  async unsettled(): Promise<string[]> {
    const left: string[] = [];
    for (const b of this.buys) {
      if (b.parts.size === 0) continue;
      const seen = await this.read(b);
      if (seen === null) return [`${b.who.key} hears nothing about ${b.offer.marker}`];
      for (const p of seen.payments) {
        if (p.final || p.state === 'to_sign') continue;
        // These wait for a day, or for their own time to be over.
        const waits = p.state === 'planned' || p.state === 'stopping';
        left.push(`${b.offer.marker} ${p.n} of ${b.who.key} ${waits ? 'is planned' : `is ${p.state}, ${p.why}`}`);
      }
    }
    for (const b of this.backs) {
      if (b.deal === null) continue;
      const heard = await b.make();
      if (heard.is !== 'yes') return [`${b.by.key} hears nothing about ${b.deal.name}`];
      const { back } = call.BACKS_CREATE.output.parse(heard.json);
      this.backHeard(b, back);
      if (back.final || back.state === 'to_sign') continue;
      // Whoever has turned everything off gives nothing back either, until its time is over.
      const waits = back.state === 'stopping' || (back.why === 'paused' && this.book.wardOf(b.by).off.now);
      left.push(`${b.deal.name} ${waits ? 'is planned' : `is ${back.state}, ${back.why}`}`);
    }
    return left;
  }
  /** All is over: whoever sells is told of everything that came, and whoever bought of everything they paid. */
  async last(): Promise<void> {
    const { book } = this;
    this.holds();
    await this.isLetGo();
    for (const o of this.offers) {
      if (o.code === null) continue;
      const heard = await this.front.ask(this.me(o.by), call.SALE_READ, { at: { code: o.code } });
      if (heard.is !== 'yes') {
        book.complain('7 settles', `${o.by.key} can't read ${o.marker} in the end: ${JSON.stringify(heard)}`);
        continue;
      }
      const { came } = call.SALE_READ.output.parse(heard.json);
      this.came(o.by, came);
      const told = new Map(came.map((c) => [c.id, c]));
      for (const b of this.buys.filter((one) => one.offer === o))
        for (const [id, { deal }] of b.parts) {
          if (book.paidBy(deal) === null) continue;
          const line = told.get(id);
          const back = this.backs.filter((x) => x.of === deal).reduce((sum, x) => sum + ((x.deal && book.paidBy(x.deal)) ?? 0n), 0n);
          book.must('4 receipts', line !== undefined, () => `${o.by.key} isn't told that ${deal.name} came`);
          book.must(
            '4 receipts',
            line === undefined || line.back === usd(back),
            () => `${deal.name}: ${line?.back} is said to be back, and it is ${usd(back)}`,
          );
        }
    }
    for (const b of this.buys) {
      if (b.parts.size === 0) continue;
      const seen = await this.read(b);
      for (const p of seen?.payments ?? []) {
        const deal = b.parts.get(p.id)?.deal;
        if (deal === undefined) continue;
        const paid = book.paidBy(deal);
        book.must('4 receipts', (paid !== null) === (p.state === 'paid'), () => `${deal.name} is ${p.state} in the end, for ${b.who.key}`);
        // Never less than its seller ever asked for it.
        book.must(
          '2 as signed',
          paid === null || paid >= least(b.offer.prices),
          () => `${deal.name}: ${usd(paid ?? 0n)} came, and it never cost less than ${usd(least(b.offer.prices))}`,
        );
        // Whatever ended it, nobody is left waiting for it.
        const isOver = p.final && (p.state === 'stopped' || p.state === 'missed');
        book.must(
          '7 settles',
          paid !== null || !deal.yes || isOver,
          () =>
            `${deal.name} never left, because ${this.endedBy(deal) ?? 'its time was over'}, and ${b.who.key} reads ${p.state}, ${p.why}`,
        );
      }
    }
  }
}

/** What is said about one payment, whoever it is said to. */
interface Told {
  readonly deal: Deal;
  readonly name: string;
  readonly amount: string;
  readonly state: call.PaymentState;
  readonly why: call.Why | null;
  readonly final: boolean;
  readonly transaction: { readonly hash: string } | null;
}
