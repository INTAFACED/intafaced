import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hexOf } from '@intafaced/feature-kit';
import * as call from '@intafaced/get-paid-contract';
import { lower, secondOf } from '@intafaced/pretend-chain';
import { unitsOf, usd, type Book, type Deal } from '../book.js';
import { Front, type Heard } from '../front.js';
import type { Act, Part, PartKind, Town } from '../part.js';
import { betweenServices, pretendKey, type Human } from '../people.js';
import type { Station } from '../power.js';
import { signWords } from '../sign.js';

const PART = 'get-paid';
const WEEK = 604_800n;
/** Refusals of it that say nothing about what was done. */
const UNSURE = ['get_paid.network_unseen', 'get_paid.account_unseen', 'get_paid.names_unavailable'];
const RUNNING = new Set<call.PaymentState>(['to_sign', 'held', 'planned', 'sending', 'arrived', 'stopping', 'unclear']);
/** Whoever keeps the promises has said yes to it, or it would not be there. */
const AGREED = new Set<call.PaymentState>(['sending', 'arrived', 'paid']);

/** Something that somebody sells by a link. */
interface Sells {
  readonly id: string;
  readonly by: Human;
  readonly kind: 'once' | 'invoice' | 'member';
  readonly title: string;
  readonly freeDays: number;
  /** Every price it ever had, the newest last. Whoever sells only ever makes it cheaper here. */
  readonly prices: bigint[];
  readonly make: () => Promise<Heard>;
  code: string | null;
  ended: boolean;
}
/** Somebody's one purchase, by the id of their press. */
interface Buys {
  readonly id: string;
  readonly who: Human;
  readonly of: Sells;
  /** What they signed of it, by the service's own id of the payment. */
  readonly deals: Map<string, Deal>;
  stopped: boolean;
}
interface Back {
  readonly id: string;
  readonly by: Human;
  readonly deal: Deal;
  readonly pay: Deal;
  /** They pressed it again with the same signature, to see what became of it. */
  again: () => Promise<Heard>;
  over: boolean;
}
/** From this second on it may not begin to leave any more: whoever could say so has, and was heard. */
interface Barred {
  readonly deal: Deal;
  readonly why: string;
  /** More than this may not move. Zero: nothing at all. */
  readonly most: bigint;
}

