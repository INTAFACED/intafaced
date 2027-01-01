import { setTimeout as sleep } from 'node:timers/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hexOf } from '@intafaced/feature-kit';
import * as call from '@intafaced/get-paid-contract';
import { lower, secondOf, type Block } from '@intafaced/pretend-chain';
import { lowest, SOON, unitsOf, usd, type Book, type Deal, type Ending, type Press } from '../book.js';
import { Setting } from '../bank/past.js';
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
  /** So many days are free for whoever is new. */
  readonly freeDays: number;
  readonly every: 'week' | 'month' | null;
  /** Every price that its seller ever asked for, whether or not they heard that it holds. */
  readonly prices: bigint[];
  /** What it can have cost at each of the network's seconds. Where nobody knows which of two holds, both. */
  readonly costs: Setting<bigint>;
  code: string | null;
  /** Every change of its price that hasn't been answered yet: a late one can still come in. And how many there have been. */
  readonly changing: Set<bigint>;
  changes: number;
  /** Its seller has said that it is over. From then on nobody is charged. */
  isEnded: boolean;
  /** A press that ends it got to the service: whoever is told after that that it is over already has heard it. */
  isEndThere: boolean;
  /** When the answer to that came. Null: they never heard one. */
  endedAt: number | null;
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
  /** When they signed it last, in the network's seconds. And when they pressed for it first: of a press without an answer nobody knows whether it got there. */
  signedAt: bigint;
  pressedAt: bigint | null;
  /** It cost less than they had signed for, they asked what there is to sign, and the last time this one wasn't there. */
  isUnshown: boolean;
}
/** One thing that somebody buys: a payment, or a row of months. */
interface Buy extends Asker {
  readonly id: string;
  readonly offer: Offer;
  readonly make: () => Promise<Heard>;
  readonly parts: Map<string, Month>;
  /** They have said stop. */
  isStopped: boolean;
  /** When an answer to that came last. Null: they never heard one. */
  stoppedAt: number | null;
  /** They heard that it is stopped. Who didn't presses it once more, sooner or later. */
  isStopHeard: boolean;
  /** They pay from an exchange. Their page made a wallet for this one purchase, and the money comes to it later. When it did, once it has. */
  readonly byExchange: boolean;
  funded: bigint | null;
  /** When they first read what there is to sign. Null: they never did. */
  readAt: number | null;
}
const DAY = 86_400n;
/** So long after its first day a later month can still be taken, whatever its signature says. */
const GRACE: Readonly<Record<string, bigint>> = { week: DAY, month: 3n * DAY };
/** Whoever is let in before the first payment came, and then has too little for so many seconds, is out. */
const TRUST_S = 180;
/** Money from an exchange has to be there this long before its signature is over, so that it can still be sent. */
const LAST_HOUR_S = 3_600;

/** Who heard that it isn't enough, for what, and since when they had asked. */
interface Short {
  readonly who: Human;
  readonly costs: readonly bigint[];
  readonly what: string;
  readonly first: Block;
  readonly from: number;
}
/** Money that a seller gives back. */
interface Back {
  readonly id: string;
  readonly by: Human;
  readonly of: Deal;
  readonly make: () => Promise<Heard>;
  deal: Deal | null;
}

const FINAL = new Set<call.PaymentState>(['paid', 'stopped', 'missed']);
const least = (all: readonly bigint[]): bigint => all.reduce((a, b) => (a < b ? a : b));

/** What a random day meets once in hundreds, built on purpose. */
const SCENES = [
  'a refund waits for a payment that a block took back',
  'a lower price is never signed',
  'a lower price is signed, and the days go by',
] as const;

