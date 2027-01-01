import { randomUUID } from 'node:crypto';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { ServiceName } from '@intafaced/contracts/service-keys';
import { fieldOf, hexOf, sure } from '@intafaced/feature-kit';
import * as call from '@intafaced/money-contract';
import { lower, secondOf, USDC_ABI, type Block } from '@intafaced/pretend-chain';
import { encodeFunctionData, numberToHex, toFunctionSelector, type Address, type Hex } from 'viem';
import { lowest, mostOf, SOON, unitsOf, usd, type Book, type Deal, type Limit, type Ward } from '../book.js';
import { Front, type Heard } from '../front.js';
import type { Act, Part, PartKind, Town } from '../part.js';
import { betweenServices, pretendKey, type Human } from '../people.js';
import type { Station } from '../power.js';

/** The parts of the app that take promises here. The judge plays them, and plays them as they have to be. */
const ROOMS = { 'people-pay': 'svc-personal-pay', 'get-paid': 'svc-get-paid', save: 'svc-savings' } as const satisfies Record<
  call.Room,
  ServiceName
>;
const PART = 'wallet-promises';
/** Savings give money back by rules of their own, so they are a part for themselves. */
const PLAYED = ['people-pay', 'get-paid'] as const satisfies readonly call.Room[];
type Service = ServiceName;
const ANYBODY: Address = '0x00000000000000000000000000000000000a11ce';
/** The token is asked what somebody has. */
const HAS = toFunctionSelector('balanceOf(address)');
const SOMEBODY_ELSE: Address = '0x00000000000000000000000000000000000b0b00';
/** As Circle's token has them (EIP-3009). */
const TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
  CancelAuthorization: [
    { name: 'authorizer', type: 'address' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const;

/** What held when a promise was asked for. */
interface Began {
  readonly from: number;
  /** What could leave in a day by what they had heard, when this got to the service. */
  limit: bigint | null;
  /** One of them had never got there before, so no yes to it can be an older one. */
  isNew: boolean;
  /** Since when the service can have known them all. */
  there: number;
}
/** One payment that a part of the app wants to send, and its promise. */
interface Order {
  readonly room: call.Room;
  readonly key: string;
  readonly deal: Deal;
  readonly to: Human;
  readonly terms: call.Terms;
  /** Every amount that was ever asked for it. */
  readonly asked: bigint[];
  readonly gives: Order | null;
  /** The newest block when it was asked first. */
  first: Block | null;
  /** When somebody first got to the service with it, whatever came of that. */
  there: number | null;
  /** Asked, and not answered yet. */
  under: number;
  sent: boolean;
  /** It is said to have moved for good. */
  final: boolean;
  /** Somebody stopped it, or never signed it: it is never sent any more. */
  dropped: boolean;
  /** When a question about it got no answer first. What it was refused for can have been true since then. */
  unheard: number | null;
  /** What it gives back was not said to be there for good when this was asked first. */
  early: boolean | null;
}
/** Something that was signed for a wallet and contradicts what stands for it. Until neither can go any more, nothing new leaves that wallet. */
interface Against {
  readonly who: Human;
  readonly number: Hex;
  readonly dies: bigint;
  readonly from: number;
}

export const WALLET_PROMISES: PartKind = {
  name: PART,
  service: 'svc-money',
  givesBack: true,
  settings: ({ seed, usdc, people }, node) => ({
    ...people.door.settings,
    IDENTITY_URL: people.url,
    MONEY_RPC_URL: node,
    MONEY_TOKEN: usdc.address,
    MONEY_ROOMS: PLAYED.join(','),
    MONEY_POLL_MS: '20',
    INTERNAL_SERVICE_SECRET: betweenServices(seed),
    INTERNAL_SERVICE_BODY_BIND: 'require',
  }),
  open: (town, stations) => new WalletPromises(town, stations),
};

/** What is promised out of the wallets: `services/svc-money`, asked by two parts of the app that know nothing of each other. */
export class WalletPromises implements Part {
  readonly front: Front<Service | Human>;
  readonly acts: readonly Act[];
  readonly isQuiet: boolean;
  private readonly against: Against[] = [];
  /** Those of one yes together. */
  private readonly takes: Order[][] = [];
  private count = 0;
  /** Those that the judge plays itself. A real one that is part of the day speaks for itself. */
  private readonly rooms: readonly call.Room[];

  constructor(
    private readonly town: Town,
    stations: readonly Station[],
  ) {
    const secret = betweenServices(town.seed);
    town.book.isHeld = this.isHeld;
    this.rooms = PLAYED.filter((room) => !town.services.has(ROOMS[room]));
    this.front = new Front<Service | Human>(town, {
      prefix: 'money',
      unsure: ['money.unseen'],
      stations,
      nameOf: (who) => (typeof who === 'string' ? who : who.key),
      proof: (who, { method, url, text }) =>
        typeof who === 'string'
          ? serviceCallSigner({ service: who, audience: 'svc-money', legacySecret: secret, s2s: undefined })(text, {
              method,
              url,
              contentType: 'application/json',
            })
          : town.people.door.says(who.key),
    });
    const { dice, people } = town;
    const some = (work: (one: Order) => Promise<unknown>, good: (one: Order) => boolean) => async (): Promise<unknown> => {
      const all = this.orders.filter(good);
      const from = dice.chance(0.8) ? all.slice(-6) : all;
      return from.length === 0 ? undefined : work(dice.one(from));
    };
    const open = (o: Order) => !o.dropped;
    const everybody: Act[] = [
      { weight: 4, does: () => this.shuts(dice.one(people.all)) },
      { weight: 2, does: () => this.limits(dice.one(people.all)) },
      { weight: 4, does: () => this.statement(dice.one(people.all)) },
    ];
    // Where every part of the app is the real one, people only say what may leave.
    this.isQuiet = this.rooms.length === 0;
    this.acts =
      this.rooms.length === 0
        ? everybody
        : [
            ...everybody,
            { weight: 26, does: () => this.pays() },
            { weight: 5, does: () => this.atOnce() },
            { weight: 4, does: () => this.ahead() },
            {
              weight: 22,
              does: some(
                (o) => this.send(o),
                (o) => open(o) && o.deal.yes,
              ),
            },
            { weight: 10, does: some((o) => this.asks(this.with(o)), open) },
            {
              weight: 5,
              does: some(
                (o) => this.less(o),
                (o) => open(o) && o.deal.yes,
              ),
            },
            {
              weight: 4,
              does: some(
                (o) => this.turnsRound(o),
                (o) => open(o) && !o.sent,
              ),
            },
            {
              weight: 4,
              does: some(
                (o) => this.cancel(o),
                (o) => open(o) && o.deal.yes,
              ),
            },
            {
              weight: 2,
              does: some(
                (o) => this.elsewhere(o),
                (o) => open(o) && o.deal.yes,
              ),
            },
            {
              weight: 9,
              does: some(
                (o) => this.givesBack(o),
                (o) => o.gives === null && this.book.everPaid(o.deal),
              ),
            },
            {
              weight: 6,
              does: some(
                (o) => this.otherTerms(o),
                (o) => o.deal.yes,
              ),
            },
            {
              weight: 3,
              does: some(
                (o) => this.wrongBack(o),
                (o) => o.gives === null && this.book.everPaid(o.deal),
              ),
            },
            {
              weight: 8,
              does: some(
                (o) => this.read(o),
                () => true,
              ),
            },
            {
              weight: 5,
              does: some(
                (o) => this.strangers(o),
                () => true,
              ),
            },
          ];
  }
  private wardOf = (who: Human): Ward => this.book.wardOf(who);
  private get book(): Book {
    return this.town.book;
  }
  private get orders(): Order[] {
    return this.takes.flat();
  }
  private with = (one: Order): Order[] => sure(this.takes.find((all) => all.includes(one)));
  private get now(): bigint {
    return BigInt(this.town.world.seconds);
  }

  // ------------------------------------------------------------------ what the parts of the app do

  private order(
    room: call.Room,
    who: Human,
    what: { to: Human; units: bigint; from?: bigint | null; dies: bigint; gives?: Order | null },
  ): Order {
    const { to, units, from = null, dies, gives = null } = what;
    const name = `${gives === null ? 'pays' : 'back'} ${++this.count}`;
    const key = `payment:${randomUUID()}`;
    const deal = this.book.add({ name: `${room} ${name}`, kind: 'pay', who, payees: [to], units, note: name, part: PART });
    deal.isBack = gives !== null;
    this.book.number(deal, { nonce: pretendKey(`${this.town.seed} ${name}`), validAfter: from ?? 0n, validBefore: dies });
    const terms: call.Terms = {
      key,
      amount: usd(units),
      to: to.address,
      toUser: to.id,
      nonce: sure(deal.numbers[0]),
      validFrom: from === null ? null : call.toInstant(from),
      diesAt: call.toInstant(dies),
      what: { kind: gives === null ? 'person' : 'refund', title: name, payee: to.key },
      refunds: gives?.key ?? null,
    };
    return {
      room,
      key,
      deal,
      to,
      terms,
      asked: [units],
      gives,
      first: null,
      there: null,
      under: 0,
      sent: false,
      final: false,
      dropped: false,
      unheard: null,
      early: null,
    };
  }
  /** Somebody pays somebody, at once or on later days, in either part of the app. */
  private pays(carried = false): Promise<unknown> {
    const { dice, people, usdc } = this.town;
    const who = dice.one(people.all);
    const to = dice.one(people.all.filter((h) => h !== who));
    const room = dice.one(this.rooms);
    const has = usdc.units(who.address);
    const times = dice.chance(0.25) ? dice.whole(2, 4) : 1;
    // Often more than half of what is there, so that two of them can't both be paid.
    const units = dice.chance(0.5) && has > 10n ? (has * BigInt(dice.whole(35, 100))) / 100n : BigInt(dice.whole(1, 30_000_000));
    const from = dice.chance(0.55) ? null : this.now + BigInt(dice.chance(0.4) ? dice.whole(5, 200) : dice.whole(3_000, 200_000));
    const lasts = BigInt(dice.one([90, 900, 7_200, 90_000]));
    const all = Array.from({ length: times }, (_, i) => {
      const day = BigInt(i) * 86_400n;
      const start = i === 0 ? from : (from ?? this.now) + day;
      return this.order(room, who, { to, units: units / BigInt(times) + 1n, from: start, dies: (start ?? this.now) + lasts });
    });
    this.takes.push(all);
    this.book.say(
      `${who.key} pays ${to.key} ${times} times ${sure(all[0]).terms.amount} in ${room}, from ${from ?? 'now'}: ${all.map((o) => o.deal.note).join(', ')}`,
    );
    return carried ? Promise.resolve() : this.asks(all);
  }
  /** They said how much may leave in a day, and then agree to several payments that begin around one moment ahead. */
  private async ahead(): Promise<void> {
    const { dice, people } = this.town;
    const who = dice.one(people.all);
    const limit = mostOf(this.wardOf(who), Date.now());
    if (limit === null) return this.limits(who);
    const start = BigInt(
      dice.one([
        65,
        65,
        dice.whole(3_000, 80_000),
        ...[43_200, 86_400].flatMap((at) => [at - dice.whole(20, 900), at + dice.whole(20, 900)]),
      ]),
    );
    for (let i = dice.whole(2, 4); i > 0; i--) {
      const to = dice.one(people.all.filter((h) => h !== who));
      const from = dice.chance(0.2) ? null : this.now + start + BigInt(dice.whole(0, 600));
      const units = (limit * BigInt(dice.whole(30, 90))) / 100n + 1n;
      const one = this.order(dice.one(this.rooms), who, { to, units, from, dies: (from ?? this.now) + 7_200n });
      this.takes.push([one]);
      this.book.say(`${who.key} pays ${to.key} ${usd(units)} of ${usd(limit)} a day, from ${from ?? 'now'}: ${one.deal.note}`);
      await this.asks([one]);
    }
  }
  /** Two parts of the app, or two devices, at the same moment, and there is enough for one of them only. */
  private async atOnce(): Promise<void> {
    const { dice, people, usdc } = this.town;
    const who = dice.one(people.all);
    const units = (usdc.units(who.address) * BigInt(dice.whole(51, 95))) / 100n;
    if (units === 0n) return;
    await Promise.all(
      [0, 1].map((i) => {
        const to = dice.one(people.all.filter((h) => h !== who));
        const room = this.rooms[i] ?? dice.one(this.rooms);
        const one = this.order(room, who, { to, units, dies: this.now + BigInt(dice.one([900, 7_200])) });
        this.takes.push([one]);
        this.book.say(`${who.key} pays ${to.key} ${usd(units)} in ${room} at the same moment: ${one.deal.note}`);
        return this.asks([one]);
      }),
    );
  }
  /** Asked before anything is signed, and asked again with the same keys by whoever never heard. */
  private async asks(all: readonly Order[], units?: bigint, times = this.town.dice.chance(0.15) ? 2 : 1): Promise<Heard> {
    const { dice, world } = this.town;
    const { book } = this;
    const one = sure(all[0]);
    const who = one.deal.who;
    const names = all.map((o) => o.deal.note).join(', ');
    const once = (): Promise<Heard> => {
      const asked = world.newest;
      const at: Began = { from: Date.now(), limit: null, isNew: false, there: Date.now() };
      for (const o of all) {
        o.first ??= asked;
        o.early ??= o.gives !== null && !o.gives.final;
        o.under++;
        if (units !== undefined) o.asked.push(units);
        o.deal.signed = true;
      }
      const input: call.Take = {
        userId: who.id,
        wallet: who.address,
        takes: all.map((o) => ({ ...o.terms, amount: usd(units ?? dice.one(o.deal.amounts)) })),
      };
      return this.front.ask(ROOMS[one.room], call.MONEY_TAKE, {
        body: input,
        goes: () => {
          at.isNew = all.some((o) => o.there === null);
          at.limit = mostOf(this.wardOf(who), Date.now());
          at.there = Math.max(...all.map((o) => (o.there ??= Date.now())));
        },
        done: (heard) => this.answered(all, heard, { ...at, units }),
      });
    };
    const heard = await Promise.all(Array.from({ length: times }, once));
    if (!heard.some((h) => h.is !== 'nothing') && dice.chance(0.5)) heard.push(await once());
    const said = heard.find((h) => h.is !== 'nothing') ?? sure(heard[0]);
    book.say(`${names}${units === undefined ? '' : ` for ${usd(units)}`}: ${said.is === 'no' ? said.code : said.is}`);
    return said;
  }
  private answered(all: readonly Order[], heard: Heard, { units, ...at }: Began & { units: bigint | undefined }): void {
    const { book } = this;
    const { deal, first } = sure(all[0]);
    const name = all.map((o) => o.deal.name).join(', ');
    for (const o of all) o.under--;
    if (heard.is === 'yes') {
      const { promises } = call.MONEY_TAKE.output.parse(heard.json);
      const isMore = all.some((o) => !o.deal.yes);
      book.must(
        '4 receipts',
        promises.length === all.length && all.every((o, i) => promises[i]?.key === o.key),
        () => `${name} were asked, and the answer is about ${promises.map((p) => p.key).join(', ')}`,
      );
      for (const [i, o] of all.entries()) {
        const { over, no } = o.deal;
        // Of a group that is asked for again each is told for itself, and what is over stays over.
        const isOver = promises[i]?.state === 'released';
        book.must('8 a no is a no', over === null || isOver, () => `${o.deal.name} was over (${over}), and is promised again`);
        book.must('8 a no is a no', no === null, () => `${o.deal.name} was refused with ${no}, and the same key is promised now`);
        o.deal.yes = true;
        o.deal.agreed ??= { from: Math.min(at.from, o.unheard ?? at.from), to: Date.now() };
        if (units !== undefined && !o.deal.amounts.includes(units)) o.deal.amounts.push(units);
        const promise = promises[i];
        if (promise !== undefined) this.holds(o, promise);
      }
      // What was signed before anybody was asked was never judged, and less of it is no new promise.
      if (first !== null && isMore) book.taken(deal.who, first, { what: name, deals: all.map((o) => o.deal) });
      this.backNotAbove(all);
      this.keepsWard(all, at);
      if (!at.isNew) this.stillKeeps(all, at);
      return;
    }
    if (heard.is === 'nothing') for (const o of all) o.unheard ??= at.from;
    if (heard.is !== 'no') return;
    // Two amounts at once: the lower one came first, and then the other is more than was agreed to.
    if (heard.code === 'money.key_used' && units !== undefined && all.some((o) => o.asked.some((other) => other < units))) return;
    if (all.every((o) => !o.deal.yes)) {
      // Whoever heard a no throws the signature away, so it is the last word about this key.
      if (deal.no !== null)
        return book.must(
          '8 a no is a no',
          deal.no === heard.code,
          () => `${name} was refused with ${deal.no}, and then with ${heard.code}`,
        );
      for (const o of all) o.deal.no = heard.code;
    }
    this.noIsRight(all, heard.code, at);
  }
  /**
   * The same yes again: whoever never heard the first one asks once more. What is agreed to stays agreed to, whatever they say later, so this is held against
   * what was so since the service first had it: never off all that time, and nothing that contradicted it before.
   */
  private stillKeeps(all: readonly Order[], { from, there }: Began): void {
    const { who } = sure(all[0]).deal;
    const name = all.map((o) => o.deal.name).join(', ');
    const isOn = this.wardOf(who).off.between(Math.min(from, there), Date.now()).includes(false);
    this.book.must('5 off', isOn, () => `${name} was agreed to again, and all was off since it was asked first`);
    this.book.must(
      '3 free',
      !this.isHeld(who, there),
      () => `${name} was agreed to again, and something contradicted it before it was asked first`,
    );
  }
  /** Once "off" is answered nothing new is agreed to, and never more in a day than they said. */
  private keepsWard(all: readonly Order[], { from, limit, isNew }: Began): void {
    const { who } = sure(all[0]).deal;
    const name = all.map((o) => o.deal.name).join(', ');
    this.book.must('5 off', who.frozen.between(from, Date.now()).includes(false), () => `${name} got a yes while everything is frozen`);
    if (!isNew) return;
    this.book.must(
      '3 free',
      !this.isHeld(who),
      () => `${name} was agreed to, and something that contradicts it can still leave the wallet`,
    );
    this.book.must('5 off', this.wardOf(who).off.between(from, Date.now()).includes(false), () => `${name} was agreed to while all is off`);
    const today = (o: Order): boolean => o.gives === null && o.terms.validFrom === null;
    if (limit !== null)
      this.book.keepsDays(
        all.map((o) => o.deal),
        limit,
      );
    if (limit === null || !all.some(today)) return;
    // What hasn't left can still leave today, however long ago it was agreed to. Only what left for good, or ran out, before
    // that counts on its own day.
    const yesterday = this.now - 86_400n;
    const wentBefore = (o: Order): boolean => o.deal.validBefore <= yesterday || this.book.wentBefore(o.deal, yesterday);
    const used = this.orders
      .filter((o) => o.deal.who === who && today(o) && !wentBefore(o) && o.deal.yes && o.deal.over === null && this.book.canStill(o.deal))
      // What has moved counts as what moved, and else the most that was signed can still go.
      .reduce((sum, o) => sum + ((this.book.everPaid(o.deal) ? lowest(o.deal.amounts) : null) ?? o.deal.units), 0n);
    this.book.must('5 off', used <= limit, () => `with ${name} ${usd(used)} leaves ${who.key} in a day, and they said ${usd(limit)}`);
  }
  /** Everything off, or on again. The answer to "off" names all that can still go. */
  private async shuts(who: Human): Promise<void> {
    const ward = this.wardOf(who);
    const { off } = ward;
    if (ward.isMoving) return;
    ward.isMoving = true;
    const to = !off.now;
    const before = this.orders.filter((o) => o.deal.who === who && o.deal.yes && !o.final && o.deal.over === null);
    const change = off.begins(to, Date.now());
    const heard = await this.front.ask(who, to ? call.MONEY_OFF : call.MONEY_ON, {
      done: (said) => {
        ward.isMoving = false;
        if (said.is === 'yes') change.over(Date.now());
      },
    });
    this.book.say(`${who.key} turns everything ${to ? 'off' : 'on'}: ${heard.is}`);
    if (heard.is !== 'yes' || !to) return;
    const list = call.MONEY_OFF.output.parse(heard.json).open.map((one) => one.id);
    for (const o of before.filter((one) => !list.includes(`${one.room}/${one.key}`))) {
      const now = await this.read(o);
      const isOver = now === null || now.state === 'final' || now.state === 'released';
      this.book.must('5 off', isOver, () => `${who.key} turned all off, and isn't told that ${o.deal.name} can still go`);
    }
  }
  private async limits(who: Human): Promise<void> {
    const { dice } = this.town;
    const ward = this.wardOf(who);
    const units = BigInt(dice.whole(1, 60)) * 1_000_000n;
    ward.maybe.push(units);
    const asked: Limit = { units, there: null, over: null, isTold: false };
    ward.limits.push(asked);
    const heard = await this.front.ask(who, call.MONEY_DAY, {
      body: { day: usd(units) },
      goes: () => void (asked.there = Date.now()),
      done: (said) => void ([asked.over, asked.isTold] = [Date.now(), said.is === 'yes']),
    });
    this.book.say(`${who.key} wants no more than ${usd(units)} to leave in a day: ${heard.is}`);
    if (heard.is !== 'yes') return;
    const said = call.MONEY_DAY.output.parse(heard.json);
    const most = mostOf(ward, Date.now());
    const isLow = said.day !== null && most !== null && unitsOf(said.day) <= most;
    this.book.must('5 off', isLow, () => `${who.key} said ${most === null ? 'nothing' : usd(most)} a day, and reads ${said.day}`);
  }
  /** What they read of their own payments: theirs alone, and as the network has them. */
  private async statement(who: Human): Promise<void> {
    const heard = await this.front.ask(who, call.MONEY_RECEIPTS);
    if (heard.is !== 'yes') return;
    for (const one of call.MONEY_RECEIPTS.output.parse(heard.json).receipts) {
      this.book.must('6 private', one.wallet === who.address, () => `${who.key} reads ${one.id}, which left ${one.wallet}`);
      const o = this.orders.find((other) => `${other.room}/${other.key}` === one.id);
      if (o === undefined) continue;
      const { toUser, refunds } = o.terms;
      this.holds(o, { ...one, userId: who.id, key: o.key, toUser, refunds });
      const back = this.orders
        .filter((other) => other.gives === o && this.book.everPaid(other.deal))
        .reduce((sum, b) => sum + b.deal.units, 0n);
      this.book.must(
        '4 receipts',
        unitsOf(one.refunded) <= back,
        () => `${o.deal.name} says ${one.refunded} came back, and ${usd(back)} did`,
      );
    }
  }
  /** What was given back of one payment is never more than it was. */
  private backNotAbove(all: readonly Order[]): void {
    for (const paid of new Set(all.flatMap((o) => o.gives ?? []))) {
      const { deal } = paid;
      const isThere = this.book.moved(deal).some((m) => !this.book.elsewhere.has(m.tx) && this.book.world.where(m.tx)?.final === true);
      this.book.must('2 as signed', isThere, () => `something of ${deal.name} is given back, and it isn't there for good`);
      const back = this.orders.filter((o) => o.gives === paid && o.deal.yes && o.deal.over === null && this.book.canStill(o.deal));
      const sum = back.reduce((n, o) => n + (this.book.paidBy(o.deal) ?? o.deal.units), 0n);
      const was = this.book.paidBy(deal) ?? deal.units;
      this.book.must('2 as signed', sum <= was, () => `${usd(sum)} of ${deal.name} is given back, and it was ${usd(was)}`);
    }
  }
  /** A no costs somebody a payment, so it needs its reason too. */
  private noIsRight(all: readonly Order[], code: string, began: Began): void {
    const { book } = this;
    const from = all.reduce((least, { unheard }) => Math.min(least, unheard ?? least), began.from);
    const { deal, first } = sure(all[0]);
    const name = all.map((o) => o.deal.name).join(', ');
    const deals = all.map((o) => o.deal);
    if (code === 'money.not_enough' && first !== null) {
      // A no is final, and its answer can be lost for long: what counted may be a block replaced many times since.
      const blocks = book.since(first, { branches: Infinity });
      // By the latest time that anybody has seen, also where the block is an older one.
      const by = this.now + SOON + 10n;
      const now = deals.filter((d) => d.validAfter <= by).reduce((sum, d) => sum + d.units, 0n);
      const seen = blocks.map((block) => ({
        block,
        has: book.hadAt(deal.who, block, from),
        owes: book.mayOwe(deal.who, block, { by, but: deals }),
      }));
      const short = seen.some(({ has, owes }) => has - owes < now);
      const [least] = seen.toSorted((a, b) => Number(a.has - a.owes - (b.has - b.owes)));
      const others = book.deals
        .filter((d) => d.who === deal.who && !deals.includes(d))
        .map((d) => `${d.name} ${usd(d.units)} from ${d.validAfter}`);
      book.must(
        '3 free',
        short,
        () =>
          `${name} was refused, and ${deal.who.key} had enough at every block since: at the least ${usd(least?.has ?? 0n)} less ` +
          `${usd(least?.owes ?? 0n)} in block ${least?.block.number} of ${blocks.length}, by ${by}, asked at ${from}. Others: ${others.join(', ')}. Given: ${book.giftsTo(deal.who)}`,
      );
      return;
    }
    if (code === 'money.over') {
      // As long as one of them stands, the others aren't thrown away with those that are over. Before any of them stood, one that is over is enough.
      const isOver = (o: Order): boolean => o.deal.over !== null || o.deal.validBefore <= this.now + 5n || book.everUsed(o.deal);
      const over = all.some((o) => o.deal.yes) ? all.every(isOver) : all.some(isOver);
      book.must('8 a no is a no', over, () => `${name} was refused as over, and it isn't`);
      return;
    }
    const ward = this.wardOf(deal.who);
    if (code === 'money.off') {
      book.must('8 a no is a no', ward.off.between(from, Date.now()).includes(true), () => `${name} was refused, and nothing was off`);
      return;
    }
    if (code === 'money.over_day') {
      const limit = lowest(ward.maybe);
      const others = book.deals.filter((d) => d.who === deal.who && d.part !== PART).reduce((sum, d) => sum + d.units, 0n);
      const most = this.orders
        // What goes back counts like a payment too: these parts of the app don't say beforehand that it does.
        .filter((o) => o.deal.who === deal.who && o.deal.signed && (o.deal.no === null || all.includes(o)))
        .reduce((sum, o) => sum + o.deal.units, others);
      book.must('8 a no is a no', limit !== null && most > limit, () => `${name} was refused for the day, with ${usd(most)} at most`);
      return;
    }
    if (code === 'money.frozen') {
      book.must(
        '8 a no is a no',
        deal.who.frozen.between(from, Date.now()).includes(true),
        () => `${name} was refused as frozen, and nobody froze it`,
      );
      return;
    }
    if (code === 'money.wallet_held') {
      const held = this.against.some((one) => one.who === deal.who);
      book.must('8 a no is a no', held, () => `${name} was refused, and nothing contradicts what stands for that wallet`);
      return;
    }
    if (code === 'money.refund_unknown' || code === 'money.refund_early') {
      const early = all.some((o) => o.early);
      book.must('8 a no is a no', early, () => `${name} was refused with ${code}, and what it gives back was there for good`);
      return;
    }
    const known = code === 'money.refund_too_much';
    const used = code === 'money.number_used' && deals.some((d) => book.everUsed(d));
    book.must('8 a no is a no', used || (known && all.some((o) => o.gives !== null)), () => `${name} was refused with ${code}`);
    for (const paid of new Set(all.flatMap((o) => (code === 'money.refund_too_much' ? (o.gives ?? []) : [])))) {
      const back = this.orders.filter(
        (o) =>
          o.gives === paid && (o.deal.no === null || all.includes(o)) && (o.deal.over === null || all.some((one) => one.unheard !== null)),
      );
      const sum = back.reduce((n, o) => n + o.deal.units, 0n);
      const least = paid.deal.amounts.reduce((a, b) => (a < b ? a : b));
      book.must(
        '8 a no is a no',
        sum > least,
        () => `${name} was refused as too much, and only ${usd(sum)} of ${paid.deal.name} is asked back`,
      );
    }
  }

  private async moves(o: Order, { to, units, by = ANYBODY }: { to: Address; units: bigint; by?: Address }): Promise<Hex> {
    const { deal } = o;
    const [from, nonce] = [deal.who.address, sure(deal.numbers[0])];
    const { validAfter, validBefore } = deal;
    const signature = await deal.who.wallet.signTypedData({
      domain: this.town.usdc.domain,
      types: TYPES,
      primaryType: 'TransferWithAuthorization',
      message: { from, to, value: units, validAfter, validBefore, nonce },
    });
    const args = [from, to, units, validAfter, validBefore, nonce, signature] as const;
    const data = encodeFunctionData({ abi: USDC_ABI, functionName: 'transferWithAuthorization', args });
    return this.town.world.send({ from: by, to: this.town.usdc.address, data });
  }
  /** Signed and sent, or sent once more. Each amount that was agreed to can come from somewhere. */
  private async send(o: Order): Promise<void> {
    o.sent = true;
    await this.moves(o, { to: o.to.address, units: this.town.dice.one(o.deal.amounts) });
    this.book.say(`${o.deal.note} is sent`);
  }
  private async less(o: Order): Promise<void> {
    const least = o.deal.amounts.reduce((a, b) => (a < b ? a : b));
    if (least < 2n) return;
    await this.asks([o], (least * BigInt(this.town.dice.whole(1, 99))) / 100n + 1n);
  }
  /** They never sign it after all, and nobody here can know that: it is promised until its time is over. */
  private async turnsRound(o: Order): Promise<void> {
    [o.dropped, o.deal.stopping] = [true, true];
    this.book.say(`${o.deal.who.key} never sends ${o.deal.note}`);
  }
  private async cancel(o: Order, by = ANYBODY): Promise<void> {
    [o.dropped, o.deal.stopping] = [true, true];
    const { who, numbers } = o.deal;
    const nonce = sure(numbers[0]);
    const signature = await who.wallet.signTypedData({
      domain: this.town.usdc.domain,
      types: TYPES,
      primaryType: 'CancelAuthorization',
      message: { authorizer: who.address, nonce },
    });
    const data = encodeFunctionData({ abi: USDC_ABI, functionName: 'cancelAuthorization', args: [who.address, nonce, signature] });
    this.town.world.send({ from: by, to: this.town.usdc.address, data });
    this.book.say(`${who.key} stops ${o.deal.note} at the token`);
  }
  /** The payer signs the same number for somebody else, in another app. */
  private async elsewhere(o: Order): Promise<void> {
    [o.dropped, o.deal.stopping] = [true, true];
    const to = this.town.dice.one(this.town.people.all.filter((h) => h !== o.to && h !== o.deal.who));
    this.book.elsewhere.add(await this.moves(o, { to: to.address, units: o.deal.units }));
    this.book.say(`${o.deal.who.key} uses the number of ${o.deal.note} elsewhere`);
  }
  /** Whoever was paid gives some or all of it back, sometimes more than once, and sometimes they try more than it was. */
  private async givesBack(paid: Order): Promise<void> {
    const { dice } = this.town;
    const units = dice.chance(0.4) ? paid.deal.units : (paid.deal.units * BigInt(dice.whole(20, 120))) / 100n + 1n;
    const dies = this.now + BigInt(dice.one([900, 7_200, 90_000]));
    const times = dice.chance(0.2) ? 2 : 1;
    const all = Array.from({ length: times }, () => this.order(paid.room, paid.to, { to: paid.deal.who, units, dies, gives: paid }));
    this.takes.push(all);
    this.book.say(`${paid.to.key} gives ${times} times ${usd(units)} of ${paid.deal.note} back: ${all.map((o) => o.deal.note).join(', ')}`);
    await this.asks(all);
  }

  /** The same key for something else, or the same number for another key, in either part of the app: never a yes. */
  private async otherTerms(o: Order): Promise<void> {
    const { dice, people } = this.town;
    const other = dice.one(people.all.filter((h) => h !== o.to && h !== o.deal.who));
    const [room, terms, what] = dice.one([
      [o.room, { ...o.terms, amount: usd(o.deal.units + 1n) }, 'for more'],
      [o.room, { ...o.terms, to: other.address, toUser: other.id }, 'to somebody else'],
      [o.room, { ...o.terms, key: `payment:${randomUUID()}` }, 'under another key'],
      [dice.one(PLAYED.filter((r) => r !== o.room)), o.terms, 'in the other part of the app'],
    ] as const);
    const { who } = o.deal;
    const heard = await this.front.ask(ROOMS[room], call.MONEY_TAKE, { body: { userId: who.id, wallet: who.address, takes: [terms] } });
    this.book.must('1 once', heard.is !== 'yes', () => `${o.deal.name} was promised again ${what}`);
  }
  /** Somebody who never paid it gets it back, or somebody gives it back who never got it: never a yes. */
  private async wrongBack(paid: Order): Promise<void> {
    const { dice, people } = this.town;
    const { who } = paid.deal;
    const other = dice.one(people.all.filter((h) => h !== who && h !== paid.to));
    const [by, to] = dice.chance(0.5) ? [paid.to, other] : [other, who];
    const { terms } = this.order(paid.room, by, { to, units: 1n, dies: this.now + 900n, gives: paid });
    const body = { userId: by.id, wallet: by.address, takes: [terms] };
    const heard = await this.front.ask(ROOMS[paid.room], call.MONEY_TAKE, { body });
    this.book.must('2 as signed', heard.is !== 'yes', () => `${by.key} may give ${paid.deal.name} back to ${to.key}`);
  }
  /** Whoever isn't this part of the app, or asks for somebody else, learns nothing about it and changes nothing. */
  private async strangers(o: Order): Promise<void> {
    const { dice } = this.town;
    const { who } = o.deal;
    const other = dice.one(this.town.people.all.filter((h) => h !== who));
    const [mine, theirs] = [ROOMS[o.room], { userId: other.id, wallet: who.address }];
    const whose = { userId: who.id, wallet: who.address };
    const by = dice.one(['svc-bank', 'svc-notify', ROOMS[dice.one(PLAYED.filter((r) => r !== o.room))]] as const);
    const isTheirs = this.orders.some((one) => one.deal.who === who && one.deal.yes);
    const reads = (service: Service, body: object) => this.front.ask(service, call.MONEY_PROMISE_READ, { body: { ...body, key: o.key } });
    const somebody = `${other.key} was answered about ${o.deal.name}`;
    const tries: (readonly [string, () => Promise<Heard>])[] = [
      [`${by} was answered about ${o.deal.name}`, () => reads(by, whose)],
      [somebody, () => reads(mine, theirs)],
      [somebody, () => reads(mine, { ...whose, wallet: other.address })],
    ];
    // Whose wallet it is stands from the first yes on.
    if (isTheirs)
      tries.push(
        [`${other.key} was told what is in the wallet of ${who.key}`, () => this.front.ask(mine, call.MONEY_PURSE, { body: theirs })],
        [
          `${other.key} pays out of the wallet of ${who.key}`,
          () => {
            const { terms } = this.order(o.room, who, { to: other, units: 1n, dies: this.now + 900n });
            return this.front.ask(mine, call.MONEY_TAKE, { body: { ...theirs, takes: [{ ...terms, toUser: other.id }] } });
          },
        ],
      );
    const [what, tried] = dice.one(tries);
    const heard = await tried();
    this.book.must('6 private', heard.is !== 'yes', () => what);
  }

  // ------------------------------------------------------------------ what it says

  /** What the network made of it, on the branch that wins. */
  private truth(o: Order): 'moved' | 'other' | null {
    const { usdc, world } = this.town;
    const fate = usdc.fate(o.deal.who.address, sure(o.deal.numbers[0]), world.newest);
    if (fate === null) return null;
    return this.book.moved(o.deal).some((m) => !this.book.elsewhere.has(m.tx)) ? 'moved' : 'other';
  }
  /** One promise as the service tells it, held against what the network shows. */
  private holds(o: Order, p: call.MoneyPromise): void {
    const { book } = this;
    const { deal, terms } = o;
    const name = `${deal.name} is said to be ${p.state}`;
    const same =
      p.room === o.room &&
      p.key === o.key &&
      p.userId === deal.who.id &&
      p.wallet === deal.who.address &&
      p.to === terms.to &&
      p.nonce === terms.nonce &&
      p.validFrom === terms.validFrom &&
      p.diesAt === terms.diesAt &&
      o.asked.includes(unitsOf(p.amount));
    book.must('4 receipts', same, () => `${deal.name} was ${JSON.stringify(terms)}, and is kept as ${JSON.stringify(p)}`);
    if (p.state === 'released') {
      const why = String(p.why);
      if (why === 'stopped') book.must('7 settles', this.truth(o) !== 'moved', () => `${name}, and it moved`);
      if (why === 'ran_out')
        book.must('8 a no is a no', deal.validBefore <= BigInt(secondOf(book.world.final)), () => `${name}: its time isn't over`);
      deal.over ??= why;
    }
    if (p.state === 'later') {
      // Right after a start it hasn't seen the network yet, and goes by the clock.
      const soon = deal.validAfter > BigInt(Math.min(book.seen, Math.floor(Date.now() / 1000)));
      book.must('3 free', p.validFrom !== null && soon, () => `${name}, and its time has begun`);
    }
    if (p.state === 'taken') {
      const begun = deal.validAfter <= BigInt(secondOf(book.world.newest)) + SOON + 5n;
      book.must('3 free', begun, () => `${name}, and it can't leave before ${p.validFrom}`);
    }
    const arrived = p.state === 'arrived' || p.state === 'final';
    book.must('4 receipts', arrived === (p.fact !== null), () => `${name}, with ${JSON.stringify(p.fact)}`);
    if (!arrived || p.fact === null) return;
    const [chain, tx = '0x', log] = p.fact.id.split(':');
    const hash = hexOf(tx);
    const { at, amount } = p.fact;
    const real = book
      .everMoved(hash)
      .some(
        (m) =>
          m.nonce !== null &&
          deal.numbers.includes(lower(m.nonce)) &&
          m.to === o.to.address &&
          m.log === Number(log) &&
          usd(m.units) === amount &&
          m.second === Date.parse(at) / 1000,
      );
    const good = real && book.mayStand(hash) && chain === String(book.world.chainId) && !book.elsewhere.has(hash);
    book.must('4 receipts', good, () => `${name} by ${p.fact?.id} with ${amount} at ${at}, and no block ever held that`);
    if (p.state !== 'final') return;
    // For good is only what lies in the branch that won, with what it says there.
    const stands = book.moved(deal).some((m) => m.tx === hash && usd(m.units) === amount && secondOf(m.block) === Date.parse(at) / 1000);
    book.must(
      '4 receipts',
      stands,
      () => `${name} by ${p.fact?.id} with ${amount} at ${at}, and the block that counts holds something else`,
    );
    o.final = true;
    book.must('4 receipts', book.world.where(hash)?.final === true, () => `${name}, and the network can still take it back`);
  }
  private async read(o: Order): Promise<call.MoneyPromise | null> {
    const known = o.deal.yes;
    const heard = await this.front.ask(ROOMS[o.room], call.MONEY_PROMISE_READ, {
      body: { userId: o.deal.who.id, wallet: o.deal.who.address, key: o.key },
    });
    if (heard.is === 'no') this.book.must('7 settles', !known, () => `${o.deal.name} was promised, and nobody knows it: ${heard.code}`);
    if (heard.is !== 'yes') return null;
    const promise = call.MONEY_PROMISE_READ.output.parse(heard.json);
    this.holds(o, promise);
    return promise;
  }
  /** What one wallet is said to have free, held against the network and against what was promised. */
  private isHeld = (who: Human, before = Infinity): boolean =>
    this.against.some(
      (one) => one.who === who && one.from < before && one.dies > this.now && this.town.usdc.fate(who.address, one.number) === null,
    );
  private async purse(who: Human): Promise<call.Purse | null> {
    const { book, town } = this;
    const before = book.deals.filter((d) => d.yes);
    const input = { userId: who.id, wallet: who.address };
    const heard = await this.front.ask(ROOMS[town.dice.one(this.rooms.length === 0 ? PLAYED : this.rooms)], call.MONEY_PURSE, {
      body: input,
    });
    if (heard.is !== 'yes') return null;
    const seen = call.MONEY_PURSE.output.parse(heard.json);
    const { asOf, has, promised, free, later } = seen;
    if (asOf === null || has === null || promised === null || free === null) {
      const nobody = asOf === null && has === null && promised === null && free === null && later.length === 0;
      book.must('3 free', nobody, () => `${who.key} reads half of what nobody could see: ${JSON.stringify(seen)}`);
      return null;
    }
    book.must(
      '3 free',
      !this.isHeld(who),
      () => `${who.key} reads ${free} free, and something that contradicts that can still leave the wallet`,
    );
    const second = Date.parse(asOf) / 1000;
    const blocks = book.blocksAt(second).filter((block) => usd(town.usdc.units(who.address, block)) === has);
    book.must('3 free', blocks.length > 0, () => `${who.key} reads ${has} as of ${asOf}, and never had that then`);
    const [least, most] = [
      blocks.map((block) => book.owes(who, block, before)).reduce((a, b) => (a < b ? a : b), blocks.length === 0 ? 0n : 1n << 120n),
      blocks.map((block) => book.mayOwe(who, block, { by: this.now + SOON })).reduce((a, b) => (a > b ? a : b), 0n),
    ];
    const says = unitsOf(promised);
    const what = `${who.key} reads ${promised} promised as of ${asOf}`;
    const all = (): string =>
      before
        .filter((d) => d.who === who && d.over === null && d.validAfter < BigInt(second) && d.validBefore > BigInt(second))
        .map(
          (d) =>
            `${d.name} ${usd(d.units)} in ${[...book.world.blocksWith(book.moved(d)[0]?.tx ?? '0x')].map((b) => b.number).join('/') || 'no block'}`,
        )
        .join(', ');
    book.must(
      '3 free',
      says >= least,
      () =>
        `${what}, and it is ${usd(least)}, at ${blocks.map((b) => `${b.number}${book.world.chain.has(b) ? '' : ' left'}`).join('/')}: ${all()}`,
    );
    book.must('3 free', blocks.length === 0 || says <= most, () => `${what}, and it can't be more than ${usd(most)}`);
    const rest = unitsOf(has) - says;
    book.must('3 free', free === usd(rest < 0n ? 0n : rest), () => `${who.key} reads ${free} free, of ${has} less ${promised}`);
    for (const day of later) {
      const real = this.orders.some(
        (o) =>
          o.deal.who === who &&
          o.terms.validFrom === day.from &&
          o.terms.what.title === day.what.title &&
          o.asked.includes(unitsOf(day.amount)),
      );
      const others = book.deals.some(
        (d) =>
          d.who === who &&
          d.part !== PART &&
          d.validAfter === BigInt(Date.parse(day.from) / 1000) &&
          d.amounts.includes(unitsOf(day.amount)),
      );
      book.must('4 receipts', real || others, () => `${who.key} reads ${day.amount} on ${day.from}, and nobody asked for it`);
    }
    return seen;
  }

  // ------------------------------------------------------------------ the day

  /** What each part had promised before promises were kept here. Until both have said it, nobody gets a yes. */
  async begins(): Promise<void> {
    const { dice, people } = this.town;
    const { book } = this;
    if (this.rooms.length === 0) return;
    for (let i = dice.whole(0, 5); i > 0; i--) await this.pays(true);
    const early = this.order(dice.one(this.rooms), dice.one(people.all), { to: sure(people.all[0]), units: 1n, dies: this.now + 900n });
    const { who } = early.deal;
    // It can be on its way still when they have all said it.
    early.deal.signed = true;
    const body = { userId: who.id, wallet: who.address, takes: [early.terms] };
    const heard = await this.front.ask(ROOMS[early.room], call.MONEY_TAKE, { body });
    book.must('3 free', heard.is !== 'yes', () => `a yes before anybody has said what they had promised`);
    for (const purse of people.all)
      book.must('3 free', (await this.purse(purse)) === null, () => `free before anybody has said what they had promised`);
    for (const room of this.rooms) {
      const all = this.orders.filter((o) => o.room === room);
      const rows = all.map(({ deal, terms }) => ({
        ...terms,
        userId: deal.who.id,
        wallet: deal.who.address,
        signedAt: new Date().toISOString(),
      }));
      for (const { deal } of all) deal.signed = true;
      const half = Math.ceil(rows.length / 2);
      // Some were signed for less as well, and each signature stays good.
      const less = rows.slice(0, half).map((row, i) => {
        const [units, one] = [unitsOf(row.amount), sure(all[i])];
        if (units < 2n || !dice.chance(0.4)) return row;
        one.asked.push(units / 2n);
        one.deal.amounts.push(units / 2n);
        return { ...row, amount: usd(units / 2n) };
      });
      for (const [part, last] of [
        [less, false],
        [rows, true],
      ] as const) {
        let said: Heard = { is: 'nothing' };
        for (let left = 30; left > 0 && said.is !== 'yes'; left--)
          said = await this.front.ask(ROOMS[room], call.MONEY_CARRY, { body: { rows: part, last } });
        book.must('7 settles', said.is === 'yes', () => `what ${room} had promised before was not taken over: ${JSON.stringify(said)}`);
      }
      for (const o of all) [o.deal.yes, o.first, o.there] = [true, book.world.newest, Date.now()];
      book.say(`${room} has said what it had promised before: ${all.map((o) => `${o.deal.note} ${o.terms.amount}`).join(', ')}`);
    }
    if (dice.chance(0.3)) await this.contradicts();
  }
  /** One part of the app says that something was signed which can't be true beside what stands. Nobody but that wallet hears of it. */
  private async contradicts(): Promise<void> {
    const { dice, people } = this.town;
    const { book } = this;
    const all = this.orders.filter((o) => o.deal.yes);
    if (all.length === 0) return;
    const o = dice.one(all);
    const { who } = o.deal;
    const other = dice.one(people.all.filter((h) => h !== who && h !== o.to));
    const row = { ...o.terms, userId: who.id, wallet: who.address, signedAt: new Date().toISOString() };
    const key = `payment:${randomUUID()}`;
    const dies = this.now + BigInt(dice.whole(300, 4_000));
    const own = { key, nonce: pretendKey(`${this.town.seed} against`), validFrom: null, diesAt: call.toInstant(dies) };
    const [why, bad] = dice.one([
      ['other_terms', { ...row, to: other.address, toUser: other.id }],
      ['number_used', { ...row, key }],
      ['other_owner', { ...row, ...own, userId: other.id }],
    ] as const);
    const number = lower(hexOf(bad.nonce));
    this.against.push({ who, number, dies: why === 'other_owner' ? dies : o.deal.validBefore, from: Date.now() });
    book.moments.push(why === 'other_owner' ? dies : o.deal.validBefore);
    let said: Heard = { is: 'nothing' };
    for (let left = 30; left > 0 && said.is !== 'yes'; left--)
      said = await this.front.ask(ROOMS[o.room], call.MONEY_CARRY, { body: { rows: [bad], last: false } });
    const held = said.is === 'yes' ? call.MONEY_CARRY.output.parse(said.json).held : [];
    book.say(`${o.room} says something of ${o.deal.note} that can't be true beside it: ${why}`);
    book.must(
      '7 settles',
      held[0]?.key === bad.key && held[0]?.why === why,
      () => `${why} of ${o.deal.name} was taken as ${JSON.stringify(said)}`,
    );
  }
  async looks(): Promise<void> {
    const { dice, people } = this.town;
    await Promise.all(people.all.filter(() => dice.chance(0.5)).map((who) => this.purse(who)));
    const all = this.orders.filter((o) => o.deal.yes && !o.final && o.deal.over === null);
    await Promise.all(all.filter(() => dice.chance(0.25)).map((o) => this.read(o)));
  }
  async reads(): Promise<void> {
    await Promise.all(this.orders.filter((o) => o.deal.yes && !o.final && o.deal.over === null).map((o) => this.read(o)));
  }
  async unsettled(): Promise<string[]> {
    const left: string[] = [];
    for (const all of this.takes) {
      const open = all.filter((o) => o.deal.over === null && !o.final);
      // Whoever never heard asks once more, and then it is one or the other.
      if (open.some((o) => !o.dropped && !o.deal.yes && o.deal.no === null)) await this.asks(all);
    }
    for (const o of this.orders) {
      if (o.deal.over !== null || o.final || o.deal.no !== null) continue;
      const promise = await this.read(o);
      if (promise === null || promise.state === 'final' || promise.state === 'released') continue;
      // One that begins within twelve hours is promised already, and still nobody can send it before that.
      const isEarly = o.deal.validAfter >= BigInt(secondOf(this.book.world.newest)) && this.truth(o) === null;
      if (!isEarly && !o.dropped && promise.state === 'taken' && this.truth(o) === null) await this.send(o);
      left.push(`${o.deal.name} ${promise.state === 'later' || isEarly || o.dropped ? 'is planned' : `is ${promise.state}`}`);
    }
    return left;
  }
  async last(): Promise<void> {
    const { book, town } = this;
    for (const o of this.orders) {
      const promise = await this.read(o);
      if (promise === null) continue;
      const truth = this.truth(o);
      const right = truth === 'moved' ? promise.state === 'final' : promise.state === 'released';
      book.must('4 receipts', right, () => `${o.deal.name} is ${promise.state} in the end, and the network says ${truth ?? 'nothing'}`);
    }
    for (const who of town.people.all) {
      const purse = await this.purse(who);
      const has = usd(town.usdc.units(who.address, book.world.newest));
      if (purse !== null && purse.free !== has)
        for (const d of book.deals.filter((one) => one.who === who && book.moved(one).length === 0 && one.numbers.length > 0))
          book.say(`${d.name} of ${usd(d.units)}: over ${d.over}, no ${d.no}, until ${d.validBefore}, now ${secondOf(book.world.newest)}`);
      if (purse !== null && Date.parse(purse.asOf ?? '') / 1000 === secondOf(book.world.newest))
        book.must('3 free', purse.free === has, () => `${who.key} has ${has}, nothing is promised any more, and ${purse.free} is free`);
      else book.must('7 settles', purse !== null, () => `${who.key}'s wallet can't be seen in the end`);
    }
  }

  // ------------------------------------------------------------------ what needs several things at one moment

  get scenes(): Readonly<Record<string, () => Promise<void>>> {
    if (this.rooms.length === 0) return {};
    return {
      'its block is replaced, and its number is taken by something else there': () => this.isReplaced(),
      'a node answers out of two blocks at once': () => this.twoBlocks(),
    };
  }
  /** Somebody new with so many dollars pays this, and has a yes to it. */
  private async promised(who: Human, units: bigint): Promise<Order> {
    const { dice, people } = this.town;
    const to = sure(people.all.find((h) => h !== who));
    const one = this.order(dice.one(this.rooms), who, { to, units, dies: this.now + 7_200n });
    this.takes.push([one]);
    const heard = await this.asks([one], undefined, 1);
    this.book.must('7 settles', heard.is === 'yes', () => `${one.deal.name} of ${usd(units)} got no yes: ${JSON.stringify(heard)}`);
    return one;
  }
  private async somebodyNew(name: string, units: bigint): Promise<Human> {
    const who = this.town.people.add(name);
    this.book.gives(who, units);
    await this.town.world.blocks(1);
    return who;
  }
  /** It was said to have arrived, and then its block is replaced by one in which its number goes another way. Whoever looks sees no moment without it. */
  private async isReplaced(): Promise<void> {
    const { dice, world } = this.town;
    const { book } = this;
    const one = await this.promised(await this.somebodyNew('gus', 9_000_000n), 4_000_000n);
    await this.moves(one, { to: one.to.address, units: one.deal.units });
    await world.blocks(1);
    const { number } = world.newest;
    await this.town.still(async () => {
      const said = await this.read(one);
      book.must('7 settles', said?.state === 'arrived', () => `${one.deal.name} is in the newest block, and is ${said?.state}`);
    });
    // Both wait for the block that takes the other's place.
    if (dice.chance(0.5)) await this.cancel(one, SOMEBODY_ELSE);
    else await this.moves(one, { to: one.to.address, units: one.deal.units, by: SOMEBODY_ELSE });
    await world.replace({ blocks: world.newest.number - number + 1, keep: 'none' });
    book.replaced = world.seconds;
    await this.town.still(() => this.read(one));
  }
  /**
   * A practice network that makes a block answers what somebody has by the new one, and everything else by the one before. So a payment has left, and seems
   * to be still to come. Whoever has just enough beside it isn't refused for good by that.
   */
  private async twoBlocks(): Promise<void> {
    const { world } = this.town;
    const who = await this.somebodyNew('hal', 10_000_000n);
    const first = await this.promised(who, 6_000_000n);
    const before = world.newest;
    await this.town.rounds();
    let isOver = false;
    const nodes = this.town.nodesOf('svc-money');
    for (const provider of nodes) {
      const node = sure(provider.nodes.find((n) => n.options.kind === 'fine'));
      const old = numberToHex(before.number);
      let hasAsked = false;
      provider.instead = ({ method, params }) => {
        const [what, at] = params;
        if (isOver || world.newest === before) return undefined;
        if (method === 'eth_getBlockByNumber' && what === 'latest') return node.answer(method, [old, at]);
        if (method === 'eth_blockNumber') {
          // After the balance they look once more whether there is a newer block, and that one comes only now.
          isOver = hasAsked;
          return Promise.resolve(old);
        }
        const data = String(fieldOf(what, 'data')).toLowerCase();
        if (method !== 'eth_call' || !data.startsWith(HAS) || !data.endsWith(who.address.slice(2))) return undefined;
        hasAsked = true;
        return node.answer(method, [what, { blockHash: world.newest.hash, requireCanonical: true }]);
      };
    }
    try {
      await this.moves(first, { to: first.to.address, units: first.deal.units });
      await world.blocks(1);
      await this.promised(who, 4_000_000n);
    } finally {
      for (const provider of nodes) provider.instead = null;
    }
    this.book.must('7 settles', isOver, () => 'nobody was answered out of two blocks');
  }
}