export const GET_PAID: PartKind = {
  service: 'svc-get-paid',
  asks: ['svc-money'],
  // Longer than any story: months can go by in one that has payments for people in it as well.
  begins: 400 * 86_400,
  settings: ({ seed, people, usdc, folder, services }, node) => {
    const money = services.get('svc-money');
    const keyFile = join(folder, 'get-paid.json');
    writeFileSync(keyFile, JSON.stringify({ relayer: pretendKey(`${seed} get-paid relayer`) }), { mode: 0o600 });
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

/** How people sell by a link, buy, belong to something by the week, stop, and give money back: `services/svc-get-paid`, by its written calls. */
export class GetPaid implements Part {
  readonly front: Front<Human>;
  readonly acts: readonly Act[];
  private readonly offers: Sells[] = [];
  private readonly buys: Buys[] = [];
  private readonly backs: Back[] = [];
  private readonly barred: Barred[] = [];
  private count = 0;

  constructor(
    private readonly town: Town,
    stations: readonly Station[],
  ) {
    const { book, dice, people, services } = town;
    if (services.has('svc-money')) book.asksFirst.add(PART);
    // Each counts only its own while nobody counts for all of them.
    else book.soon = -1n;
    this.front = new Front(town, {
      prefix: 'get_paid',
      stations,
      unsure: UNSURE,
      proof: (who) => people.door.says(who.key),
      nameOf: (who) => who.key,
      reads: (who, about, said) => {
        book.reads(who, about, said);
        this.saysNothingWent(who, said);
      },
    });
    const who = (): Human => dice.one(people.all);
    /** Mostly what is new: an old one has had its turns. */
    const some =
      <T>(list: () => readonly T[], work: (one: T) => Promise<unknown>) =>
      async (): Promise<unknown> => {
        const from = dice.chance(0.8) ? list().slice(-4) : list();
        return from.length === 0 ? undefined : work(dice.one(from));
      };
    const [offers, buys, backs] = [() => this.offers.filter((o) => !o.ended), () => this.buys, () => this.backs];
    this.acts = [
      { weight: 7, does: () => this.sells(who()) },
      { weight: 20, does: some(offers, (o) => this.buy(who(), o)) },
      { weight: 8, does: () => this.atOnce(who()) },
      { weight: 9, does: some(buys, (b) => this.goesOn(b)) },
      { weight: 5, does: some(buys, (b) => this.stop(b)) },
      { weight: 10, does: () => this.givesBack(who()) },
      { weight: 4, does: some(backs, (b) => this.looksAfter(b)) },
      { weight: 3, does: some(offers, (o) => this.cheaper(o)) },
      { weight: 1, does: some(offers, (o) => this.ends(o)) },
      { weight: 4, does: some(buys, (b) => this.snoop(b)) },
      { weight: 3, does: some(buys, (b) => this.otherTerms(b)) },
    ];
  }
  private get book(): Book {
    return this.town.book;
  }
  private get now(): bigint {
    return BigInt(secondOf(this.town.world.newest));
  }
  private reading = (all: readonly Human[]) => Promise.all(all.map((h) => this.morning(h))).then(() => undefined);
  async begins(): Promise<void> {
    await this.reading(this.town.people.all);
    // Without something to buy a day says nothing.
    for (const who of this.town.people.all.slice(0, 2)) await this.sells(who);
  }
  async looks(): Promise<void> {
    await this.reading(this.town.people.all.filter(() => this.town.dice.chance(0.5)));
    this.holds();
  }

  // ------------------------------------------------------------------ what people do

  private async sells(by: Human): Promise<void> {
    const { dice } = this.town;
    const kind = dice.one(['once', 'member', 'member', 'invoice'] as const);
    const [id, title, price] = [randomUUID(), `${kind}-${++this.count}-${randomUUID().slice(0, 8)}`, BigInt(dice.whole(1, 40_000_000))];
    const freeDays = kind === 'member' && dice.chance(0.2) ? 2 : 0;
    const more =
      kind === 'member'
        ? { every: 'week', freeDays }
        : kind === 'invoice'
          ? {
              to: 'Somebody',
              lines: [{ words: 'Work', count: 1, each: usd(price) }],
              dueAt: new Date(Date.now() + 40 * 86_400_000).toISOString(),
            }
          : {};
    const body = { id, title, amount: usd(price), kind, ...more };
    const offer: Sells = {
      id,
      by,
      kind,
      title,
      freeDays,
      prices: [price],
      make: () => this.front.ask(by, call.OFFERS_CREATE, { body }),
      code: null,
      ended: false,
    };
    this.offers.push(offer);
    this.book.say(`${by.key} sells ${title} for ${usd(price)}`);
    await this.linkOf(offer);
  }
  private async linkOf(o: Sells): Promise<string | null> {
    if (o.code !== null) return o.code;
    const heard = await o.make();
    if (heard.is === 'yes') o.code = call.OFFERS_CREATE.output.parse(heard.json).code;
    return o.code;
  }
  private async buy(who: Human, of: Sells): Promise<void> {
    const b: Buys = { id: randomUUID(), who, of, deals: new Map(), stopped: false };
    this.book.secret(b.id, `the id of ${who.key}'s purchase`, (h) => h === who);
    this.buys.push(b);
    this.book.say(`${who.key} opens ${of.title}`);
    await this.goesOn(b);
  }
  /** Two presses at the same moment, on two devices: of two things, or twice of one. */
  private async atOnce(who: Human): Promise<void> {
    const { dice, usdc } = this.town;
    const has = usdc.units(who.address);
    const costs = (o: Sells): bigint => o.prices.at(-1) ?? 0n;
    const all = this.offers.filter((o) => o.by !== who && !o.ended && o.freeDays === 0 && costs(o) <= has);
    if (all.length === 0) return;
    const one = dice.one(all);
    // Best where there is enough for either of them, and not for both.
    const either = all.filter((o) => costs(o) + costs(one) > has);
    const other = dice.chance(0.3) ? one : dice.one(either.length === 0 ? all : either);
    await Promise.all([this.buy(who, one), this.buy(who, other)]);
  }

  /** From wherever it is: they get the words, look at every field of them, and sign the first of them or all. */
  private async goesOn(b: Buys): Promise<void> {
    const { dice } = this.town;
    const code = await this.linkOf(b.of);
    if (code === null) return;
    // Whoever made it already asks for its words again.
    const words =
      b.deals.size > 0
        ? await this.front.ask(b.who, call.BUY_WORDS, { at: { id: b.id }, body: {} })
        : await this.front.ask(b.who, call.BUYS_CREATE, { at: { code }, body: { id: b.id } });
    if (b.of.by === b.who) {
      this.book.must('2 as signed', words.is !== 'yes', () => `${b.who.key} could buy their own ${b.of.title}`);
      return;
    }
    if (words.is !== 'yes') return;
    const { purchase, toSign } = call.BUYS_CREATE.output.parse(words.json);
    this.heard(b.who, purchase);
    if (toSign.length === 0 || dice.chance(0.08)) return;
    const wanted = toSign.slice(0, b.of.kind === 'member' ? dice.whole(1, 3) : 1);
    const signed = await Promise.all(
      wanted.map((one) => this.signs(b, one, purchase.payments.find((p) => p.id === one.id)?.state === 'to_sign')),
    );
    const deals = signed.map(({ deal }) => deal);
    await this.hands(b.who, deals, () =>
      this.front.ask(b.who, call.BUY_SIGN, {
        at: { id: b.id },
        body: { signatures: signed.map(({ id, signature }) => ({ id, signature })) },
        done: this.answers(b.who, deals, (json) => {
          const ids = new Set(wanted.map((one) => one.id));
          return call.BUY_SIGN.output.parse(json).payments.filter((p) => ids.has(p.id));
        }),
      }),
    );
  }
  /** The words are for this price, this seller and this buyer, or nobody would sign them. */
  private async signs(b: Buys, one: call.ToSign, isBlank: boolean) {
    const { book, usdc } = this.town;
    const { message: m, primaryType, domain } = one.typedData;
    const units = BigInt(m.value ?? 0);
    const fits =
      primaryType === 'TransferWithAuthorization' &&
      domain.chainId === book.world.chainId &&
      lower(hexOf(domain.verifyingContract)) === lower(usdc.address) &&
      lower(hexOf(m.from ?? '0x')) === b.who.address &&
      lower(hexOf(m.to ?? '0x')) === b.of.by.address &&
      b.of.prices.includes(units);
    book.must(
      '2 as signed',
      fits,
      () => `${b.of.title} costs ${b.of.prices.map(usd).join(', then ')}, and its words say ${JSON.stringify(m)}`,
    );
    const deal =
      b.deals.get(one.id) ??
      book.add({
        name: `${b.who.key}'s ${b.of.title} (${b.id.slice(0, 4)}) no. ${b.deals.size + 1}`,
        kind: 'pay',
        who: b.who,
        payees: [b.of.by],
        units,
        note: b.of.title,
        part: PART,
      });
    b.deals.set(one.id, deal);
    // For less under the same number: either can go, and never both.
    if (!deal.amounts.includes(units)) deal.amounts.push(units);
    // Unless the dearer one was refused, and nothing of it is still on its way: then only this one stands.
    if (!deal.yes && deal.handing === 0 && (deal.no !== null || isBlank)) [deal.units, deal.amounts] = [units, [units]];
    this.numbers(deal, one);
    return { id: one.id, signature: await signWords(b.who, one), deal };
  }
  private numbers(deal: Deal, { typedData: { message: m } }: call.ToSign): void {
    this.book.number(deal, {
      nonce: hexOf(m.nonce ?? '0x'),
      validAfter: BigInt(m.validAfter ?? 0),
      validBefore: BigInt(m.validBefore ?? 0),
    });
  }
  /** The signatures go to the service, sometimes twice at once, and again when nobody answered. */
  private async hands(who: Human, deals: readonly Deal[], ask: () => Promise<Heard>): Promise<void> {
    const { dice } = this.town;
    const once = (): Promise<Heard> => {
      for (const d of deals) [d.signed, d.no, d.handing] = [true, d.yes ? d.no : null, d.handing + 1];
      return ask();
    };
    const all = await Promise.all(dice.chance(0.12) ? [once(), once()] : [once()]);
    if (all.every((a) => a.is === 'nothing') && dice.chance(0.5)) await once();
    this.book.say(
      `${who.key} signed ${deals.map((d) => d.name).join(' and ')}: ${all.map((a) => (a.is === 'no' ? a.code : a.is)).join(' ')}`,
    );
  }
  /** What the service said to the signatures is held against what then happens. */
  private answers(who: Human, deals: readonly Deal[], stateOf: (json: unknown) => readonly Pick<call.Payment, 'state'>[]) {
    const asked = this.book.world.newest;
    return (heard: Heard): void => {
      // While it is only written down, whoever keeps the promises can still say no.
      const agreed = heard.is === 'yes' && stateOf(heard.json).some(({ state }) => AGREED.has(state));
      const fresh = agreed && deals.some((d) => !d.yes);
      for (const d of deals) {
        d.handing--;
        if (agreed) d.yes = true;
        if (heard.is === 'no' && !d.yes && d.handing === 0) d.no = heard.code;
      }
      if (fresh) this.book.taken(who, asked, { what: deals[0]?.name ?? 'nothing', deals });
    };
  }

  private async stop(b: Buys): Promise<void> {
    const words = await this.front.ask(b.who, call.BUY_STOP, { at: { id: b.id }, body: {} });
    // Whether they hear it or not, it may have stopped by now.
    for (const deal of b.deals.values()) deal.stopping = true;
    b.stopped = true;
    if (words.is !== 'yes') return;
    this.bars(b.deals.values(), `${b.who.key} had stopped ${b.of.title}`);
    const { toSign } = call.BUY_STOP.output.parse(words.json);
    for (const { typedData: d } of toSign)
      this.book.must(
        '2 as signed',
        d.primaryType === 'CancelAuthorization' &&
          [...b.deals.values()].some((x) => x.numbers.includes(lower(hexOf(d.message.nonce ?? '0x')))),
        () => `to stop ${b.of.title} they were to sign ${d.primaryType} ${JSON.stringify(d.message)}`,
      );
    this.book.say(`${b.who.key} stops ${b.of.title}, ${toSign.length} to sign`);
    if (toSign.length === 0 || this.town.dice.chance(0.2)) return;
    const signatures = await Promise.all(toSign.map(async (one) => ({ id: one.id, signature: await signWords(b.who, one) })));
    await this.front.ask(b.who, call.BUY_STOP_SIGN, { at: { id: b.id }, body: { signatures } });
  }
  /** What begins only after this moment can't have been sent yet, so from now on it never may be. */
  private bars(deals: Iterable<Deal>, why: string, most = 0n): void {
    for (const deal of deals) if (deal.validAfter >= this.now) this.barred.push({ deal, why, most });
  }
  private dealsOf = (o: Sells): Deal[] => this.buys.filter((b) => b.of === o).flatMap((b) => [...b.deals.values()]);

  private async cheaper(o: Sells): Promise<void> {
    const was = o.prices.at(-1) ?? 0n;
    if (o.kind === 'invoice' || was < 2n) return;
    const price = (was * BigInt(this.town.dice.whole(40, 99))) / 100n;
    // Somebody can be asked for it before whoever sells has heard that it holds.
    o.prices.push(price);
    // What was signed at the higher price isn't taken before they have signed the lower one.
    for (const deal of this.dealsOf(o)) deal.stopping = true;
    const heard = await this.front.ask(o.by, call.OFFER_CHANGE, { at: { id: o.id }, body: { amount: usd(price) } });
    this.book.say(`${o.title} costs ${usd(price)} now: ${heard.is}`);
    if (heard.is === 'yes') this.bars(this.dealsOf(o), `${o.title} cost only ${usd(price)}`, price);
  }
  private async ends(o: Sells): Promise<void> {
    o.ended = true;
    for (const deal of this.dealsOf(o)) deal.stopping = true;
    const heard = await this.front.ask(o.by, call.OFFER_CHANGE, { at: { id: o.id }, body: { state: 'ended' } });
    this.book.say(`${o.by.key} ends ${o.title}: ${heard.is}`);
    if (heard.is === 'yes') this.bars(this.dealsOf(o), `${o.by.key} had ended ${o.title}`);
  }

  private async givesBack(by: Human): Promise<void> {
    const { dice } = this.town;
    const morning = await this.morning(by);
    const all = morning?.came.filter((c) => c.wallet !== null && unitsOf(c.left) > 0n) ?? [];
    if (all.length === 0) return;
    const came = dice.one(all);
    // On two devices at once: each has read the same rest, and only one of them can have it.
    await Promise.all(dice.chance(0.25) ? [this.back(by, came), this.back(by, came)] : [this.back(by, came)]);
  }
  private async back(by: Human, came: call.Came): Promise<void> {
    const { dice } = this.town;
    const pay = this.paid(came.id);
    const [id, left] = [randomUUID(), unitsOf(came.left)];
    const units = dice.chance(0.5) ? left : (left * BigInt(dice.whole(1, 99))) / 100n;
    if (pay === undefined || units === 0n) return;
    const body = { id, amount: usd(units), left: came.left };
    const words = await this.front.ask(by, call.BACKS_CREATE, { at: { id: came.id }, body });
    if (words.is !== 'yes') return;
    const [one] = call.BACKS_CREATE.output.parse(words.json).toSign;
    if (one === undefined || dice.chance(0.08)) return;
    const deal = this.book.add({
      name: `${usd(units)} back of ${pay.name}`,
      kind: 'pay',
      who: by,
      payees: [pay.who],
      units,
      note: id,
      part: PART,
    });
    const m = one.typedData.message;
    this.book.must(
      '2 as signed',
      lower(hexOf(m.from ?? '0x')) === by.address && lower(hexOf(m.to ?? '0x')) === pay.who.address && m.value === units.toString(),
      () => `${deal.name} goes to ${pay.who.address}, and its words say ${JSON.stringify(m)}`,
    );
    this.numbers(deal, one);
    const signatures = [{ id: one.id, signature: await signWords(by, one) }];
    const again = () =>
      this.front.ask(by, call.BACK_SIGN, {
        at: { id },
        body: { signatures },
        done: this.answers(by, [deal], (json) => [call.BACK_SIGN.output.parse(json)]),
      });
    const back: Back = { id, by, deal, pay, again, over: false };
    this.backs.push(back);
    await this.hands(by, [deal], again);
  }
  private async looksAfter(b: Back): Promise<call.Back | null> {
    b.deal.handing++;
    const heard = await b.again();
    if (heard.is !== 'yes') {
      // Nothing is signed any more, and it is too late to sign it again.
      if (heard.is === 'no') b.over = true;
      return null;
    }
    const seen = call.BACK_SIGN.output.parse(heard.json);
    const name = `${b.deal.name} as ${b.by.key} reads it`;
    this.book.must('4 receipts', unitsOf(seen.amount) === b.deal.units, () => `${name}: ${seen.amount}`);
    this.hasMoved(seen, { name, deal: b.deal });
    if (seen.final) b.over = true;
    return seen;
  }

  /** Somebody else's purchase and somebody else's list are not there for them. */
  private async snoop(b: Buys): Promise<void> {
    const { dice, people } = this.town;
    const who = dice.one(people.all.filter((h) => h !== b.who));
    const signatures = [{ id: b.id, signature: `0x${'11'.repeat(65)}` }];
    const [record, at, body] = dice.one([
      [call.BUY_READ, { id: b.id }, undefined],
      [call.BUY_WORDS, { id: b.id }, {}],
      [call.BUY_SIGN, { id: b.id }, { signatures }],
      [call.BUY_STOP, { id: b.id }, {}],
      ...(who === b.of.by
        ? []
        : [
            [call.MEMBERS_READ, { id: b.of.id }, undefined] as const,
            [call.SALE_READ, { code: b.of.code ?? 'nothing-here-at-all' }, undefined] as const,
            [call.OFFER_CHANGE, { id: b.of.id }, { state: 'ended' }] as const,
          ]),
    ] as const);
    const heard = await this.front.ask(who, record, { at, body });
    this.book.must('7 private', heard.is !== 'yes', () => `${who.key} could ${record.name} ${b.of.title}, which isn't theirs`);
  }
  /** The very same press for something else has to be refused. */
  private async otherTerms(b: Buys): Promise<void> {
    const other = this.offers.find((o) => o !== b.of && o.code !== null && o.by !== b.who);
    if (b.deals.size === 0 || other?.code == null) return;
    const heard = await this.front.ask(b.who, call.BUYS_CREATE, { at: { code: other.code }, body: { id: b.id } });
    this.book.must('1 once', heard.is !== 'yes', () => `one press of ${b.who.key} stands for ${b.of.title} and for ${other.title}`);
  }

  // ------------------------------------------------------------------ what they are told

  /** They said no to a question about something that is on its way, in words that sound as if it weren't. */
  private saysNothingWent(who: Human, { answer, asked }: { answer: string; asked: string }): void {
    if (!UNSURE.some((code) => answer.includes(code)) || !/nothing (was|has been) (sent|taken|charged)/i.test(answer)) return;
    const b = this.buys.find((x) => x.who === who && asked.includes(`/buys/${x.id}/sign`));
    // Only what this very press was for. What they sign for less isn't on its way at the price that they had signed before.
    const [, deal] =
      [...(b?.deals ?? [])].find(([id, d]) => d.yes && d.over === null && d.amounts.length === 1 && asked.includes(id)) ?? [];
    this.book.must(
      '4 receipts',
      deal === undefined,
      () => `${who.key} hears that nothing was sent, and ${deal?.name} was taken: ${answer}`,
    );
  }
  private paid = (id: string): Deal | undefined => this.buys.map((b) => b.deals.get(id)).find((d) => d !== undefined);

  /** Everything one person sees, as somebody who sells and as somebody who buys. */
  private async morning(who: Human): Promise<call.Morning | null> {
    const heard = await this.front.ask(who, call.MORNING_READ);
    if (heard.is !== 'yes') return null;
    const seen = call.MORNING_READ.output.parse(heard.json);
    for (const p of seen.buys) this.heard(who, p);
    for (const c of seen.came) this.cameIn(who, c);
    return seen;
  }
  private cameIn(who: Human, c: call.Came): void {
    const deal = this.paid(c.id);
    const name = `${c.for} of ${c.from} as ${who.key} reads it`;
    this.book.must('4 receipts', deal?.payees[0] === who, () => `${name}: nobody bought that from them`);
    if (deal !== undefined) this.hasMoved({ ...c, state: c.final ? 'paid' : 'arrived' }, { name, deal });
  }
  private heard(who: Human, p: call.Purchase): void {
    const { book } = this;
    const b = this.buys.find((x) => x.id === p.id && x.who === who);
    const name = `${p.title} as ${who.key} reads it`;
    if (b === undefined) return book.complain('7 private', `${name}: they never bought it`);
    for (const one of p.payments) {
      const deal = b.deals.get(one.id);
      book.must(
        '4 receipts',
        one.final === !RUNNING.has(one.state),
        () => `${name}: no. ${one.n} is ${one.state}, and final is ${one.final}`,
      );
      if (deal === undefined) {
        book.must(
          '4 receipts',
          one.state !== 'arrived' && one.state !== 'paid',
          () => `${name}: no. ${one.n} is ${one.state}, and nobody signed it`,
        );
        continue;
      }
      if (AGREED.has(one.state)) deal.yes = true;
      this.hasMoved(one, { name: `${name}, no. ${one.n}`, deal });
      if (one.final && one.state !== 'paid') deal.over ??= `${one.state} ${one.why ?? ''}`.trimEnd();
    }
    const has = p.payments.some((one) => ['arrived', 'paid', 'unclear'].includes(one.state) || one.why === 'ours');
    book.must(
      '4 receipts',
      p.paidUntil === null || has || b.of.freeDays > 0,
      () => `${name}: paid until ${p.paidUntil}, and nothing of it has come`,
    );
  }
  private hasMoved(p: Pick<call.Payment, 'state' | 'amount' | 'transaction'>, { name, deal }: { name: string; deal: Deal }): void {
    if (p.state !== 'arrived' && p.state !== 'paid') return;
    const { book } = this;
    const hash = p.transaction === null ? null : hexOf(p.transaction.hash);
    const good =
      hash !== null &&
      book.everMoved(hash).some((m) => m.units === unitsOf(p.amount) && m.nonce !== null && deal.numbers.includes(lower(m.nonce)));
    book.must('4 receipts', good, () => `${name}: ${p.state} with ${hash}, and no block ever held that`);
    if (p.state !== 'paid' || hash === null) return;
    book.must('4 receipts', book.world.where(hash)?.final === true, () => `${name}: paid for good, and the network can still take it back`);
  }

  /** What has to be true of the network's own record, whatever anybody was told. */
  private holds(): void {
    const { book } = this;
    for (const { deal, why, most } of this.barred)
      for (const m of book.moved(deal))
        book.must('6 off', m.units <= most, () => `${usd(m.units)} of ${deal.name} left, and ${why} before its day`);
    const back = new Map<Deal, bigint>();
    for (const { deal, pay } of this.backs) {
      const units = book.paidBy(deal);
      if (units === null) continue;
      back.set(pay, (back.get(pay) ?? 0n) + units);
      const isSure = book.moved(pay).some((m) => book.world.where(m.tx)?.final === true);
      book.must('1 once', isSure, () => `${deal.name} has gone, and the network can still take back what it is of`);
    }
    for (const [pay, units] of back)
      book.must(
        '1 once',
        units <= (book.paidBy(pay) ?? 0n),
        () => `${usd(units)} went back of ${pay.name}, and ${usd(book.paidBy(pay) ?? 0n)} had come`,
      );
    for (const o of this.offers) {
      const paid = this.buys
        .filter((b) => b.of === o)
        .map((b) => ({ b, deals: [...b.deals.values()].filter((d) => book.paidBy(d) !== null) }));
      if (o.kind === 'invoice')
        book.must('1 once', paid.flatMap(({ deals }) => deals).length < 2, () => `${o.title} is owed once, and was paid more often`);
      if (o.kind !== 'member') continue;
      // One wallet is a member once at a time. Whoever stopped can come back, and pays anew.
      for (const who of this.town.people.all) {
        const theirs = paid.filter(({ b }) => b.who === who && !b.stopped).flatMap(({ deals }) => deals);
        const days = theirs.map((d) => d.validAfter).sort((a, b) => (a < b ? -1 : 1));
        book.must(
          '1 once',
          days.every((day, i) => i === 0 || day - (days[i - 1] ?? 0n) >= WEEK),
          () => `${who.key} paid twice for one week of ${o.title}: ${days.join(', ')}`,
        );
      }
    }
  }

  // ------------------------------------------------------------------ the end of the day

  async unsettled(): Promise<string[]> {
    const left: string[] = [];
    for (const who of this.town.people.all) {
      const seen = await this.morning(who);
      if (seen === null) return [`${who.key} hears nothing`];
      for (const p of seen.buys)
        for (const one of p.payments)
          if (!one.final && one.state !== 'to_sign') {
            // Taken back, or kept back for a price that they never signed for: that is over with its day.
            const isLater = (at: string): boolean => Date.parse(at) / 1000 > secondOf(this.town.world.newest);
            // Planned for a second that has come: it only hasn't seen that yet, and nobody may jump over its day.
            const waits =
              (one.state === 'planned' && isLater(one.startsAt)) ||
              (isLater(one.payBefore) && (one.state === 'stopping' || (one.state === 'held' && one.why === 'price')));
            left.push(
              `${who.key}: ${p.title} no. ${one.n} is ${waits ? 'planned' : one.state === 'planned' ? 'due' : `${one.state} ${one.why ?? ''}`}`,
            );
          }
    }
    for (const b of this.backs) {
      if (b.over || (b.deal.no !== null && !b.deal.yes)) continue;
      const seen = await this.looksAfter(b);
      if (!b.over) left.push(`${b.deal.name} is ${seen?.state ?? 'unheard'} ${seen?.why ?? ''}`);
    }
    // Whoever didn't pay for a week is out after it, and nobody is charged for the weeks behind it.
    for (const b of this.buys) {
      const deals = [...b.deals.values()].sort((a, c) => (a.validAfter < c.validAfter ? -1 : 1));
      const gap = deals.findIndex((d) => !this.book.canStill(d));
      if (gap !== -1) for (const d of deals.slice(gap + 1)) d.stopping = true;
    }
    return left;
  }
  /** Each link's own list is what the network shows of it: no more, no less, to the last unit. */
  async last(): Promise<void> {
    const { book } = this;
    this.holds();
    for (const o of this.offers) {
      if (o.code === null) continue;
      const heard = await this.front.ask(o.by, call.SALE_READ, { at: { code: o.code } });
      if (heard.is !== 'yes') {
        book.complain('8 settles', `${o.by.key} can't read ${o.title}`);
        continue;
      }
      const { came } = call.SALE_READ.output.parse(heard.json);
      const told = came.map((c) => `${c.transaction?.hash} ${c.amount} ${c.back}`).sort();
      const real = this.dealsOf(o)
        .flatMap((d) => {
          const back = this.backs.filter((b) => b.pay === d).reduce((sum, b) => sum + (book.paidBy(b.deal) ?? 0n), 0n);
          return book.moved(d).map((m) => `${m.tx} ${usd(m.units)} ${usd(back)}`);
        })
        .sort();
      book.must(
        '4 receipts',
        told.join() === real.join(),
        () => `${o.title} lists ${told.join(', ') || 'nothing'}, and the network ${real.join(', ') || 'nothing'}`,
      );
    }
  }
}