export const GET_PAID: PartKind = {
  name: PART,
  service: 'svc-get-paid',
  asks: ['svc-money'],
  givesBack: true,
  scenes: SCENES,
  opens: {
    name: 'paying from an exchange',
    file: 'buys.js',
    from: 'later && (app.practice === null || asked.invite',
    by: 'later && (asked.invite',
  },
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

const UNSURE = ['get_paid.network_unseen', 'get_paid.account_unseen'];

/** How people sell and buy by links: `services/svc-get-paid`, by its written calls and as its pages sign. */
export class GetPaid implements Part {
  readonly front: Front<Asker>;
  readonly acts: readonly Act[];
  private readonly offers: Offer[] = [];
  private readonly buys: Buy[] = [];
  private readonly backs: Back[] = [];
  /** They pay by a link and have no account. */
  private readonly strangers: readonly Human[];
  /** Somebody can sign for a year ahead, and a page looks back on one. So on some days nothing is sold for more than weeks, and all of it stays in sight. */
  private readonly isNear: boolean;
  private count = 0;
  /** They heard that these never go, and signed nothing since. */
  private readonly never = new Set<Deal>();
  /** They heard that it costs this much, before the day that these begin. */
  private readonly most = new Map<Deal, bigint>();
  /** They heard that these didn't come through our own fault, so they stay in without having paid them. Nothing is waived for it: `isOurs` decides. */
  private readonly excused = new Set<Deal>();
  private readonly handed = new Set<Deal>();
  /** Due while everything of theirs was frozen, and never handed in by then: none of these goes before they have said that they want it now. */
  private readonly mustWait = new Set<Deal>();
  /** They read last that these don't go any more, though not for good yet, and nobody had handed them in. Their money is free again for something else. */
  private readonly letGo = new Set<Deal>();
  /** They read that a freeze kept these back, and haven't said yes to them since. */
  private readonly kept = new Set<Deal>();
  /** Each time that its buyer said that they want it now, in their order. Only they can sign it. `isNo`: that was refused. */
  private readonly saidNow = new Map<Deal, { isNo: boolean }[]>();
  /** The first of the days that each is for, as its buyer read it last. Nothing leaves before that, also where it was signed for an earlier moment. */
  private readonly daysFrom = new Map<Deal, bigint>();
  /** They don't look at their page again, whatever it asks of them. Only a scene says so. */
  private readonly away = new Set<Buy>();
  handsIn(deal: Deal): void {
    if (deal.part !== PART) return;
    this.book.must(
      '5 off',
      !this.mustWait.has(deal) || deal.stopping,
      () => `${deal.name} was due while everything of ${deal.who.key} was frozen, and went without a new yes`,
    );
    this.book.must(
      '5 off',
      !this.letGo.has(deal),
      () => `${deal.name} went, and ${deal.who.key} had read that it doesn't go any more: ${deal.said}`,
    );
    this.handed.add(deal);
    this.book.asked(deal);
  }
  private freezes(who: Human, is: boolean): void {
    const now = BigInt(this.town.world.seconds);
    for (const d of this.book.deals) {
      if (d.part !== PART || d.who !== who || !d.signed || d.no !== null || this.book.everUsed(d)) continue;
      const isDue = d.validAfter + 60n < now;
      // Whoever never heard that it was taken signs it once more, and that is their new yes.
      if (!is && isDue && d.yes && d.handing === 0 && !this.handed.has(d) && !d.stopping) this.mustWait.add(d);
      // What begins only after the freeze goes as it was to.
      if (d.held !== 'surely') d.held = is || d.validAfter <= now + 60n ? 'maybe' : null;
    }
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
   * be taken. Whoever was short all that time has missed it, whatever the service calls it. A block that the network took back holds nothing any more.
   */
  private isOurs = (deal: Deal): boolean =>
    !this.book.moved(deal).some(({ final }) => final) && (!this.handed.has(deal) || this.hadIt(deal));
  /** Whether the token has put its number out of use, on whichever branch. */
  private isCancelled = (deal: Deal): boolean => this.book.everUsed(deal) && !this.book.everPaid(deal);

  constructor(
    private readonly town: Town,
    stations: readonly Station[],
  ) {
    const { book, people, services, dice } = town;
    this.isNear = dice.chance(0.5);
    this.strangers = ['eve', 'fay'].map((name) => people.guest(name));
    if (services.has('svc-money')) book.asksFirst.add(PART);
    else book.soon = -1n;
    book.ended.push(this.isOut);
    people.onFreeze.push((whose, is) => this.freezes(whose, is));
    this.front = new Front(town, {
      prefix: 'get_paid',
      stations,
      proof: ({ who, key }) => (key === null ? people.door.says(who.key) : { [call.BUYER_KEY_HEADER]: key }),
      nameOf: ({ who, key }) => (key === null ? who.key : `a browser of ${who.key}`),
      // An earlier press of the same can be on its way through the service, so these promise nothing.
      unsure: UNSURE,
      reads: ({ who }, about, said) => {
        book.reads(who, about, said);
        const isDenied = UNSURE.some((code) => said.answer.includes(code)) && /nothing (was|has been) (sent|taken)/i.test(said.answer);
        book.must(
          '4 receipts',
          !isDenied,
          () => `${who.key} hears in ${about} that nothing was sent, from somebody who can't know: ${said.answer}`,
        );
      },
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
      { weight: 5, does: some(offers, (o) => this.fromExchange(o)) },
      {
        weight: 7,
        does: some(
          () => this.buys.filter((b) => b.byExchange && b.funded === null && b.parts.size > 0),
          (b) => this.funds(b),
        ),
      },
      {
        weight: 4,
        does: some(
          () => this.offers.filter((o) => this.freeDays(o) > 0n),
          (o) => this.freeAgain(o),
        ),
      },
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
        // Seldom by chance alone: it needs an account, a month that is still ahead, and a look at it before its time is over.
        weight: 3,
        does: some(
          () => this.buys.filter((b) => b.who.hasAccount && b.key === null && !b.who.frozen.now && this.ahead(b).length > 0),
          (b) => this.nextMonth(b, 'freezes'),
        ),
      },
      {
        weight: 5,
        does: some(
          () => this.buys.filter(this.hasMonths),
          (b) => this.dearer(b),
        ),
      },
    ];
  }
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
  private async sells(by: Human, most?: bigint, as?: Pick<Offer, 'kind' | 'every' | 'freeDays'>): Promise<Offer> {
    const { dice, world } = this.town;
    const kind =
      as !== undefined
        ? as.kind
        : most === undefined
          ? dice.one(['once', 'once', 'member', 'member', 'member', 'invoice', 'sale'] as const)
          : 'once';
    const [id, marker] = [randomUUID(), this.marker()];
    const units = most ?? (kind === 'sale' ? BigInt(dice.whole(1, 4_000)) * 10_000n : this.amount());
    const every = as?.every ?? (this.isNear ? 'week' : dice.one(['week', 'month'] as const));
    const freeDays = as !== undefined ? as.freeDays : kind === 'member' && dice.chance(0.4) ? dice.whole(1, 9) : 0;
    const more = {
      once: {},
      sale: { shop: 'A shop' },
      member: { every, freeDays },
      invoice: {
        to: 'Somebody',
        lines: [{ words: 'Work', count: 1, each: usd(units) }],
        dueAt: new Date((world.seconds + dice.one([600, 90_000, 900_000])) * 1000).toISOString(),
      },
    }[kind];
    const body = { id, title: marker, amount: usd(units), kind, ...more };
    this.book.secret(id, `the id of what ${by.key} sells`, (h) => h === by);
    const make = () => this.front.ask(this.me(by), call.OFFERS_CREATE, { body });
    const fixed = { id, by, kind, marker, make, freeDays, every: kind === 'member' ? every : null };
    const offer: Offer = {
      ...fixed,
      prices: [units],
      costs: new Setting(units),
      changing: new Set(),
      changes: 0,
      code: null,
      isEnded: false,
      isEndThere: false,
      endedAt: null,
    };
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
    const { world } = this.town;
    if (o.kind === 'once' || o.kind === 'member') o.prices.push(units);
    const [before, wasChanging] = [(o.changes += 1), o.changing.size > 0];
    o.changing.add(units);
    let change: ReturnType<typeof o.costs.begins> | undefined;
    const goes = (): void => void (change = o.costs.begins(units, world.seconds));
    const done = (said: Heard): void => {
      o.changing.delete(units);
      o.changes += 1;
      if (said.is === 'no') change?.never();
      // Of two at once either can hold, and so can the one before them.
      if (said.is === 'yes' && !wasChanging && o.changes === before + 1) change?.over(world.seconds);
      // Once it costs more again, whoever signed something between the two pays what they signed.
      if (said.is === 'no') return;
      for (const deal of this.dealsOf(o)) if ((this.most.get(deal) ?? units) < units) this.most.delete(deal);
    };
    const heard = await this.front.ask(this.me(o.by), call.OFFER_CHANGE, { at: { id: o.id }, body: { amount: usd(units) }, goes, done });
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
    await this.says(o, this.town.dice.one(['open', 'closed', 'closed', 'ended'] as const));
  }
  private async says(o: Offer, state: 'open' | 'closed' | 'ended'): Promise<void> {
    const [was, wasThere] = [o.isEnded, o.isEndThere];
    if (state === 'ended') o.isEnded = true;
    const goes = (): void => void (state === 'ended' && (o.isEndThere = true));
    const heard = await this.front.ask(this.me(o.by), call.OFFER_CHANGE, { at: { id: o.id }, body: { state }, goes });
    this.book.say(`${o.marker} is ${state}: ${heard.is === 'no' ? heard.code : heard.is}`);
    if (state !== 'ended') return;
    if (heard.is === 'yes' || (heard.is === 'no' && heard.code === 'get_paid.over' && wasThere)) o.endedAt ??= Date.now();
    // Refused, and nobody had ended it before: it goes on.
    else if (heard.is === 'no' && !was) o.isEnded = false;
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
    b.deal.gives = b.of;
    this.looksAt(b.deal, one);
    const signatures = [{ id: one.id, signature: await signWords(b.by, one) }];
    await this.hands(this.me(b.by), [b.deal], { record: call.BACK_SIGN, id: b.id, signatures });
  }
  private backHeard(b: Back, back: call.Back): void {
    if (b.deal === null) return;
    this.payment({ ...back, deal: b.deal, name: `${b.deal.name} as ${b.by.key} reads it` });
  }

  // ------------------------------------------------------------------ what buyers do

  private async buy(o: Offer, whom?: Human, { later = false, leaves = false } = {}): Promise<Buy | undefined> {
    const { dice, people } = this.town;
    const code = await this.linkOf(o);
    if (code === null) return undefined;
    const id = randomUUID();
    const isOpen = whom === undefined ? dice.chance(0.35) : !whom.hasAccount;
    const own = people.all.filter((h) => h !== o.by);
    // Mostly somebody without an account, and now and then somebody who has one and doesn't sign in.
    const who = whom ?? dice.one(isOpen && dice.chance(0.8) ? this.strangers : own);
    const key = isOpen ? randomBytes(32).toString('base64url') : null;
    const by: Asker = { who, key };
    const make = () =>
      key === null
        ? this.front.ask(by, call.BUYS_CREATE, { at: { code }, body: { id } })
        : this.front.ask(by, call.OPEN_BUYS_CREATE, {
            at: { code },
            body: { id, wallet: who.address, name: who.key, ...(later ? { later } : {}) },
          });
    this.book.secret(id, `the id of what ${who.key} buys`, (h) => h === who);
    if (key !== null) this.book.secret(key, `the key of what ${who.key} buys`, (h) => h === who);
    const buy: Buy = {
      ...by,
      id,
      offer: o,
      make,
      parts: new Map(),
      isStopped: false,
      stoppedAt: null,
      isStopHeard: false,
      byExchange: later,
      funded: null,
      readAt: null,
    };
    this.buys.push(buy);
    this.book.say(`${who.key} opens ${o.marker}${key === null ? '' : ' without signing in'}${later ? ' and pays from an exchange' : ''}`);
    await this.goesOn(buy, { isNew: true, leaves });
    return buy;
  }
  /** An exchange can only send. So the page makes a wallet for this purchase alone and signs with it while there is nothing in it. */
  private async fromExchange(o: Offer): Promise<void> {
    if (o.code === null) return;
    const { dice, people } = this.town;
    const b = await this.buy(o, people.guest(`address ${++this.count}`), { later: true });
    if (b !== undefined && b.parts.size > 0 && dice.chance(0.4)) await this.funds(b);
  }
  /** The exchange sends it: at once or hours later, all of it, or too little and then the rest. */
  private async funds(b: Buy): Promise<void> {
    const { dice, people, usdc, world, book, rounds } = this.town;
    if (dice.chance(0.6)) await world.jump(dice.whole(1, 30) * 3_600);
    const costs = least([...b.parts.values()].map(({ deal }) => deal.units));
    const months = BigInt(dice.whole(1, 3));
    const sends = dice.chance(0.15) ? [costs / 2n, costs - costs / 2n] : [costs * months + BigInt(dice.whole(0, 9))];
    for (const units of sends) {
      const from = people.all.find((h) => usdc.units(h.address) >= units);
      if (units === 0n || from === undefined) continue;
      book.elsewhere.add(usdc.pay(from.address, b.who.address, units));
      book.say(`${usd(units)} from an exchange for ${b.offer.marker} (${b.id.slice(0, 4)})`);
      b.funded = BigInt(world.seconds);
      await world.blocks(dice.whole(1, 3));
      await rounds();
    }
    await this.read(b);
  }
  private freeDays = (o: Offer): bigint => BigInt(o.freeDays);
  /** Whoever had their free days here tries for more of them: they stop, and open the link again. Or they leave it open for a day before they sign. */
  private async freeAgain(o: Offer): Promise<void> {
    const { dice, world, rounds } = this.town;
    const had = this.buys.filter((b) => b.offer === o && !b.byExchange && [...b.parts.values()].some(({ deal }) => deal.yes));
    const [old] = had.slice(-1);
    if (old === undefined || dice.chance(0.3)) {
      const b = await this.buy(o, undefined, { leaves: true });
      if (b === undefined) return;
      await world.jump(dice.whole(1, 9) * 43_200);
      const then = world.seconds;
      // Once that day is final and every service goes by it, nobody can count from before it any more.
      await world.blocks(16);
      await rounds();
      await rounds();
      if (!(await this.goesBy(then, o.by))) return;
      return this.goesOn(b, { all: dice.chance(0.5) });
    }
    if (!old.isStopped) await this.stop(old);
    if (dice.chance(0.5)) await world.jump(o.freeDays * 86_400);
    await rounds();
    await this.buy(o, old.who);
  }
  /** Whether the service says that it has seen this second. With two of them the answer comes from either, so several in a row have to say it. */
  private async goesBy(second: number, who: Human): Promise<boolean> {
    for (let [tries, good] = [0, 0]; tries < 30; tries++) {
      const heard = await this.front.ask(this.me(who), call.MORNING_READ, { query: { since: new Date(second * 1000).toISOString() } });
      const asOf = heard.is === 'yes' ? call.MORNING_READ.output.parse(heard.json).asOf : null;
      if (asOf === null || Date.parse(asOf) < second * 1000) {
        good = 0;
        await this.town.rounds();
      } else if (++good === 6) return true;
    }
    return false;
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
  private async nextMonth(b: Buy, sure?: 'freezes'): Promise<void> {
    const { dice, people, book, world, rounds } = this.town;
    const [next] = this.ahead(b).sort((x, y) => Number(x.validAfter - y.validAfter));
    if (next === undefined) return;
    const how = sure ?? dice.one(['freezes', 'freezes', 'stops', 'costs less', 'costs less', 'is short', 'is short', 'nothing'] as const);
    if (how === 'freezes' && b.who.hasAccount && !b.who.frozen.now) people.freeze(b.who, true);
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
    if (how === 'freezes' && b.who.hasAccount && (sure !== undefined || dice.chance(0.6))) {
      people.freeze(b.who, false);
      // Whoever opens it again mostly looks at once at what it kept back, and wants that month after all.
      if (dice.chance(0.7)) {
        await rounds();
        await this.goesOn(b, { all: true });
      }
    }
    if (dice.chance(0.5)) await world.blocks(2);
  }
  /** They get what there is to sign, look at it and sign all of it or the first months. */
  private async goesOn(b: Buy, { isNew = false, all = false, leaves = false } = {}): Promise<void> {
    const { dice, world } = this.town;
    const [first, from, asked] = [world.newest, Date.now(), world.seconds];
    const words =
      isNew || b.parts.size === 0
        ? await b.make()
        : await this.front.ask(b, this.either(b, call.BUY_WORDS, call.OPEN_BUY_WORDS), { at: { id: b.id }, body: {} });
    if (words.is !== 'yes') {
      if (words.is === 'no') this.noToWords(b, words.code, { first, from });
      if (words.is === 'no') this.shows(b, { toSign: [], asked });
      this.book.say(`${b.who.key} gets no words for ${b.offer.marker} (${b.id.slice(0, 4)}): ${words.is === 'no' ? words.code : words.is}`);
      return;
    }
    b.readAt ??= world.seconds;
    const { purchase, toSign } = call.purchaseToSignSchema.parse(words.json);
    this.purchase(b, purchase);
    this.shows(b, { toSign, asked });
    if (toSign.length === 0 || (!all && dice.chance(b.offer.freeDays > 0 && isNew ? 0.25 : 0.08)) || leaves) return;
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
      const part = known ?? { deal, n: p.n, agreed: null, sure: null, signedAt: 0n, pressedAt: null, isUnshown: false };
      parts.set(one.id, part);
      // They were told no, and that signature is gone. What they sign now is a new one, for what it costs now.
      if (deal.no !== null) {
        [deal.no, deal.units, deal.sure, part.pressedAt] = [null, units, null, null];
        this.most.delete(deal);
        deal.amounts.splice(0, Infinity, units);
      } else if (!deal.amounts.includes(units)) deal.amounts.push(units);
      // An answer got lost, it got dearer, and they sign again for more. From here on that is the most that can leave by it, whether or not they hear a yes.
      if (units > deal.units) deal.units = units;
      this.looksAt(deal, one, units);
      return deal;
    });
    for (const { id } of some) {
      const part = parts.get(id);
      if (part === undefined) continue;
      part.signedAt = BigInt(this.town.world.seconds);
      // By the newest time that all of our services have seen: of a day that went by a moment ago nobody can know yet.
      part.pressedAt ??= part.signedAt < this.book.seen ? part.signedAt : BigInt(this.book.seen);
    }
    const signatures = await Promise.all(some.map(async (one) => ({ id: one.id, signature: await signWords(who, one) })));
    // The words are the same as before the freeze. That they want it now has to be said beside it, and now and then somebody doesn't say it.
    const isKept = some.some(({ id }) => purchase.payments.some((p) => p.id === id && p.why === 'frozen'));
    const payNow = isKept && dice.chance(0.65);
    const own = some.flatMap(({ id }) => parts.get(id) ?? []);
    const agreed = () => {
      for (const part of own) {
        if (!part.deal.yes) continue;
        part.sure = units;
        this.agreedTo(part.deal, units);
      }
    };
    await this.hands(b, deals, {
      record: this.either(b, call.BUY_SIGN, call.OPEN_BUY_SIGN),
      id: b.id,
      signatures,
      agreed,
      costs: units,
      payNow,
    });
  }
  /**
   * What they have to sign, since they asked. Whatever surely cost less all that while than they had signed for has to be there: nobody can sign a lower
   * price that they aren't shown.
   */
  private shows(b: Buy, { toSign, asked }: { toSign: readonly call.ToSign[]; asked: number }): void {
    const now = this.town.world.seconds;
    for (const [id, part] of b.parts) {
      const isDear = b.offer.costs.between(asked, now).every((units) => units < least(part.deal.amounts));
      if (isDear && part.deal.signed) part.isUnshown = !toSign.some((one) => one.id === id);
    }
  }
  /** Each time is theirs once, of all that they have signed for. */
  private coversOnce(b: Buy, all: readonly call.Payment[]): void {
    const own = all.flatMap((p) => (b.parts.has(p.id) && p.covers !== null ? [p.covers] : []));
    own.sort((x, y) => (x.from < y.from ? -1 : 1));
    for (const [i, { from }] of own.entries())
      this.book.must(
        '1 once',
        i === 0 || (own[i - 1]?.until ?? '') <= from,
        () => `${b.who.key} is to pay ${b.offer.marker} twice for the days from ${from}`,
      );
  }
  /**
   * Whoever is new has all the free days that its page names, counted from their yes, and nobody has them twice. When they pressed first is what counts: with a
   * lost answer nobody knows whether that press was the one that got there.
   */
  private freeOnce(o: Offer): void {
    if (o.freeDays === 0) return;
    const had = new Map<Human, string>();
    for (const b of this.buys.filter((one) => one.offer === o)) {
      const first = [...b.parts.values()].find(({ n }) => n === 1);
      if (first === undefined || first.pressedAt === null) continue;
      const { deal, pressedAt, signedAt } = first;
      const name = `${o.marker} of ${b.who.key} (${b.id.slice(0, 4)})`;
      const free = deal.validAfter + 1n - pressedAt;
      const isTrial = free > 7_200n;
      // Right after some days went by at once a service can count from before them or from after them, and nobody can tell which of the two it did.
      if (isTrial !== deal.validAfter + 1n - signedAt > 7_200n) continue;
      if (this.isFromBefore(b, { from: deal.validAfter + 1n - BigInt(o.freeDays) * DAY, signedAt })) continue;
      const other = had.get(b.who);
      if (deal.yes && isTrial) {
        this.book.must('1 once', other === undefined, () => `${name} has free days, and they had them with ${other} already`);
        const days = BigInt(o.freeDays) * DAY;
        this.book.must('2 as signed', free >= days, () => `${name} has ${free} free seconds, and its page says ${o.freeDays} days`);
        had.set(b.who, name);
      }
      if (deal.yes && !isTrial)
        this.book.must('2 as signed', this.mayHaveHad(o, b), () => `${name} pays at once, and never had its ${o.freeDays} free days`);
    }
  }
  /**
   * Days went by at once, and a service whose rounds failed since still had the time from before them. So whoever opened the link after that and signed
   * within two minutes may have days that count from there, and from nowhere else. Whoever had opened it before has to open it again.
   */
  private isFromBefore = (b: Buy, { from, signedAt }: { from: bigint; signedAt: bigint }): boolean =>
    this.town.world.jumps.some((gap) => {
      const [since, off] = [Number(signedAt) - gap.to, Number(from) - gap.from];
      return b.readAt !== null && b.readAt >= gap.to && since >= 0 && since < 120 && off > -60 && off < 660;
    });
  /** Of whoever ever signed for it before, in whatever way that ended, nobody asks for a reason. */
  private mayHaveHad = (o: Offer, b: Buy): boolean =>
    this.buys.some(
      (other) => other !== b && other.offer === o && other.who === b.who && [...other.parts.values()].some(({ deal }) => deal.signed),
    );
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
    {
      record,
      id,
      signatures,
      agreed,
      costs,
      payNow = false,
    }: { record: Procedure; id: string; signatures: readonly call.Signed[]; agreed?: () => void; costs?: bigint; payNow?: boolean },
  ): Promise<void> {
    const { dice, world } = this.town;
    const { book } = this;
    const { who } = by;
    const names = deals.map((d) => d.name).join(', ');
    for (const deal of deals) this.never.delete(deal);
    for (const deal of deals) this.letGo.delete(deal);
    const once = () => {
      const [asked, from] = [world.newest, Date.now()];
      const fresh = book.presses(deals);
      const now = { isNo: false };
      if (payNow)
        for (const d of deals) {
          this.saidNow.set(d, [...(this.saidNow.get(d) ?? []), now]);
          [d.held, d.agreed] = [null, null];
          this.mustWait.delete(d);
          this.kept.delete(d);
        }
      // Whoever signs it once more after the freeze wants it, unless they are told that they have to say so.
      const waited = who.frozen.now ? [] : deals.filter((d) => this.mustWait.delete(d));
      const wereKept = deals.flatMap((d) => (this.kept.has(d) ? [{ d, before: this.saidNow.get(d)?.length ?? 0 }] : []));
      let press: Press | undefined;
      const done = (heard: Heard): void => {
        for (const d of deals) d.handing--;
        if (heard.is === 'no') now.isNo = true;
        if (heard.is === 'no') for (const d of waited) this.mustWait.add(d);
        if (heard.is === 'no') this.noIsRight(deals, { code: heard.code, from, first: asked, costs, payNow });
        if (heard.is === 'no') for (const d of deals) if (!d.yes && d.handing === 0) d.no = heard.code;
        // Whoever keeps the promises hasn't answered yet, so each payment says for itself whether it is agreed to.
        const isAgreed = heard.is === 'yes' && this.agreed(heard.json, signatures, deals);
        book.say(
          `${who.key} signed ${names}: ${heard.is === 'no' ? heard.code : heard.is}${heard.is === 'yes' && !isAgreed ? ', and waits' : ''}`,
        );
        // This yes is right only if its buyer has said in another press since this one left that they want it now, and that wasn't refused.
        const still = wereKept.find(({ d, before }) => !(this.saidNow.get(d) ?? []).slice(before).some((one) => !one.isNo))?.d;
        book.must(
          '5 off',
          !isAgreed || still === undefined,
          () => `${still?.name} was kept back in a freeze, and got a yes from somebody who hadn't said that they want it now`,
        );
        if (heard.is === 'yes') agreed?.();
        if (!isAgreed || fresh.length === 0) return;
        book.agrees(fresh, press);
        book.taken(who, asked, { what: names, deals: fresh });
      };
      return this.front.ask(by, record, {
        at: { id },
        body: { signatures, ...(payNow ? { payNow } : {}) },
        goes: () => void (press = book.goes(deals)),
        done,
      });
    };
    const heard = await Promise.all(dice.chance(0.12) ? [once(), once()] : [once()]);
    if (heard.every((h) => h.is === 'nothing') && dice.chance(0.5)) await once();
  }
  /** A no costs somebody what they wanted to pay, or give back, so it needs its reason. */
  private noIsRight(deals: readonly Deal[], { code, from, first, costs, payNow }: No): void {
    const { book } = this;
    const [deal] = deals;
    if (deal === undefined) return;
    const { who } = deal;
    const name = deals.map((d) => d.name).join(', ');
    const units = (d: Deal): bigint => costs ?? d.units;
    if (code === 'get_paid.over_day') {
      const of = deal.isBack ? this.backs.find((b) => b.deal === deal)?.of : undefined;
      // What only goes back was never theirs to spend.
      const isTheirs = of !== undefined && book.everPaid(of) && !this.isThere(of);
      // More than what came can't go back. A newer one puts older ones away then, and whoever signs such a one all the same just pays.
      const isPutAway = (d: Deal): boolean => {
        const own = this.backs.find((b) => b.deal === d);
        const came = own === undefined ? null : book.paidBy(own.of);
        if (came === null) return false;
        const all = this.backs.flatMap((b) =>
          b.of === own?.of && b.deal !== null && (b.deal.over === null || b.deal === d) ? [b.deal.units] : [],
        );
        return all.length > 1 && all.reduce((sum, one) => sum + one, 0n) > came;
      };
      // Other parts of the app don't say beforehand that something goes back, so it counts like a payment there.
      const counts = (d: Deal): boolean => !d.isBack || d.part !== deal.part || isPutAway(d);
      const others = book.deals.filter((d) => d.who === who && !deals.includes(d) && counts(d) && d.signed && d.no === null);
      const most = [...others.map((d) => d.units), ...deals.map(units)].reduce((sum, one) => sum + one, 0n);
      const limit = lowest(book.wardOf(who).maybe);
      const isOver = limit !== null && most > limit && (of === undefined || isTheirs || isPutAway(deal));
      book.must(
        '8 a no is a no',
        isOver,
        () => `${name} was refused for the day, with ${usd(most)} at most, and ${who.key} said ${limit === null ? 'nothing' : usd(limit)}`,
      );
    }
    if (code === 'get_paid.wallet_off')
      book.must(
        '8 a no is a no',
        book.wardOf(who).off.between(from, Date.now()).includes(true),
        () => `${name} was refused, and nothing was off`,
      );
    if (code === 'get_paid.frozen')
      book.must(
        '8 a no is a no',
        who.frozen.between(from, Date.now()).includes(true),
        () => `${name} was refused as frozen, and nobody froze it`,
      );
    if (code === 'get_paid.held_back')
      book.must(
        '8 a no is a no',
        payNow !== true && deals.some((d) => this.wasFrozen(d)),
        () =>
          `${name} was refused as kept back in a freeze, and ${payNow === true ? 'they had said that they want it now' : 'nothing was frozen'}`,
      );
    if (code === 'get_paid.account_wallet')
      book.must('8 a no is a no', who.hasAccount, () => `${name} was refused as the wallet of an account, and it is nobody's`);
    if (code === 'get_paid.not_enough') this.isShort(deals, { who, from, first, costs: deals.map(units), what: name });
  }
  /** Whether everything of theirs was frozen at some moment since they first pressed for it. */
  private wasFrozen = (deal: Deal): boolean => deal.who.frozen.between(deal.pressed?.from ?? 0, Date.now()).includes(true);
  /** Whether it is there for good, as everybody could see at their last whole look. */
  private isThere(deal: Deal): boolean {
    const { book } = this;
    const [moved] = book.moved(deal);
    const place = moved === undefined ? null : book.world.where(moved.tx);
    return place !== null && place.final && secondOf(place.block) <= book.seen;
  }
  /** Whoever hears that it isn't enough had too little at some block that could be looked at. */
  private isShort(deals: readonly Deal[], { who, from, first, costs, what }: Short): void {
    const { book } = this;
    const by = BigInt(book.world.seconds) + SOON + 10n;
    const now = costs.reduce((sum, one, i) => sum + ((deals[i]?.validAfter ?? 0n) <= by ? one : 0n), 0n);
    // What gives back a payment that has gone for good gives nothing back any more, if it never went out.
    const idle = this.backs.flatMap((b) => (b.deal !== null && !this.handed.has(b.deal) && this.isGone(b.of) ? [b.deal] : []));
    const seen = book.since(first, { branches: Infinity }).map((block) => {
      const has = book.hadAt(who, block, from);
      return has - book.mayOwe(who, block, { by, but: [...deals, ...idle] });
    });
    book.must(
      '3 free',
      seen.some((free) => free < now),
      () => `${what}: ${usd(now)} was refused, and ${who.key} had at least ${usd(least(seen))} free all that time`,
    );
  }
  /** Its number is out of use for good, and nothing came by it. */
  private isGone(deal: Deal): boolean {
    const { book } = this;
    const { final } = book.world;
    return deal.numbers.some((n) => book.usdc.fate(deal.who.address, n, final) === 'cancelled') && secondOf(final) <= book.seen;
  }
  private noToWords(b: Buy, code: string, at: Pick<Short, 'first' | 'from'>): void {
    // Nobody knows which of its prices they were to pay, so it is held against the highest.
    const most = b.offer.prices.reduce((x, y) => (x > y ? x : y), 0n);
    if (code === 'get_paid.not_enough') this.isShort([], { who: b.who, costs: [most], what: `the words for ${b.offer.marker}`, ...at });
    if (code !== 'get_paid.have_it') return;
    const own = this.buys.some((other) => other !== b && other.offer === b.offer && other.who === b.who && other.parts.size > 0);
    this.book.must('8 a no is a no', own, () => `${b.who.key} is said to have ${b.offer.marker} already, and never signed for it`);
  }
  /** It is agreed to: it goes, or is there, or only waits for something else than for that yes. */
  private isTaken({ state, why }: Pick<Told, 'state' | 'why'>, isBack: boolean): boolean {
    if (['sending', 'arrived', 'paid'].includes(state)) return true;
    // What goes back is asked for only once the payment itself is there for good. Until it goes, nobody has said yes to it.
    if (isBack && this.town.services.has('svc-money')) return false;
    // Nor to what waits for its money: until that is there it promises nobody anything.
    return ['planned', 'held'].includes(state) && why !== 'paused' && why !== 'funds';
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
    [b.isStopHeard, b.stoppedAt] = [true, Date.now()];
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
    this.coversOnce(b, p.payments);
    for (const one of p.payments) {
      const part = b.parts.get(one.id);
      if (part !== undefined && one.covers !== null) {
        // The first month that is paid from an exchange begins when its money comes, and nobody could say stop before that.
        if (!b.byExchange || one.n > 1) this.notEarly(part.deal, one.covers.from);
        // Its days have moved with the money that came late, and what was signed for it doesn't say so.
        const begins = BigInt(Date.parse(one.covers.from) / 1000);
        if (part.deal.signed && begins > part.deal.validAfter + 1n && !book.moments.includes(begins)) book.moments.push(begins);
        this.daysFrom.set(part.deal, begins);
      }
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
      // While the network can't be seen nobody says what became of the newest blocks. What had come by then still counts.
      const wasTheirs = one.state === 'unclear' && book.everPaid(part.deal);
      if ((isTheirs || wasTheirs) && one.covers !== null) had.push(one.covers.until);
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
    // What was signed says from when on it can go. Where the first money came late, its days have moved, and it goes when they begin.
    const isSigned = p.payments.some(({ id, covers }) => {
      const deal = b.parts.get(id)?.deal;
      const begins = covers === null ? 0n : BigInt(Date.parse(covers.from) / 1000);
      const may = deal === undefined ? 0n : deal.validAfter + 1n;
      return deal?.signed === true && BigInt(Date.parse(next.at) / 1000) === (begins > may ? begins : may);
    });
    book.must('4 receipts', isSigned, () => `${name}: the next one goes on ${next.at}, and nobody signed that`);
  }
  /** Nothing goes before the first of the days that it is for: until then they can still say stop. */
  private notEarly(deal: Deal, from: string): void {
    const [moved] = this.book.moved(deal);
    if (moved === undefined || this.book.elsewhere.has(moved.tx)) return;
    const place = this.book.world.where(moved.tx);
    if (place === null) return;
    const second = secondOf(place.block);
    this.book.must(
      '2 as signed',
      second * 1000 >= Date.parse(from),
      () => `${deal.name} left ${Math.round((Date.parse(from) / 1000 - second) / 60)} minutes before the days that it is for`,
    );
  }
  /** A higher one that got a yes before still counts: whoever has those words can send them. One that was signed and never got a yes promises nothing. */
  private agreedTo(deal: Deal, units: bigint): void {
    deal.sure = deal.sure !== null && deal.sure > units ? deal.sure : units;
  }
  /** One payment, or money that goes back, as anybody reads it. */
  private payment(p: Told): void {
    const { book } = this;
    const { deal, name, state } = p;
    const said = `${state}${p.why === null ? '' : `, ${p.why}`}${p.final ? ', for good' : ''}`;
    if (said !== deal.said) book.say(`${name} reads ${said}`);
    deal.said = said;
    if (['stopping', 'stopped', 'missed'].includes(state) && !this.handed.has(deal) && deal.handing === 0) this.letGo.add(deal);
    else this.letGo.delete(deal);
    if (this.isTaken(p, deal.isBack) && deal.handing === 0 && deal.signed && !deal.yes) {
      deal.yes = true;
      this.agreedTo(deal, unitsOf(p.amount));
      book.agrees([deal]);
    }
    if (p.why === 'frozen') {
      book.must('4 receipts', this.wasFrozen(deal), () => `${name}: said to be kept back in a freeze, and nothing was frozen`);
      if (deal.handing === 0) {
        this.kept.add(deal);
        deal.held = 'surely';
        // One that had been handed in before the freeze can still come. The network has it, and nobody sends it again.
        if (!this.handed.has(deal)) this.mustWait.add(deal);
      }
    }
    // What nobody has a yes for stands there with an older price, and its words with the one that holds.
    book.must(
      '4 receipts',
      !deal.yes || state === 'to_sign' || deal.amounts.includes(unitsOf(p.amount)),
      () => `${name}: ${p.amount}, and it is ${deal.amounts.map(usd).join(' or ')}`,
    );
    book.must('4 receipts', !p.final || FINAL.has(state), () => `${name}: ${state} for good`);
    if (state === 'arrived' || state === 'paid') this.arrived(p);
    // Whoever heard a no to all that they signed has given it to nobody: then it is over with its first times. Should it go after this, the book says so.
    const isRefused = deal.no !== null && !deal.yes;
    const isOver = deal.validBefore <= BigInt(secondOf(book.world.final)) || this.isCancelled(deal) || isRefused;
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
      book.mayStand(hash) &&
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
        m.state !== 'paused' && m.payments.every((p) => p.why !== 'paused' && p.why !== 'frozen'),
        () => `${o.by.key} reads that the payments of ${m.name} are held back`,
      );
  }

  /** Something is sold and bought from the start, so that there is something to give back. */
  begins = async (): Promise<void> => {
    await this.reading(1);
    const { dice, people } = this.town;
    for (const one of this.strangers) this.book.gives(one, BigInt(dice.whole(5_000_000, 120_000_000)));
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
    if (this.letGo.has(deal)) return true;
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
   * nobody out: the network has to allow that, and they have to have read it. A service that is just starting anew tells nobody anything, so then it is asked
   * again after the next step. In the end every one of them is there, and has to say it.
   */
  private async isLetGo(isEnd = false): Promise<void> {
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
        if (missed.some((d) => !this.excused.has(d)) && (await this.read(b)) === null && !isEnd) continue;
        const untold = missed.find((d) => !this.excused.has(d));
        book.must(
          '5 off',
          untold === undefined,
          () => `${deal.name} left, and nobody was told why ${untold?.name} before it never did: it reads ${untold?.said}`,
        );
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
      this.freeOnce(o);
      if (o.kind !== 'invoice' && o.kind !== 'sale') continue;
      const times = this.buys.filter((b) => b.offer === o && [...b.parts.values()].some(({ deal }) => paid(deal) > 0n));
      book.must('1 once', times.length <= 1, () => `${o.marker} is paid by ${times.map((b) => b.who.key).join(' and ')}`);
    }
  }

  // ------------------------------------------------------------------ built on purpose

  readonly scenes: Readonly<Record<(typeof SCENES)[number], () => Promise<void>>> = {
    'a refund waits for a payment that a block took back': async () => {
      const { people, world, rounds } = this.town;
      const [buyer, seller] = people.all;
      if (buyer === undefined || seller === undefined) throw new Error('nobody is there');
      const o = await this.sells(seller, 2_000_000n);
      const { deal } = await this.signsFirst(await this.buy(o, buyer));
      for (let i = 0; i < 20 && this.book.paidBy(deal) === null; i++) await this.town.turn();
      await rounds();
      const [line] = await this.sale(o);
      const [moved] = this.book.moved(deal);
      const place = moved === undefined ? null : world.where(moved.tx);
      if (line === undefined || place === null) throw new Error(`${deal.name} never came`);
      const back = this.meansBack(seller, deal.units, { of: deal, id: line.id, left: unitsOf(line.left) });
      for (let i = 0; i < 9 && back.deal?.signed !== true; i++) await this.backGoesOn(back, deal.units);
      people.freeze(buyer, true);
      this.book.say(`${buyer.key} freezes everything, and the network takes the block of ${deal.name} back`);
      await world.replace({ blocks: world.newest.number - place.block.number + 1, keep: 'none' });
      this.book.replaced = world.seconds;
      await world.blocks(2);
      await rounds();
      await this.backGoesOn(back, deal.units);
      if (this.book.paidBy(deal) !== null || back.deal?.said !== 'held, final')
        throw new Error(`the refund doesn't wait for an undone payment: it reads ${back.deal?.said}`);
    },
    'a lower price is never signed': async () => void this.away.add(await this.getsCheaper()),
    'a lower price is signed, and the days go by': async () => {
      const b = await this.getsCheaper();
      await this.goesOn(b, { all: true });
      this.away.add(b);
    },
  };
  /** They sign until the first payment is signed: now and then somebody only looks. */
  private async signsFirst(b: Buy | undefined): Promise<Month> {
    for (let i = 0; i < 9 && b !== undefined; i++) {
      const first = [...b.parts.values()].find(({ n, deal }) => n === 1 && deal.signed);
      if (first !== undefined) return first;
      await this.goesOn(b, { all: true });
    }
    throw new Error('nobody signed it');
  }
  /** Somebody pays by the month from an exchange, after free days. Their money is there, the price falls, and the first day comes. */
  private async getsCheaper(): Promise<Buy> {
    const { people, world, turn } = this.town;
    const [seller] = people.all;
    if (seller === undefined) throw new Error('nobody is there');
    const o = await this.sells(seller, 2_000_000n, { kind: 'member', every: 'month', freeDays: 9 });
    const b = await this.buy(o, people.guest('address of a scene'), { later: true });
    const { deal } = await this.signsFirst(b);
    if (b === undefined) throw new Error('nobody bought it');
    await this.funds(b);
    await this.price(o, 300_000n);
    await world.jump(Number(deal.validAfter) + 5 - world.seconds);
    // The service goes by the earlier of its last two looks.
    for (let i = 0; i < 10 && deal.said !== 'held, price'; i++) {
      await turn();
      await this.read(b);
    }
    if (deal.said !== 'held, price') throw new Error(`${deal.name} doesn't wait for a lower price: it reads ${deal.said}`);
    return b;
  }

  // ------------------------------------------------------------------ the end of the day

  /**
   * What somebody signed for more than it costs by now stays in the wallet until they have signed what it costs. So in the end each seller says once more what
   * it costs, and whoever still wants it signs that. Then it has to go like everything else.
   */
  async catchesUp(): Promise<void> {
    const { dice, world, rounds } = this.town;
    // Also what waits without a yes: whoever keeps the promises may only have been away when they signed it.
    const mayGo = (d: Deal): boolean => d.signed && d.no === null && this.book.moved(d).length === 0;
    const dear = (b: Buy): Deal[] =>
      [...b.parts.values()].flatMap(({ deal, agreed }) => (mayGo(deal) && (agreed ?? deal.units) > least(b.offer.prices) ? [deal] : []));
    const all = (): Buy[] =>
      this.buys.filter((b) => !b.offer.isEnded && b.offer.code !== null && !b.isStopped && !this.away.has(b) && dear(b).length > 0);
    const unheard = (): Buy[] => this.buys.filter((b) => b.isStopped && !b.isStopHeard && b.parts.size > 0);
    const unended = (): Offer[] => this.offers.filter((o) => o.isEnded && o.endedAt === null);
    // Whoever never heard says it once more. Only what they heard ends anything.
    for (let i = 0; i < 6 && unheard().length + unended().length > 0; i++) {
      for (const b of unheard()) await this.stop(b, false);
      for (const o of unended()) await this.says(o, 'ended');
      await rounds();
    }
    for (const o of new Set(all().map((b) => b.offer))) await this.price(o, least(o.prices));
    // Right after a start it hasn't seen the network yet and says so, and then they press again.
    const signAnew = async (who: () => Buy[]): Promise<void> => {
      for (let i = 0; i < 6 && who().length > 0; i++) {
        await rounds();
        for (const b of who()) await this.goesOn(b, { all: true });
      }
    };
    // Some of it can go already and has only an hour or a day left, so nobody lets a month go by before that.
    await signAnew(() => all().filter((b) => dear(b).some((d) => d.validAfter <= BigInt(world.seconds))));
    // The day of the next one comes first, now and then: it costs less by now, so it may not go for what they had signed.
    const [next] = all()
      .flatMap((b) => this.ahead(b))
      .sort((x, y) => Number(x.validAfter - y.validAfter));
    if (next !== undefined && dice.chance(0.5)) {
      // Whatever else is due has its turn first: a day that goes by all at once would leave it no time.
      await this.beforeThen(next.validAfter + 5n);
      if (next.validAfter + 5n > BigInt(world.seconds)) await world.jump(Number(next.validAfter) + 5 - world.seconds);
      await world.blocks(1);
      await rounds();
      await rounds();
      await world.blocks(1);
      this.holds();
    }
    await signAnew(all);
    // Of whoever is away the time of the first payment goes by, and nobody has signed anything of it since.
    for (const { n, deal } of [...this.away].flatMap((b) => [...b.parts.values()])) {
      if (n !== 1) continue;
      await this.beforeThen(deal.validBefore);
      if (deal.validBefore >= BigInt(world.seconds)) await world.jump(Number(deal.validBefore) + 5 - world.seconds);
    }
  }
  /** What ended it. The book looks for itself whether that is so. */
  endedBy(deal: Deal): Ending | undefined {
    const { book } = this;
    const back = this.backs.find((b) => b.deal === deal);
    // Nothing of it goes by itself after a freeze, and nobody has to say yes to it again.
    if (this.kept.has(deal)) return { by: 'freeze', why: 'a freeze kept it back' };
    if (back !== undefined) {
      const came: Ending = { by: 'earlier', deal: back.of, backs: [], why: 'what it gives back never came' };
      if (book.isOver(deal, came)) return came;
      // What was signed before somebody stopped their payments never goes once they pay again. They give it back anew.
      const off: Ending = { by: 'off', who: back.by, why: 'its giver had stopped their payments' };
      if (book.isOver(deal, off)) return off;
      // Nor what was to go back while they had frozen everything, or before that.
      const frozen: Ending = { by: 'freeze', why: 'its giver had frozen everything' };
      return book.isOver(deal, frozen) ? frozen : undefined;
    }
    const buy = this.buys.find((b) => [...b.parts.values()].some((part) => part.deal === deal));
    if (buy === undefined) return undefined;
    const own = [...buy.parts.values()].find((part) => part.deal === deal);
    const n = own?.n ?? 0;
    if (buy.isStopped) return { by: 'stop', to: buy.stoppedAt, why: 'they stopped it' };
    const every = buy.offer.every;
    // What was signed for an exchange lasts longer than its month waits for the money.
    const late: Ending = {
      by: 'time',
      second: deal.validAfter + (every === null ? 0n : (GRACE[every] ?? 0n)),
      why: 'its month was over before',
    };
    if (buy.byExchange && every !== null && n > 1 && book.isOver(deal, late)) return late;
    // The last of these seconds can fall into the service's next look, and by then somebody can have put money there. Two looks are four seconds.
    const short: Ending = { by: 'short', seconds: TRUST_S - 4, why: 'their wallet was short when the first payment was due' };
    // Whoever pays from an exchange has nothing in that wallet at first, and is waited for. Not after free days: by then it has to be there.
    const isDue = !buy.byExchange || buy.offer.freeDays > 0;
    if (n === 1 && buy.offer.kind === 'member' && isDue && book.isOver(deal, short)) return short;
    // Once that money was there it is a wallet like any other. The network can take its block back, and then it is as if somebody had emptied it.
    const lost: Ending = { ...short, since: buy.funded ?? 0n };
    if (n === 1 && buy.offer.kind === 'member' && buy.byExchange && buy.funded !== null && book.isOver(deal, lost)) return lost;
    // What was to come from an exchange is waited for until an hour before the end, and the page that asks for it says so. Money after that is theirs again.
    const unsent: Ending = {
      by: 'short',
      seconds: Number(deal.validBefore - deal.validAfter) - LAST_HOUR_S,
      why: 'the money from their exchange never came in time',
    };
    if (n === 1 && buy.offer.kind === 'member' && buy.byExchange && deal.validAfter > 0n && book.isOver(deal, unsent)) return unsent;
    // Nothing goes for more than it costs. Whoever pays from an exchange can't be charged before their money is there. What they were to sign and never
    // saw is no reason, and what they did sign for less has to go.
    const pressed = own?.pressedAt ?? 0n;
    const [funded, costs] = [buy.byExchange ? buy.funded : 0n, buy.offer.costs];
    const since = funded !== null && funded > pressed ? funded : pressed;
    const dear: Ending = { by: 'price', since, costs, why: 'it cost less than they had signed for until its time was over' };
    if (n === 1 && buy.offer.kind === 'member' && funded !== null && own?.isUnshown === false && book.isOver(deal, dear)) return dear;
    if (buy.offer.isEnded) return { by: 'stop', to: buy.offer.endedAt, why: 'its seller ended it' };
    // Whoever has missed a month, or got it back, is out, and is never charged for a later one.
    return [...buy.parts.values()]
      .filter((part) => part.n < n)
      .map((part): Ending => {
        const backs = this.backs.flatMap((b) => (b.of === part.deal && b.deal !== null ? [b.deal] : []));
        return { by: 'earlier', deal: part.deal, backs, why: 'a month before it never came' };
      })
      .find((one) => book.isOver(deal, one));
  }
  /** What was agreed to and can go already, or whose time ends before that second, leaves first, each on its own day, if it leaves at all. */
  private async beforeThen(second: bigint): Promise<void> {
    const { book, world, turn } = this.town;
    const from = (d: Deal): bigint => {
      const begins = this.daysFrom.get(d) ?? 0n;
      return (begins > d.validAfter ? begins : d.validAfter) + 5n;
    };
    // A month can be charged for so long after its first day. What was signed while money from an exchange was waited for lasts longer than that.
    const ends = (d: Deal): bigint => {
      const buy = this.buys.find((b) => [...b.parts.values()].some((part) => part.deal === d && part.n > 1));
      const grace = GRACE[buy?.offer.every ?? ''];
      const last = grace === undefined ? d.validBefore : from(d) - 5n + grace;
      return last < d.validBefore ? last : d.validBefore;
    };
    const isLeft = (d: Deal): boolean =>
      d.yes &&
      !d.stopping &&
      from(d) < second &&
      (ends(d) <= second || from(d) <= BigInt(world.seconds)) &&
      // One whose block was replaced has to go once more, and needs its turn for that.
      !book.isUsed(d) &&
      this.endedBy(d) === undefined;
    const had = new Set<Deal>();
    for (;;) {
      const [next] = book.deals.filter((d) => !had.has(d) && isLeft(d)).sort((x, y) => Number(from(x) - from(y)));
      if (next === undefined) return;
      had.add(next);
      if (from(next) > BigInt(world.seconds)) await world.jump(Number(from(next)) - world.seconds);
      // One that the network turned down is tried again after a second, and each turn takes the network four.
      for (let i = 0; i < 24 && isLeft(next); i++) {
        await turn();
        if (i >= 8) await sleep(100);
      }
    }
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
        const waits = ['planned', 'stopping', 'stopped', 'missed'].includes(p.state);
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
      // Whoever has turned everything off gives nothing back either, until its time is over. Nor does a wallet that signed something else meanwhile.
      // What gives back a payment that the network has undone waits until that one is there again, or its time is over. Not a moment longer.
      const isUndone = this.book.paidBy(b.of) === null && this.book.canStill(b.of);
      const waits =
        ['stopping', 'stopped', 'missed'].includes(back.state) ||
        (back.state === 'held' && back.why === 'final' && isUndone) ||
        (back.why === 'paused' && this.book.wardOf(b.by).off.now) ||
        (back.state === 'held' && this.book.isHeld?.(b.by) === true);
      left.push(`${b.deal.name} ${waits ? 'is planned' : `is ${back.state}, ${back.why}`}`);
    }
    return left;
  }
  /** All is over: whoever sells is told of everything that came, and whoever bought of everything they paid. */
  async last(): Promise<void> {
    const { book } = this;
    this.holds();
    await this.isLetGo(true);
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
    await this.standsInTheirAccount();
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
            `${deal.name} never left, because ${this.endedBy(deal)?.why ?? 'its time was over'}, and ${b.who.key} reads ${p.state}, ${p.why}`,
        );
      }
    }
  }
  /** Whatever left the wallet of an account stands in that account, also when nobody signed in to pay it: else its owner never knows, and can't stop it. */
  private async standsInTheirAccount(): Promise<void> {
    for (const who of this.town.people.all) {
      const open = this.buys.filter((b) => b.who === who && b.key !== null && [...b.parts.values()].some(({ deal }) => this.isThere(deal)));
      if (open.length === 0) continue;
      const heard = await this.front.ask(this.me(who), call.MORNING_READ, { query: { since: new Date(0).toISOString() } });
      if (heard.is !== 'yes') continue;
      const { buys } = call.MORNING_READ.output.parse(heard.json);
      // It lists the last two hundred.
      for (const b of buys.length >= 200 ? [] : open)
        this.book.must(
          '4 receipts',
          buys.some(({ id }) => id === b.id),
          () => `${b.offer.marker} was paid from the wallet of ${who.key}, and their account knows nothing of it`,
        );
    }
  }
}

/** A refusal: when they pressed, by the clock on the wall and by the network. And what one of these costs, where that isn't what was signed first. */
interface No {
  readonly code: string;
  readonly from: number;
  readonly first: Block;
  readonly costs: bigint | undefined;
  /** They had said that they want it now, whatever a freeze did to it. */
  readonly payNow?: boolean;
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
