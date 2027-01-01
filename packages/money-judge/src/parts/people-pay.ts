import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { hexOf, sure } from '@intafaced/feature-kit';
import { until } from '@intafaced/feature-test-kit';
import { MONEY_TAKE } from '@intafaced/money-contract';
import * as call from '@intafaced/personal-pay-contract';
import { claimTypedData } from '@intafaced/personal-pay-vault';
import { lower, secondOf, type Block } from '@intafaced/pretend-chain';
import { numberToHex, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { unitsOf, usd, type Book, type Deal, type Ending, type Press } from '../book.js';
import { Front, type Heard } from '../front.js';
import type { Act, Part, PartKind, Town } from '../part.js';
import { betweenServices, pretendKey, type Human } from '../people.js';
import type { Station } from '../power.js';
import type { ServiceLine } from '../service-line.js';

const PART = 'people-pay';

type Words = call.ToSign;
interface Order {
  readonly id: string;
  readonly who: Human;
  readonly marker: string;
}
/** A payment the payer makes, or one that somebody asks for. */
interface Pay extends Order {
  readonly deal: Deal;
  readonly make: () => Promise<Heard>;
  /** What the payer calls it. An asked one has an id of ours that they read first. */
  payId: string | null;
  /** The service has said that it is made. */
  made: boolean;
  readonly asked: { readonly by: Human } | null;
}
interface Repeat extends Order {
  readonly deals: Map<string, Deal>;
  readonly make: () => Promise<Heard>;
  readonly payees: Human[];
  readonly units: bigint;
  readonly times: number;
}
interface LinkOrder extends Order {
  readonly deal: Deal;
  readonly make: () => Promise<Heard>;
  readonly key: Hex;
  code: string | null;
}

const RUNNING = new Set<call.PaymentState>(['to_sign', 'asked', 'planned', 'sending', 'arrived', 'stopping', 'unclear']);

export const PEOPLE_PAY: PartKind = {
  name: PART,
  service: 'svc-personal-pay',
  asks: ['svc-money'],
  settings: ({ seed, people, usdc, folder, services }, node) => {
    const money = services.get('svc-money');
    const keyFile = join(folder, 'relayer.json');
    writeFileSync(keyFile, JSON.stringify({ relayer: pretendKey(`${seed} relayer`) }), { mode: 0o600 });
    return {
      ...people.door.settings,
      PERSONAL_PAY_RPC_URL: node,
      PERSONAL_PAY_TOKEN: usdc.address,
      PERSONAL_PAY_RELAYER_KEY_FILE: keyFile,
      PERSONAL_PAY_POLL_MS: '20',
      PERSONAL_PAY_RETRY_SECONDS: '1',
      IDENTITY_URL: people.url,
      PROTOCOL_URL: people.url,
      INTERNAL_SERVICE_SECRET: betweenServices(seed),
      INTERNAL_SERVICE_BODY_BIND: 'require',
      ...(money === undefined ? {} : { PERSONAL_PAY_MONEY_URL: money }),
    };
  },
  open: (town, stations) => new PeoplePay(town, stations),
};

const UNSURE = ['personal_pay.network_unseen', 'personal_pay.freeze_unknown'];

/** How people use paying each other: `services/svc-personal-pay`, by its written calls and as the app signs. */
export class PeoplePay implements Part {
  readonly front: Front<Human>;
  readonly acts: readonly Act[];
  readonly pays: Pay[] = [];
  readonly repeats: Repeat[] = [];
  readonly links: LinkOrder[] = [];
  private count = 0;

  constructor(
    private readonly parts: Town,
    stations: readonly Station[],
  ) {
    const { book, people, services } = parts;
    if (services.has('svc-money')) book.asksFirst.add(PART);
    else book.soon = -1n;
    this.front = new Front(parts, {
      prefix: 'personal_pay',
      stations,
      proof: (who) => people.door.says(who.key),
      nameOf: (who) => who.key,
      // Another try of the same payment can be on its way through the service, so these promise nothing.
      unsure: UNSURE,
      reads: (who, about, said) => {
        book.reads(who, about, said);
        const [isUnsure, isDenied] = [
          UNSURE.some((code) => said.answer.includes(code)),
          /nothing (was|has been) (sent|taken)/i.test(said.answer),
        ];
        book.must(
          '4 receipts',
          !isUnsure || !isDenied,
          () => `${who.key} hears in ${about} that nothing was sent, and nobody can know: ${said.answer}`,
        );
      },
    });
    this.acts = this.does();
    people.onFreeze.push((who, is) => this.freezes(who, is));
  }
  /**
   * What is due while they have frozen everything never goes by itself any more, only with a new yes: whoever got in may have signed it. What had been
   * handed to the network before can't be called back.
   */
  private freezes(who: Human, is: boolean): void {
    const { book } = this;
    const now = BigInt(book.world.seconds);
    for (const d of book.deals) {
      if (d.part !== PART || d.who !== who) continue;
      const isDue = d.validAfter + 60n < now;
      // It writes down that it hands one in before it does. If it loses its power right then, nobody can know any more whether it did.
      const mayBeOut = this.handed.has(d) || (d.signed && d.validAfter <= now + 60n);
      if (mayBeOut) this.wentBefore.add(d);
      // It had arrived. Only when its block is replaced is it out again, and then it had left before.
      if (book.everUsed(d)) continue;
      if (!is && mayBeOut && this.handed.has(d) && d.kind !== 'link' && !d.stopping) this.leftAlone.add(d);
      if (!d.yes) continue;
      if (!is && isDue && d.handing === 0 && !this.handed.has(d) && !d.stopping) this.mustWait.add(d);
      // One whose time comes only after the freeze goes as it was to.
      if (d.held !== 'surely') d.held = is || d.validAfter <= now + 60n ? 'maybe' : null;
    }
  }
  private readonly handed = new Set<Deal>();
  private readonly mustWait = new Set<Deal>();
  /** Of these the page itself said that they had left before the freeze. */
  private readonly saidLeft = new Set<Deal>();
  /** Handed in before a freeze or while one began, as far as anybody can know. It can still arrive until its time is over, and nobody has to hand it in again. */
  private readonly wentBefore = new Set<Deal>();
  /** Those of them that we don't send again by ourselves, once they are back. */
  private readonly leftAlone = new Set<Deal>();
  handsIn(deal: Deal): void {
    if (deal.part !== PART) return;
    this.book.must(
      '5 off',
      !this.mustWait.has(deal) || deal.stopping,
      () => `${deal.name} was due while everything of ${deal.who.key} was frozen, and went without a new yes`,
    );
    this.book.must(
      '5 off',
      !this.leftAlone.has(deal) || deal.stopping,
      () => `${deal.name} had left before ${deal.who.key} froze everything, and was sent once more after it`,
    );
    this.handed.add(deal);
    if (deal.who.frozen.now) this.wentBefore.add(deal);
    this.book.asked(deal);
  }
  /** When the last answer to a signature for it came. What was asked before that can say how it was before. */
  private readonly answered = new Map<Deal, number>();
  private heldBack(deal: Deal, { name, began }: { name: string; began: number }): void {
    const { book } = this;
    if (deal.handing > 0 || (this.answered.get(deal) ?? 0) >= began || deal.held === 'surely') return;
    book.must(
      '4 receipts',
      deal.who.frozen.between(deal.pressed?.from ?? began, Date.now()).includes(true),
      () => `${name}: held back, and nothing was frozen`,
    );
    [deal.held, deal.yes, deal.no] = ['surely', false, 'held back'];
    this.mustWait.delete(deal);
    book.say(`${deal.name} is held back`);
  }
  private does(): Act[] {
    const { dice, people } = this.parts;
    const who = (): Human => dice.one(people.all);
    /** Mostly what is new: an old one has had its turns. */
    const some =
      <T>(list: () => readonly T[], work: (one: T) => Promise<unknown>) =>
      async (): Promise<unknown> => {
        const from = dice.chance(0.8) ? list().slice(-4) : list();
        return from.length === 0 ? undefined : work(dice.one(from));
      };
    const [pays, repeats, links] = [() => this.pays, () => this.repeats, () => this.links];
    return [
      { weight: 20, does: () => this.send(who()) },
      { weight: 4, does: () => this.atOnce(who()) },
      { weight: 6, does: () => this.ask(who()) },
      { weight: 3, does: () => this.bill(who()) },
      { weight: 4, does: () => this.repeat(who()) },
      { weight: 6, does: () => this.makeLink(who()) },
      { weight: 8, does: some(pays, (p) => this.goesOn(p)) },
      {
        weight: 12,
        does: some(
          () => this.pays.filter((p) => p.asked !== null),
          (p) => this.goesOn(p),
        ),
      },
      {
        weight: 6,
        does: some(
          () => this.pays.filter((p) => p.deal.held === 'surely'),
          (p) => this.goesOn(p),
        ),
      },
      { weight: 4, does: some(repeats, (r) => this.repeatGoesOn(r)) },
      { weight: 3, does: some(links, (l) => this.linkGoesOn(l)) },
      { weight: 9, does: some(links, (l) => this.collect(who(), l)) },
      { weight: 4, does: some(links, (l) => this.takeBack(l)) },
      { weight: 7, does: some(pays, (p) => this.stop(p)) },
      { weight: 3, does: some(repeats, (r) => this.stopRepeat(r)) },
      { weight: 4, does: some(pays, (p) => this.ends(p)) },
      { weight: 3, does: some(pays, (p) => this.otherTerms(p)) },
      { weight: 4, does: () => this.snoop() },
      { weight: 5, does: () => this.outcomes(3) },
    ];
  }
  private reading = (all: readonly Human[]) => Promise.all(all.map((h) => this.overview(h))).then(() => undefined);
  begins = (): Promise<void> => this.reading(this.parts.people.all);
  looks = (): Promise<void> => this.reading(this.parts.people.all.filter(() => this.parts.dice.chance(0.5)));
  private get book(): Book {
    return this.parts.book;
  }

  // ------------------------------------------------------------------ what people do

  private amount(who: Human): bigint {
    const { dice, book } = this.parts;
    const has = book.usdc.units(who.address);
    // Often more than half of what is there, so that two of them can't both be paid.
    return dice.chance(0.4) && has > 10n ? (has * BigInt(dice.whole(35, 100))) / 100n : BigInt(dice.whole(1, 30_000_000));
  }
  /** Who asks people again looks first whether the names are still theirs. */
  private again(whom: readonly Human[], names: readonly string[], make: () => Promise<Heard>): Promise<Heard> {
    return whom.every((h, i) => this.parts.people.named(names[i] ?? '') === h) ? make() : Promise.resolve({ is: 'nothing' });
  }
  private marker = (): string => `mark-${++this.count}-${randomUUID().slice(0, 8)}`;
  private others = (who: Human): Human[] => this.parts.people.all.filter((h) => h !== who);

  /** Two devices at the same moment, and there is enough for one of them only. */
  private async atOnce(who: Human): Promise<void> {
    const most = (this.book.usdc.units(who.address) * BigInt(this.parts.dice.whole(51, 95))) / 100n;
    if (most > 0n) await Promise.all([this.send(who, most), this.send(who, most)]);
  }
  send(who: Human, units = this.amount(who)): Promise<void> {
    const { dice, people } = this.parts;
    const [to, id, marker] = [dice.one(this.others(who)).handle, randomUUID(), this.marker()];
    const deal = this.book.add({ name: `send ${marker}`, kind: 'pay', who, payees: [], units, note: marker, part: PART });
    this.book.secret(marker, `the note of ${who.key}'s payment`, (h) => h === who || (deal.payees.includes(h) && this.book.everPaid(deal)));
    this.book.secret(id, `the id of ${who.key}'s payment`, (h) => h === who);
    let saw: string | undefined;
    const make = async (): Promise<Heard> => {
      const now = people.named(to);
      if (now !== undefined && !deal.payees.includes(now)) deal.payees.push(now);
      const body = () => ({ id, to, amount: usd(units), note: marker, ...(saw === undefined ? {} : { sawChange: saw }) });
      const heard = await this.front.ask(who, call.SENDS_CREATE, { body: body() });
      if (heard.is !== 'no' || heard.code !== 'personal_pay.name_changed' || dice.chance(0.3)) return heard;
      saw = await this.sees(who, to, deal.payees);
      return this.front.ask(who, call.SENDS_CREATE, { body: body() });
    };
    const pay: Pay = { id, who, marker, deal, make, payId: id, made: false, asked: null };
    this.pays.push(pay);
    this.book.say(`${who.key} sends ${usd(units)} to ${to}, ${marker}`);
    return this.goesOn(pay);
  }
  /** They look at a name that means somebody else now, and go on with it. So whoever had that name and is shown under another one is meant too. */
  private async sees(who: Human, typed: string, payees: Human[]): Promise<string | undefined> {
    const heard = await this.front.ask(who, call.PEOPLE_LOOKUP, { at: { handle: typed } });
    const found = heard.is === 'yes' ? call.PEOPLE_LOOKUP.output.parse(heard.json) : null;
    if (found?.found !== true || found.changed === null) return undefined;
    const now = this.parts.people.named(found.person.handle ?? '');
    if (found.changed.what === 'renamed' && now?.names.has(typed) === true && !payees.includes(now)) payees.push(now);
    return found.changed.sawChange;
  }
  /** The person goes on with it, from wherever it is: they get its words, look at them and sign. */
  async goesOn(pay: Pay): Promise<void> {
    const { dice, people } = this.parts;
    let words: Heard;
    const began = Date.now();
    if (pay.asked === null) words = await pay.make();
    else {
      if (pay.payId === null) await this.overview(pay.who);
      if (pay.payId === null) return;
      words = await this.front.ask(pay.who, call.PAYMENT_WORDS, { at: { id: pay.payId }, body: {} });
      if (words.is === 'no' && words.code === 'personal_pay.name_changed' && dice.chance(0.7)) {
        const read = await this.front.ask(pay.who, call.PAYMENT_READ, { at: { id: pay.payId } });
        const sawChange = read.is === 'yes' ? call.PAYMENT_READ.output.parse(read.json).changed?.sawChange : undefined;
        words = await this.front.ask(pay.who, call.PAYMENT_WORDS, { at: { id: pay.payId }, body: { sawChange } });
      }
    }
    if (words.is !== 'yes') return;
    pay.made = true;
    const { payment, paidTo, toSign } = call.SENDS_CREATE.output.parse(words.json);
    this.heard(pay.who, payment, { deal: pay.deal, began });
    const to = people.withWallet(paidTo);
    const name = `${pay.who.key}'s ${pay.deal.name}`;
    this.book.must(
      '2 as signed',
      to !== undefined && pay.deal.payees.includes(to),
      () => `${name} was to go to ${to?.key ?? paidTo}, whom nobody meant`,
    );
    this.book.must(
      '2 as signed',
      // A name that somebody else has by now is shown to nobody.
      to === undefined || (payment.to.handle === null ? to.names.size > 1 : to.names.has(payment.to.handle)),
      () => `${name} shows ${payment.to.handle}, and pays ${to?.handle}`,
    );
    // Between two presses a person can also think it over.
    if (toSign.length === 0 || dice.chance(0.08)) return;
    const signed = await this.signsPayments(pay.who, toSign, () => ({ deal: pay.deal, to: paidTo }));
    // The same signature fits still. That they want it now has to be said beside it.
    const payNow = payment.heldBack === true && dice.chance(0.6);
    const body = { signatures: signed, ...(payNow ? { payNow } : {}) };
    await this.hands(pay.who, [pay.deal], { record: call.PAYMENT_SIGN, at: { id: payment.id }, body });
  }

  /** Signs what it is given as the app does, after it has looked at every field of it. */
  private async signsPayments(
    who: Human,
    words: readonly Words[],
    dealOf: (one: Words, at: number) => { deal: Deal; to: string },
  ): Promise<call.Signed[]> {
    return Promise.all(
      words.map(async (one, i) => {
        const { deal, to } = dealOf(one, i);
        const { message: m, primaryType, domain } = one.typedData;
        const { token, book } = { token: this.parts.usdc.address, book: this.book };
        const fits =
          primaryType === (deal.kind === 'link' ? 'ReceiveWithAuthorization' : 'TransferWithAuthorization') &&
          domain.chainId === book.world.chainId &&
          lower(hexOf(domain.verifyingContract)) === lower(token) &&
          lower(hexOf(m.from ?? '0x')) === who.address &&
          lower(hexOf(m.to ?? '0x')) === lower(hexOf(to)) &&
          m.value === deal.units.toString();
        book.must(
          '2 as signed',
          fits,
          () => `${deal.name} is ${usd(deal.units)} to ${to}, and its words say ${primaryType} ${JSON.stringify(m)}`,
        );
        book.number(deal, {
          nonce: hexOf(m.nonce ?? '0x'),
          validAfter: BigInt(m.validAfter ?? 0),
          validBefore: BigInt(m.validBefore ?? 0),
        });
        return { id: one.id, signature: await this.sign(who, one) };
      }),
    );
  }
  private sign(who: Human, { typedData: d }: Pick<Words, 'typedData'>): Promise<Hex> {
    const { EIP712Domain: _, ...types } = d.types;
    const domain = { ...d.domain, verifyingContract: hexOf(d.domain.verifyingContract) };
    return who.wallet.signTypedData({ domain, types, primaryType: d.primaryType, message: d.message });
  }
  /** The signatures go to the service, sometimes twice at once. What it says to that is held against what then happens. */
  private async hands(
    who: Human,
    deals: readonly Deal[],
    {
      record,
      isSure = false,
      ...what
    }: {
      record: typeof call.PAYMENT_SIGN | typeof call.REPEAT_SIGN | typeof call.LINK_SIGN;
      at: Record<string, string>;
      body: object;
      isSure?: boolean;
    },
  ) {
    const { dice } = this.parts;
    const once = () => {
      const asked = this.book.world.newest;
      const fresh = this.book.presses(deals);
      const isNew = 'payNow' in what.body;
      if (isNew)
        for (const d of deals) {
          // What a freeze kept back was agreed to before, and its money stays kept for it. So it is no new promise that a lower limit since then could stop,
          // unless they turned everything off in between: that ends what was kept.
          const isKept = d.agreed !== null && !this.book.wardOf(who).off.between(d.agreed.from, Date.now()).includes(true);
          [d.held, d.agreed] = [null, isKept ? d.agreed : null];
        }
      let press: Press | undefined;
      const done = (heard: Heard) => {
        // It is written down, and whoever keeps the promises hasn't said yes yet: that can still become a no.
        const text = heard.is === 'yes' ? JSON.stringify(heard.json) : '';
        // Or it has become one since: then it stands there to be signed again, and nothing was agreed to.
        const isUnsigned = text.includes('"state":"to_sign"');
        const waits = isUnsigned || text.includes('"waitsFor":"service"') || text.includes('"state":"unclear"');
        for (const d of deals) {
          d.handing--;
          this.answered.set(d, Date.now());
          this.book.must(
            '5 off',
            heard.is !== 'yes' || waits || isNew || d.held !== 'surely',
            () => `${d.name} was held back in a freeze, and got a yes from somebody who hadn't said that they want it now`,
          );
          if (heard.is === 'yes' && !waits) d.yes = true;
          // It was true when it was said, unless something else for it was on its way at that moment.
          if (heard.is === 'no' && !d.yes && d.handing === 0) d.no = heard.code;
        }
        if (heard.is === 'yes' && !waits) {
          this.book.taken(who, asked, { what: deals[0]?.name ?? 'nothing', deals });
          this.book.agrees(fresh, press);
        }
        // What became of each, as the answer says it.
        const states = heard.is === 'yes' ? [...JSON.stringify(heard.json).matchAll(/"state":"(\w+)"/g)].map(([, state]) => state) : [];
        this.book.say(
          `${who.key} signed ${deals[0]?.name}: ${heard.is === 'no' ? heard.code : isUnsigned ? 'to sign again' : waits ? 'written down' : heard.is} ${states.join(' ')}`.trimEnd(),
        );
      };
      return this.front.ask(who, record, { ...what, goes: () => void (press = this.book.goes(deals)), done });
    };
    const answers = await Promise.all(!isSure && dice.chance(0.12) ? [once(), once()] : [once()]);
    // Nobody answered: now and then they press again at once.
    if (answers.every((a) => a.is === 'nothing') && dice.chance(0.5)) await once();
  }

  ask(who: Human): Promise<unknown> {
    const { dice } = this.parts;
    const from = dice.one(this.others(who));
    const [units, id, marker] = [dice.chance(0.5) ? this.amount(from) : BigInt(dice.whole(1, 40_000_000)), randomUUID(), this.marker()];
    const deal = this.book.add({ name: `ask ${marker}`, kind: 'pay', who: from, payees: [who], units, note: marker, part: PART });
    this.book.secret(marker, `the note of ${who.key}'s request`, (h) => h === who || h === from);
    this.book.secret(id, `the id of ${who.key}'s request`, (h) => h === who);
    const body = { id, of: from.handle, amount: usd(units), note: marker, payWithinDays: dice.whole(1, 3) };
    const make = () => this.again([from], [body.of], () => this.front.ask(who, call.ASKS_CREATE, { body }));
    this.pays.push({ id, who: from, marker, deal, make, payId: null, made: false, asked: { by: who } });
    this.book.say(`${who.key} asks ${from.key} for ${usd(units)}, ${marker}`);
    return make();
  }
  bill(who: Human): Promise<unknown> {
    const { dice } = this.parts;
    const [id, marker] = [randomUUID(), this.marker()];
    const shares = this.others(who).filter(() => dice.chance(0.7));
    const units = shares.map(() => BigInt(dice.whole(1, 20_000_000)));
    const own = BigInt(dice.whole(0, 5_000_000));
    const total = units.reduce((a, b) => a + b, own);
    if (shares.length === 0) return Promise.resolve();
    this.book.secret(marker, `the title of ${who.key}'s bill`, (h) => h === who || shares.includes(h));
    const of = shares.map((h) => h.handle);
    const parts = of.map((name, i) => ({ of: name, amount: usd(units[i] ?? 0n) }));
    const body = { id, title: marker, total: usd(total), includeMe: true, shares: parts, payWithinDays: 2 };
    const make = () => this.again(shares, of, () => this.front.ask(who, call.BILLS_CREATE, { body }));
    shares.forEach((from, i) => {
      const deal = this.book.add({
        name: `share ${marker} of ${from.key}`,
        kind: 'pay',
        who: from,
        payees: [who],
        units: units[i] ?? 0n,
        note: marker,
        part: PART,
      });
      this.pays.push({ id, who: from, marker, deal, make, payId: null, made: false, asked: { by: who } });
    });
    this.book.say(`${who.key} splits ${usd(total)}, ${marker}`);
    return make();
  }

  repeat(who: Human): Promise<void> {
    const { dice } = this.parts;
    const [to, times] = [dice.one(this.others(who)).handle, dice.whole(2, 4)];
    const units = this.amount(who) / 2n + 1n;
    return this.repeatGoesOn(this.plansRepeat(who, { to, units, times, every: dice.one(['day', 'day', 'week', 'month'] as const) }));
  }
  private plansRepeat(
    who: Human,
    { to, units, times, every }: { to: string; units: bigint; times: number; every: 'day' | 'week' | 'month' },
  ): Repeat {
    const { people } = this.parts;
    const [id, marker] = [randomUUID(), this.marker()];
    const payees: Human[] = [];
    const deals = new Map<string, Deal>();
    this.book.secret(
      marker,
      `the note of ${who.key}'s repeat`,
      (h) => h === who || (payees.includes(h) && [...deals.values()].some((d) => this.book.everPaid(d))),
    );
    this.book.secret(id, `the id of ${who.key}'s repeat`, (h) => h === who);
    const body = { id, to, amount: usd(units), note: marker, every, times };
    const make = () => {
      const now = people.named(to);
      if (now !== undefined && !payees.includes(now)) payees.push(now);
      return this.front.ask(who, call.REPEATS_CREATE, { body });
    };
    const repeat: Repeat = { id, who, marker, deals, make, payees, units, times };
    this.repeats.push(repeat);
    this.book.say(`${who.key} pays ${usd(units)} to ${to} ${times} times, every ${body.every}, ${marker}`);
    return repeat;
  }
  /** `isSure`: they sign it now, and press once. */
  async repeatGoesOn(r: Repeat, isSure = false): Promise<void> {
    const words = await r.make();
    if (words.is !== 'yes') return;
    const { paidTo, toSign, repeat } = call.REPEATS_CREATE.output.parse(words.json);
    const to = this.parts.people.withWallet(paidTo);
    this.book.must(
      '2 as signed',
      to !== undefined && r.payees.includes(to),
      () => `the repeat ${r.marker} was to go to ${paidTo}, whom nobody meant`,
    );
    this.book.must(
      '2 as signed',
      repeat.payments.length === r.times,
      () => `the repeat ${r.marker} has ${repeat.payments.length} payments, not ${r.times}`,
    );
    for (const { time, payment } of repeat.payments)
      if (!r.deals.has(payment.id))
        r.deals.set(
          payment.id,
          this.book.add({
            name: `repeat ${r.marker} no. ${time}`,
            kind: 'pay',
            who: r.who,
            payees: r.payees,
            units: r.units,
            note: r.marker,
            part: PART,
          }),
        );
    this.book.must('1 once', r.deals.size === r.times, () => `the repeat ${r.marker} has become ${r.deals.size} payments`);
    if (toSign.length === 0 || (!isSure && this.parts.dice.chance(0.08))) return;
    const of = (one: Words): Deal => {
      const deal = r.deals.get(one.id);
      if (deal === undefined) throw new Error(`words for a payment that isn't in the repeat: ${one.id}`);
      return deal;
    };
    const signatures = await this.signsPayments(r.who, toSign, (one) => ({ deal: of(one), to: paidTo }));
    await this.hands(r.who, toSign.map(of), { record: call.REPEAT_SIGN, at: { id: r.id }, body: { signatures }, isSure });
  }

  makeLink(who: Human): Promise<void> {
    const { dice } = this.parts;
    const [id, marker, units] = [randomUUID(), this.marker(), this.amount(who)];
    const key = pretendKey(`link ${marker}`);
    const deal = this.book.add({ name: `link ${marker}`, kind: 'link', who, payees: [], units, note: marker, part: PART });
    this.book.secret(id, `the id of ${who.key}'s link`, (h) => h === who);
    const body = { id, claimKey: privateKeyToAccount(key).address, amount: usd(units), note: marker, openForDays: dice.whole(1, 3) };
    const link: LinkOrder = { id, who, marker, deal, make: () => this.front.ask(who, call.LINKS_CREATE, { body }), key, code: null };
    this.links.push(link);
    this.book.say(`${who.key} puts ${usd(units)} into a link, ${marker}`);
    return this.linkGoesOn(link);
  }
  async linkGoesOn(l: LinkOrder): Promise<void> {
    const words = await l.make();
    if (words.is !== 'yes') return;
    const { link, toSign } = call.LINKS_CREATE.output.parse(words.json);
    l.code = link.code;
    if (toSign.length === 0 || this.parts.dice.chance(0.08)) return;
    const signatures = await this.signsPayments(l.who, toSign, () => ({ deal: l.deal, to: this.book.vault.address }));
    await this.hands(l.who, [l.deal], { record: call.LINK_SIGN, at: { code: link.code }, body: { signatures } });
  }
  async collect(who: Human, l: LinkOrder): Promise<void> {
    if (l.code === null) return;
    const read = await this.front.ask(who, call.LINK_READ, { at: { code: l.code } });
    if (read.is !== 'yes') return;
    const { claim } = call.LINK_READ.output.parse(read.json);
    if (claim === null) return;
    const number = l.deal.numbers[0];
    const own =
      number === undefined
        ? null
        : claimTypedData({ chainId: this.book.world.chainId, vault: this.book.vault.address }, number, who.address);
    this.book.must(
      '2 as signed',
      own !== null && JSON.stringify(own.message) === JSON.stringify(claim.message),
      () => `${who.key} was to collect ${l.marker} with ${JSON.stringify(claim.message)}`,
    );
    if (own === null || number === undefined) return;
    const { EIP712Domain: _, ...types } = own.types;
    const signature = await privateKeyToAccount(l.key).signTypedData({
      domain: own.domain,
      types,
      primaryType: own.primaryType,
      message: own.message,
    });
    this.book.collectors.set(number, (this.book.collectors.get(number) ?? new Set()).add(who.address));
    const heard = await this.front.ask(who, call.LINK_COLLECT, { at: { code: l.code }, body: { signature } });
    this.book.say(`${who.key} collects ${l.marker}: ${heard.is === 'no' ? heard.code : heard.is}`);
  }
  async takeBack(l: LinkOrder): Promise<void> {
    if (l.code === null) return;
    const words = await this.front.ask(l.who, call.LINK_BACK_WORDS, { at: { code: l.code } });
    if (words.is !== 'yes') return;
    const { toSign } = call.LINK_BACK_WORDS.output.parse(words.json);
    const signatures = await Promise.all(toSign.map(async (one) => ({ id: one.id, signature: await this.sign(l.who, one) })));
    l.deal.stopping = true;
    const heard = await this.front.ask(l.who, call.LINK_TAKE_BACK, { at: { code: l.code }, body: { signatures } });
    this.book.say(`${l.who.key} takes ${l.marker} back: ${heard.is === 'no' ? heard.code : heard.is}`);
  }

  private stopWords(deals: readonly Deal[], toSign: readonly Words[]): void {
    for (const { typedData: d } of toSign) {
      const known = deals.some((x) => x.numbers.includes(lower(hexOf(d.message.nonce ?? '0x'))));
      this.book.must(
        '2 as signed',
        known && d.primaryType === 'CancelAuthorization',
        () => `to stop ${deals[0]?.name} they were to sign ${d.primaryType} ${JSON.stringify(d.message)}`,
      );
    }
  }
  async stop(pay: Pay): Promise<void> {
    if (pay.payId === null) return;
    const words = await this.front.ask(pay.who, call.PAYMENT_STOP_WORDS, { at: { id: pay.payId } });
    if (words.is !== 'yes') return;
    const { toSign } = call.PAYMENT_STOP_WORDS.output.parse(words.json);
    this.stopWords([pay.deal], toSign);
    pay.deal.stopping = true;
    const signatures = await Promise.all(toSign.map(async (one) => ({ id: one.id, signature: await this.sign(pay.who, one) })));
    const heard = await this.front.ask(pay.who, call.PAYMENT_STOP, { at: { id: pay.payId }, body: { signatures } });
    this.book.say(`${pay.who.key} stops ${pay.deal.name}: ${heard.is === 'no' ? heard.code : heard.is}`);
  }
  async stopRepeat(r: Repeat): Promise<void> {
    const words = await this.front.ask(r.who, call.REPEAT_STOP_WORDS, { at: { id: r.id } });
    if (words.is !== 'yes') return;
    const { toSign } = call.REPEAT_STOP_WORDS.output.parse(words.json);
    this.stopWords([...r.deals.values()], toSign);
    for (const { id } of toSign) {
      const deal = r.deals.get(id);
      if (deal !== undefined) deal.stopping = true;
    }
    const signatures = await Promise.all(toSign.map(async (one) => ({ id: one.id, signature: await this.sign(r.who, one) })));
    const heard = await this.front.ask(r.who, call.REPEAT_STOP, { at: { id: r.id }, body: { signatures } });
    this.book.say(`${r.who.key} stops the repeat ${r.marker}: ${heard.is === 'no' ? heard.code : heard.is}`);
  }
  /** Whoever was asked says no, or whoever asked takes it back. */
  async ends(pay: Pay): Promise<void> {
    const by = this.parts.dice.chance(0.5) ? pay.who : pay.asked?.by;
    if (by === undefined || pay.payId === null || pay.asked === null) return;
    const heard =
      by === pay.who
        ? await this.front.ask(by, call.PAYMENT_DECLINE, { at: { id: pay.payId }, body: { forGood: false } })
        : await this.front.ask(by, call.PAYMENT_WITHDRAW, { at: { id: pay.payId } });
    this.book.say(`${by.key} ends ${pay.deal.name}: ${heard.is === 'no' ? heard.code : heard.is}`);
    if (heard.is === 'yes') this.heard(by, call.PAYMENT_READ.output.parse(heard.json), { deal: pay.deal, began: Date.now() });
  }
  /** Somebody who has nothing to do with it tries its id everywhere, with a signature of their own. */
  async snoop(): Promise<void> {
    const { dice } = this.parts;
    if (this.pays.length === 0) return;
    const pay = dice.one(this.pays);
    const strangers = this.parts.people.all.filter((h) => h !== pay.who && h !== pay.asked?.by && !pay.deal.payees.includes(h));
    if (strangers.length === 0) return;
    const who = dice.one(strangers);
    const id = pay.payId ?? pay.id;
    const signature = `0x${'11'.repeat(65)}`;
    const record = dice.one([
      call.PAYMENT_READ,
      call.PAYMENT_WORDS,
      call.PAYMENT_SIGN,
      call.PAYMENT_STOP_WORDS,
      call.PAYMENT_DECLINE,
      call.PAYMENT_WITHDRAW,
      call.BILL_READ,
      call.REPEAT_READ,
      call.OUTCOME_READ,
    ]);
    const body =
      record === call.PAYMENT_SIGN ? { signatures: [{ id, signature }] } : record === call.PAYMENT_DECLINE ? { forGood: true } : {};
    const heard = await this.front.ask(who, record, { at: { id }, body });
    if (record === call.OUTCOME_READ) {
      const what = heard.is === 'yes' ? call.OUTCOME_READ.output.parse(heard.json).what : null;
      this.book.must('6 private', what === null, () => `${who.key} learned that ${pay.deal.name} is a ${what}`);
    } else this.book.must('6 private', heard.is !== 'yes', () => `${who.key} could ${record.name} ${pay.deal.name}, which isn't theirs`);
  }
  /** The very same id with other terms has to be refused, and must never pay. */
  async otherTerms(pay: Pay): Promise<void> {
    if (pay.asked !== null || !pay.made) return;
    const body = { id: pay.id, to: this.parts.dice.one(this.others(pay.who)).handle, amount: usd(pay.deal.units + 1n), note: pay.marker };
    const heard = await this.front.ask(pay.who, call.SENDS_CREATE, { body });
    this.book.must('1 once', heard.is !== 'yes', () => `${pay.deal.name} stands for two payments`);
  }

  // ------------------------------------------------------------------ what they are told

  /** Everything one person sees, held against what is true. */
  async overview(who: Human, times = 1): Promise<void> {
    const { book } = this;
    // Only what was promised before they asked has to be in it, and what came meanwhile may be.
    const before = [...book.deals].filter((d) => d.yes);
    const began = Date.now();
    const heard = await this.front.ask(who, call.OVERVIEW_READ);
    if (heard.is !== 'yes') return;
    const seen = call.OVERVIEW_READ.output.parse(heard.json);
    for (const p of [...seen.toAnswer, ...seen.sent, ...seen.received, ...seen.asked]) this.heard(who, p, { began });
    for (const b of seen.bills) {
      for (const p of b.shares) this.heard(who, p, { began });
      const got = (states: readonly string[]) =>
        usd(b.shares.filter((p) => states.includes(p.state)).reduce((sum, p) => sum + unitsOf(p.amount), 0n));
      book.must(
        '4 receipts',
        b.collectedFinal === got(['paid']),
        () => `the bill ${b.title} says ${b.collectedFinal} is there for good, and its shares ${got(['paid'])}`,
      );
    }
    for (const r of seen.repeats) for (const { payment } of r.payments) this.heard(who, payment, { began });
    for (const l of seen.links) this.linkHeard(who, l, began);
    if (seen.free === null || seen.free === undefined || seen.standing.asOf === null) return;
    const [second, free] = [Date.parse(seen.standing.asOf) / 1000, unitsOf(seen.free)];
    if (second <= book.replaced) return;
    const [first] = book.blocksAt(second);
    if (first === undefined) return;
    // Whoever keeps the promises has looked for itself, at another node, which can be some blocks behind or ahead.
    const blocks = book.asksFirst.has(PART) ? book.since(first) : book.blocksAt(second);
    const left = (owes: (block: Block) => bigint) =>
      blocks.map((block) => book.usdc.units(who.address, block) - owes(block)).map((n) => (n < 0n ? 0n : n));
    const high = left((block) => book.owes(who, block, before)).reduce((a, b) => (a > b ? a : b));
    const low = left((block) => book.mayOwe(who, block)).reduce((a, b) => (a < b ? a : b));
    book.must('3 free', free <= high, () => `${who.key} reads ${usd(free)} free, and has ${usd(high)} that isn't promised`);
    // What has just left can count twice until the service has looked once more. That is too careful for a moment, and wrong if it stays.
    if (free < low && times < 4 && (await this.parts.rounds())) return this.overview(who, times + 1);
    book.must(
      '3 free',
      free >= low || times < 4,
      () => `${who.key} reads ${usd(free)} free, and has at least ${usd(low)} that nobody was promised`,
    );
  }

  /** One payment as this person reads it. */
  heard(who: Human, p: call.Payment, { deal: known, began }: { deal?: Deal; began: number }): void {
    const { book } = this;
    const pay = this.pays.find(
      (x) => (x.who === who || x.asked?.by === who) && (x.payId === p.id || (x.asked?.by === who && x.id === p.id && p.kind === 'ask')),
    );
    const asked = this.pays.find(
      (x) => x.asked !== null && x.payId === null && x.who === who && p.from.me && (p.note === x.marker || p.bill?.title === x.marker),
    );
    if (asked !== undefined && (p.kind === 'ask' || p.kind === 'share')) asked.payId = p.id;
    const repeat = this.repeats.find((r) => r.who === who && r.deals.has(p.id));
    const deal = known ?? pay?.deal ?? asked?.deal ?? repeat?.deals.get(p.id);
    const name = `${p.kind} ${p.note || p.bill?.title} as ${who.key} reads it`;
    if (deal !== undefined)
      book.must('4 receipts', unitsOf(p.amount) === deal.units, () => `${name}: ${p.amount}, and it is ${usd(deal.units)}`);
    if (p.heldBack === true && deal?.who === who) {
      this.heldBack(deal, { name, began });
      // One time of a repeat that was held back is paid by itself.
      if (repeat !== undefined && !this.pays.some((x) => x.deal === deal)) {
        const make = () => this.front.ask(who, call.PAYMENT_WORDS, { at: { id: p.id }, body: {} });
        this.pays.push({ id: p.id, who, marker: repeat.marker, deal, make, payId: p.id, made: false, asked: null });
      }
    }
    if (p.waitsFor === 'left_before_freeze' && deal !== undefined)
      book.must(
        '4 receipts',
        deal.who.frozen.between(deal.pressed?.from ?? 0, Date.now()).includes(true),
        () => `${name}: said to have left before a freeze, and nothing was frozen`,
      );
    if (p.state === 'arrived' || p.state === 'paid') this.arrived(p, { name, deal });
    const never = p.state === 'missed' || p.state === 'stopped' || p.state === 'declined' || p.state === 'withdrawn';
    if (never && p.final && deal !== undefined) deal.over ??= p.state;
    book.must('4 receipts', p.final === !RUNNING.has(p.state), () => `${name}: ${p.state}, and final is ${p.final}`);
  }
  private arrived(p: call.Payment, { name, deal }: { name: string; deal: Deal | undefined }): void {
    const { book } = this;
    const hash = p.transaction === null ? null : hexOf(p.transaction.hash);
    const moves = hash === null ? [] : book.everMoved(hash);
    const good = moves.find(
      (m) => m.units === unitsOf(p.amount) && (deal === undefined || (m.nonce !== null && deal.numbers.includes(lower(m.nonce)))),
    );
    book.must('4 receipts', good !== undefined, () => `${name}: ${p.state} with ${hash}, and no block ever held that`);
    if (p.state !== 'paid' || hash === null) return;
    const where = book.world.where(hash);
    book.must(
      '4 receipts',
      where?.final === true,
      () => `${name}: paid for good, and the network ${where === null ? 'has no such payment' : 'can still take it back'}`,
    );
  }
  private linkHeard(who: Human, l: call.Link, began: number): void {
    const { book } = this;
    const mine = this.links.find((x) => x.code === l.code);
    if (mine === undefined) return;
    const real = book.link(mine.deal.numbers[0], book.world.final);
    const name = `the link ${mine.marker} as ${who.key} reads it`;
    if (l.heldBack === true && mine.who === who) this.heldBack(mine.deal, { name, began });
    book.must('4 receipts', unitsOf(l.amount) === mine.deal.units, () => `${name}: ${l.amount}, and it is ${usd(mine.deal.units)}`);
    if (l.state === 'collected') book.must('4 receipts', real?.state === 2, () => `${name}: collected for good, and it isn't`);
    // Never in, or out again: either way nobody can collect it.
    if (l.state === 'returned')
      book.must('4 receipts', real === undefined || real.state === 3, () => `${name}: returned for good, and it isn't`);
    if (l.state === 'returned' && real === undefined) mine.deal.over ??= 'returned';
    if (l.state === 'missed') mine.deal.over ??= 'missed';
  }

  /** What became of the call with this id, for whoever never heard. */
  async outcomes(some: number): Promise<void> {
    const { dice, book } = this.parts;
    for (let i = 0; i < some && this.pays.length > 0; i++) {
      const pay = dice.one(this.pays);
      if (pay.payId === null) continue;
      const taken = pay.deal.yes;
      const heard = await this.front.ask(pay.who, call.OUTCOME_READ, { at: { id: pay.payId } });
      if (heard.is !== 'yes') continue;
      const { answer, final } = call.OUTCOME_READ.output.parse(heard.json);
      if (answer === 'paid')
        book.must('4 receipts', this.book.everPaid(pay.deal), () => `${pay.deal.name} is said to be paid, and no block ever held it`);
      if (answer === 'not_paid' && final) pay.deal.over ??= 'not paid';
      if (answer === 'not_paid' && !final)
        book.must('8 a no is a no', !taken, () => `${pay.deal.name} was taken, and is said not to be paid, without a doubt`);
    }
  }

  // ------------------------------------------------------------------ the end of the day

  /**
   * Who sends it writes that down first. If its power went right then, no node has it, and the page may still say that it left: too careful, and the money
   * stays theirs.
   */
  endedBy(deal: Deal): Ending | undefined {
    return this.wentBefore.has(deal) && (this.handed.has(deal) || this.saidLeft.has(deal))
      ? { by: 'freeze', why: 'it had left before a freeze, and nobody sends it again' }
      : undefined;
  }
  /** It had left before a freeze, so only its time ends it. */
  private isLeft(one: call.Payment | call.Link): boolean {
    if (one.state !== 'sending' || one.waitsFor !== 'left_before_freeze') return false;
    const deal =
      'code' in one
        ? this.links.find((x) => x.code === one.code)?.deal
        : (this.pays.find((x) => x.payId === one.id)?.deal ?? this.repeats.find((r) => r.deals.has(one.id))?.deals.get(one.id));
    if (deal === undefined || !this.wentBefore.has(deal)) return false;
    this.saidLeft.add(deal);
    return true;
  }

  /** What isn't settled although nothing goes wrong any more. */
  async unsettled(): Promise<string[]> {
    const left: string[] = [];
    for (const who of this.parts.people.all) {
      const heard = await this.front.ask(who, call.OVERVIEW_READ);
      if (heard.is !== 'yes') return [`${who.key} hears nothing: ${JSON.stringify(heard)}`];
      const seen = call.OVERVIEW_READ.output.parse(heard.json);
      const running = [...seen.sent, ...seen.received, ...seen.repeats.flatMap((r) => r.payments.map((x) => x.payment))];
      for (const p of running)
        if (!p.final && p.state !== 'to_sign')
          left.push(`${who.key}: ${p.kind} ${p.note || p.bill?.title} is ${this.isLeft(p) ? 'planned' : p.state}, waits for ${p.waitsFor}`);
      for (const l of seen.links)
        // What a freeze held back was never sent, so nothing is under way there. `linkHeard` has written down that it never may move.
        if (!l.final && l.state !== 'to_sign' && l.state !== 'open' && l.heldBack !== true)
          left.push(`${who.key}: link ${l.note} is ${this.isLeft(l) ? 'planned' : l.state}`);
    }
    if (left.length === 0) await this.reading(this.parts.people.all);
    return left;
  }
  /** All is over: what they are told is all of what happened, and what was promised was kept. */
  async last(): Promise<void> {
    const { book } = this;
    const all = book.usdc.movements();
    for (const who of this.parts.people.all) {
      const heard = await this.front.ask(who, call.OVERVIEW_READ);
      if (heard.is !== 'yes') continue;
      const seen = call.OVERVIEW_READ.output.parse(heard.json);
      const told = new Set(
        [...seen.sent, ...seen.received, ...seen.asked].flatMap((p) =>
          p.state === 'paid' && p.transaction !== null ? [p.transaction.hash] : [],
        ),
      );
      for (const m of all) {
        const deal = m.nonce === null ? undefined : book.byNumber.get(`${m.from}:${lower(m.nonce)}`);
        if (deal === undefined || deal.part !== PART || deal.kind === 'link' || (m.from !== who.address && m.to !== who.address)) continue;
        book.must('4 receipts', told.has(m.tx), () => `${who.key} isn't told that ${deal.name} moved`);
      }
      const has = book.usdc.units(who.address, book.world.newest);
      const owes = book.owes(who, book.world.newest);
      const asOf = seen.standing.asOf === null ? null : Date.parse(seen.standing.asOf) / 1000;
      if (asOf === secondOf(book.world.newest))
        book.must(
          '3 free',
          seen.free === usd(has < owes ? 0n : has - owes),
          () => `${who.key} has ${usd(has)} and owes ${usd(owes)}, and reads ${seen.free} free`,
        );
    }
  }

  // ------------------------------------------------------------------ what needs several things at one moment

  get scenes(): Readonly<Record<string, () => Promise<void>>> {
    const line = this.parts.lines.get('svc-money');
    if (line === undefined) return {};
    return {
      'the first of a repeat is over before the yes to all of them is heard': () => this.lateYes(line),
      'two presses for a link, and a freeze after the first': () => this.twoPresses(),
    };
  }
  private async somebodyNew(name: string, units: bigint): Promise<Human> {
    const who = this.parts.people.add(name);
    this.book.gives(who, units);
    await this.parts.world.blocks(1);
    await this.parts.rounds();
    return who;
  }
  /**
   * Whoever keeps the promises has said yes to three days, and nobody hears it for a day. The first is over by then, which it knows before the other service
   * sees that day too, and the others are still promised.
   */
  private async lateYes(line: ServiceLine): Promise<void> {
    const { world, nodesOf, rounds } = this.parts;
    const { book } = this;
    const who = await this.somebodyNew('ida', 20_000_000n);
    const r = this.plansRepeat(who, { to: sure(this.others(who)[0]).handle, units: 2_000_000n, times: 3, every: 'day' });
    let [isOver, answered] = [false, 0];
    line.meets = (path) => {
      if (path !== MONEY_TAKE.path) return null;
      if (isOver) answered++;
      return isOver ? null : 'after';
    };
    const nodes = nodesOf('svc-personal-pay');
    try {
      await this.repeatGoesOn(r, true);
      const old = { latest: numberToHex(world.newest.number), finalized: numberToHex(world.final.number) };
      for (const provider of nodes) {
        const node = sure(provider.nodes.find((n) => n.options.kind === 'fine'));
        provider.instead = ({ method, params: [tag, full] }) =>
          method === 'eth_getBlockByNumber' && (tag === 'latest' || tag === 'finalized')
            ? node.answer(method, [old[tag], full])
            : undefined;
      }
      await world.jump(86_400 + 60);
      await world.blocks(16);
      for (let i = 0; i < 3; i++) await rounds();
      isOver = true;
      await until('the yes to be heard', () => answered > 0, { good: (is) => is, seconds: 20, everyMs: 10 });
      await rounds();
      await rounds();
    } finally {
      line.meets = null;
      for (const provider of nodes) provider.instead = null;
    }
    await rounds();
    await rounds();
    const heard = await this.front.ask(who, call.OVERVIEW_READ);
    const mine =
      heard.is === 'yes' ? call.OVERVIEW_READ.output.parse(heard.json).repeats.flatMap((x) => x.payments.map((y) => y.payment)) : [];
    const [, second, ...others] = [...r.deals];
    for (const [id, deal] of [sure(second), ...others]) {
      const state = mine.find((p) => p.id === id)?.state;
      book.must(
        '7 settles',
        state !== undefined && state !== 'to_sign',
        () => `${deal.name} was signed and promised, and is ${state}: nobody says that it was let go`,
      );
    }
    const [, deal] = sure(second);
    for (let left = 20; left > 0 && !book.everPaid(deal); left--) {
      await world.blocks(1);
      await this.parts.rounds();
    }
    book.must('7 settles', book.everPaid(deal), () => `${deal.name} was signed and promised, and never left`);
  }
  /** The first press puts the money in. Then they freeze everything, and only now the second one is looked at, which was there before. */
  private async twoPresses(): Promise<void> {
    const { world, people } = this.parts;
    const { book } = this;
    const [who, units, marker] = [await this.somebodyNew('joe', 20_000_000n), 3_000_000n, this.marker()];
    const key = pretendKey(`link ${marker}`);
    const deal = book.add({ name: `link ${marker}`, kind: 'link', who, payees: [], units, note: marker, part: PART });
    const body = { id: randomUUID(), claimKey: privateKeyToAccount(key).address, amount: usd(units), note: marker, openForDays: 1 };
    const made = await this.front.ask(who, call.LINKS_CREATE, { body });
    book.must('7 settles', made.is === 'yes', () => `${deal.name} could not be made: ${JSON.stringify(made)}`);
    if (made.is !== 'yes') return;
    const { link, toSign } = call.LINKS_CREATE.output.parse(made.json);
    const signatures = await this.signsPayments(who, toSign, () => ({ deal, to: book.vault.address }));
    const press = () => this.front.ask(who, call.LINK_SIGN, { at: { code: link.code }, body: { signatures } });
    book.presses([deal]);
    let [goesOn, waits]: [() => void, boolean] = [() => undefined, false];
    const isFrozen = new Promise<void>((done) => (goesOn = done));
    people.waits = { who, until: () => ((waits = true), isFrozen) };
    const second = press();
    await until('the second press to be on its way', () => waits, { good: (is) => is, seconds: 20, everyMs: 5 });
    const first = await press();
    deal.yes = first.is === 'yes';
    for (let left = 40; left > 0 && !book.everUsed(deal); left--) {
      await world.blocks(1);
      await sleep(25);
    }
    people.freeze(who, true);
    goesOn();
    const heard = await second;
    deal.handing--;
    book.must('7 settles', book.everUsed(deal), () => `${deal.name} was taken and didn't go in: ${JSON.stringify(first)}`);
    book.must('8 a no is a no', heard.is !== 'no', () => `${deal.name} is in, and its other press hears ${JSON.stringify(heard)}`);
    people.freeze(who, false);
  }
}
