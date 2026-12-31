import { randomUUID } from 'node:crypto';
import type { Dice } from '@intafaced/pretend-chain';
import { z } from 'zod';
import type { Cut } from '../power.js';
import { Card, centsOf, dollars, Somebody, type Dated, type Moved, type Status, type Till, type Visit } from './people.js';
import { Purchase, type Heard } from './purchase.js';
import type { Answer, BankTown, Listens, Notice, Post, ShopNotice } from './town.js';
import { at, parsed, type Said } from './wires.js';

/** What has to be true after every step, whatever breaks. */
export type BankRule =
  /** The cents of everybody together stay the same, and what a person has is what is left of what came and went. */
  | '1 every cent'
  /** One press, one payment. */
  | '2 once'
  /** Nothing leaves while the account or the card is shut, or beyond what a card may take. */
  | '3 shut'
  /** What the app says is what happened. */
  | '4 as it is'
  /** Nobody reads what only somebody else may see. */
  | '5 private'
  /** When nothing goes wrong any more, nothing stays unclear and everybody can pay again. */
  | '6 settles';
export interface Wrong {
  readonly rule: BankRule;
  readonly step: number;
  readonly text: string;
}
const USD = 'USDC';
const DAY_MS = 86_400_000;
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const DECIDED = z.object({ approved: z.boolean() });

export class Story implements Listens {
  readonly log: string[] = [];
  readonly wrongs: Wrong[] = [];
  readonly people: Somebody[];
  readonly purchases = new Map<string, Purchase>();
  readonly visits: Visit[] = [];
  readonly tills: Till[] = [];
  step = 0;
  /** Nothing goes wrong any more. */
  calm = false;
  /** Nothing gets lost by chance: a scene says itself what goes wrong. */
  isScene = false;
  live: ((line: string) => void) | null = null;
  /** Notices that the bank is at now, and how many it has heard so far. */
  flying = 0;
  heard = 0;
  calls = 0;
  private readonly began = Date.now();
  private readonly told = new Set<string>();
  private town: BankTown | null = null;

  constructor(
    readonly seed: number,
    readonly dice: Dice,
  ) {
    this.people = ['ada', 'ben', 'cleo'].map((name, i) => new Somebody(randomUUID(), name, `0x${String(seed).padStart(38, '0')}${i}a`));
  }
  opens(town: BankTown): void {
    this.town = town;
  }
  get at(): BankTown {
    if (this.town === null) throw new Error('the town isn’t open yet');
    return this.town;
  }
  say(words: string): void {
    const line = `${((Date.now() - this.began) / 1000).toFixed(2).padStart(7)} ${String(this.step).padStart(3)}  ${words}`;
    this.log.push(line);
    this.live?.(line);
  }
  /** `once`: the same thing about the same person or purchase is said one time. */
  wrong(rule: BankRule, text: string, once = text): void {
    if (this.told.has(`${rule} ${once}`)) return;
    this.told.add(`${rule} ${once}`);
    this.wrongs.push({ rule, step: this.step, text });
    this.say(`!! ${rule}: ${text}`);
  }
  who(): Somebody {
    return this.dice.one(this.people);
  }
  cardOf(id: string): Card | undefined {
    return this.people.flatMap((one) => one.cards).find((card) => card.id === id);
  }

  // ---- between the issuer and the bank
  post(notice: Notice): Post {
    if (this.calm || this.isScene || !this.dice.chance(0.14)) return 'goes';
    const how = this.dice.one(['is lost', 'its answer is lost', 'its answer is lost', 'comes twice'] as const);
    this.say(`(the notice ${notice.id} ${how})`);
    return how;
  }
  isHeard(): boolean {
    return this.calm || this.isScene || !this.dice.chance(0.1);
  }
  sent(notice: Notice): (said: Said | null) => void {
    const id = notice.is === 'ask' || typeof notice.ask !== 'string' ? notice.id : notice.ask;
    const purchase = this.purchases.get(id) ?? new Purchase(id, notice.card);
    this.purchases.set(id, purchase);
    const now = Date.now();
    let one = purchase.heard.find((other) => other.notice.id === notice.id);
    if (one === undefined) purchase.heard.push((one = { notice, took: null, approved: null, first: now, last: now }));
    if (one.took === null) one.last = now;
    this.flying++;
    const about: Heard = one;
    return (said) => {
      this.flying--;
      this.heard++;
      this.say(`the bank hears ${this.words(notice)}: ${said === null ? 'no answer' : `${said.status} ${said.text.slice(0, 90)}`}`);
      if (said?.status === 200) {
        const { data } = DECIDED.safeParse(parsed(said.text));
        const approved = notice.is === 'ask' ? (data?.approved ?? null) : null;
        if (about.took === true && about.approved !== approved && approved === true)
          this.wrong('4 as it is', `${this.words(notice)} was declined, and approved when it was asked again`);
        if (about.took !== true) [about.took, about.approved, about.last] = [true, approved, Date.now()];
        if (notice.is === 'ask' && approved === true) this.maySpend(notice, about);
      } else if (said?.status === 409 || said?.status === 400) {
        if (about.took === null) about.took = false;
      }
    };
  }
  words(notice: Notice): string {
    const card = this.cardOf(notice.card);
    const more = notice.is === 'cleared' && notice.last === false ? ' in part' : notice.approved === undefined ? '' : ` ${notice.approved}`;
    return `${notice.is}${more} ${dollars(BigInt(notice.minor))} of ${card?.owner.name ?? 'nobody'}, ${notice.id}${typeof notice.ask === 'string' ? ` for ${notice.ask}` : ''}`;
  }
  /** The bank has just said yes: was there a moment since it was first asked when that was allowed? */
  private maySpend(notice: Notice, { first, last }: Heard): void {
    const card = this.cardOf(notice.card);
    if (card === undefined) return this.wrong('3 shut', `${notice.id} went through on a card that nobody has`);
    const { owner } = card;
    const what = `${owner.name} paid ${dollars(BigInt(notice.minor))} (${notice.id})`;
    if (owner.isShut(first, last)) this.wrong('3 shut', `${what} while the account was shut`, `account ${notice.id}`);
    if (!card.status.between(first, last).includes('active'))
      this.wrong('3 shut', `${what} with a card that is ${card.status.now}`, `card ${notice.id}`);
    if (BigInt(notice.minor) > card.limit)
      this.wrong('3 shut', `${what} with a card for ${dollars(card.limit)} at most`, `limit ${notice.id}`);
  }

  // ---- what people do in the app
  private async app(who: Somebody, path: string, input: Readonly<Record<string, unknown>>): Promise<Answer | null> {
    this.calls++;
    const began = Date.now();
    const said = await this.at.app(who.id, path, input);
    const took = Date.now() - began;
    if (took > 19_000 && this.at.bank.on) this.wrong('6 settles', `${path} gave no answer for ${Math.round(took / 1000)} seconds`, path);
    const isLost = said !== null && !this.calm && !this.isScene && input['reads'] !== true && this.dice.chance(0.06);
    if (input['reads'] !== true)
      this.say(
        `${who.name} ${path} ${JSON.stringify({ ...input, id: undefined })}: ${said === null ? 'no answer' : `${said.status} ${said.code ?? JSON.stringify(said.data).slice(0, 110)}`}${isLost ? ' (never got back)' : ''}`,
      );
    return isLost ? null : said;
  }
  /** A yes is a yes. A clear refusal of money that is in nobody's book yet is a no. Whatever else came leaves it open. */
  private static took(said: Answer | null): boolean | null {
    if (said === null) return null;
    if (said.status === 200) return true;
    return said.status >= 500 || /unavailable|outcome|unclear|pending/.test(said.code ?? '') ? null : false;
  }
  /** Once a call was left without an answer, a later no says nothing about that one. And what is there stays there, whatever another call heard. */
  private static settles(one: { took: boolean | null }, said: boolean | null, isFirst: boolean): void {
    if (said === true || (said === false && isFirst && one.took === null)) one.took = said;
  }
  async funds(who: Somebody, cents: bigint, again?: Moved): Promise<void> {
    const one: Moved = again ?? { key: `fund-${randomUUID()}`, cents, took: null };
    if (again === undefined) who.funds.push(one);
    const said = Story.took(await this.app(who, 'testPartner.fund', { fundId: one.key, assetId: USD, amount: dollars(one.cents) }));
    Story.settles(one, said, again === undefined);
  }
  async spends(who: Somebody, cents: bigint, again?: Moved): Promise<void> {
    const one: Moved = again ?? { key: `spend-${randomUUID()}`, cents, took: null };
    if (again === undefined) who.spends.push(one);
    const kind = this.dice.one(['payment', 'payout'] as const);
    const from = Date.now();
    const said = Story.took(
      await this.app(who, 'testPartner.spend', { spendId: one.key, assetId: USD, amount: dollars(one.cents), kind: one.kind ?? kind }),
    );
    one.kind ??= kind;
    if (said === true && again === undefined && who.isShut(from, Date.now()))
      this.wrong('3 shut', `${who.name} sent ${dollars(cents)} while the account was shut`, one.key);
    Story.settles(one, said, again === undefined);
  }
  async issues(who: Somebody, again?: Card, limit = BigInt(this.dice.one([2_000, 5_000, 20_000, 60_000]))): Promise<void> {
    const card = again ?? new Card(randomUUID(), who, limit);
    if (again === undefined) who.cards.push(card);
    const from = Date.now();
    const said = await this.app(who, 'cards.issue', { cardId: card.id, assetId: USD, perAuthorizationLimit: dollars(card.limit) });
    const took = Story.took(said);
    if (took === true && again === undefined && who.isShut(from, Date.now()))
      this.wrong('3 shut', `${who.name} got a new card while the account was shut`, card.id);
    Story.settles(card, took, again === undefined);
  }
  async sets(card: Card, to: Status): Promise<void> {
    // Two at the same moment, and nobody outside could say which one came last.
    if (card.isChanging) return;
    card.isChanging = true;
    const change = card.status.begins(to, Date.now());
    const said = await this.app(card.owner, 'cards.setStatus', { cardId: card.id, status: to });
    if (said?.status === 200) change.over(Date.now());
    else if (Story.took(said) === false) change.never();
    card.isChanging = false;
  }
  /** They shut everything, or open it again. The bank asks each time, so it holds at once. */
  shuts(who: Somebody, freezes = this.dice.chance(0.6)): void {
    const [set, all, name] = freezes
      ? ([who.frozen, this.at.identity.frozen, 'freezes'] as const)
      : ([who.locked, this.at.identity.locked, 'locks'] as const);
    const to = !set.now;
    if (to) all.add(who.id);
    else all.delete(who.id);
    const now = Date.now();
    set.begins(to, now).over(now);
    this.say(`${who.name} ${to ? name : `un${name}`} the account`);
  }
  opensAll(): void {
    for (const who of this.people)
      for (const [set, all] of [
        [who.frozen, this.at.identity.frozen],
        [who.locked, this.at.identity.locked],
      ] as const) {
        all.delete(who.id);
        if (set.now) set.begins(false, Date.now()).over(Date.now());
      }
  }

  // ---- a bill for a day that comes
  async bills(who: Somebody, cents: bigint): Promise<void> {
    const due = new Date((Math.floor(Date.now() / DAY_MS) + this.dice.whole(2, 200)) * DAY_MS).toISOString();
    const bill: Dated = {
      id: randomUUID(),
      name: `Rent ${who.bills.length} of ${who.name}`,
      owner: who,
      cents,
      due,
      took: null,
      isOff: false,
      stage: null,
      wantsOff: false,
    };
    who.bills.push(bill);
    await this.tellsBill(bill, 'reserve');
  }
  async tellsBill(bill: Dated, action: 'reserve' | 'cancel'): Promise<void> {
    if (action === 'cancel') bill.wantsOff = true;
    const isFirst = !bill.isAsked;
    bill.isAsked = true;
    const said = await this.app(bill.owner, 'payYourself.bill', {
      action,
      id: bill.id,
      name: bill.name,
      amount: dollars(bill.cents),
      dueAt: bill.due,
    });
    const stage = at(said?.data, 'stage');
    if (typeof stage === 'string') this.hearsStage(bill, stage);
    else if (Story.took(said) === false && isFirst) bill.stage = 'refused';
  }
  /** What the bank says of the bill now. What was paid stays paid, and what was called off never goes. */
  hearsStage(bill: Dated, stage: string): void {
    const before = bill.stage;
    bill.took = true;
    if (before === 'paid' && stage !== 'paid') this.wrong('4 as it is', `${bill.name} was paid and is now ${stage}`, bill.id);
    if (before === 'cancelled' && stage !== 'cancelled')
      this.wrong('4 as it is', `${bill.name} was called off and is now ${stage}`, bill.id);
    bill.stage = stage;
    bill.isOff ||= stage === 'cancelled';
  }

  // ---- at the till
  async opensTill(seller: Somebody, cents: bigint): Promise<void> {
    const till: Till = {
      id: randomUUID(),
      shop: `Shop ${this.seed} ${this.tills.length}`,
      seller,
      cents,
      took: null,
      payers: [],
      said: null,
    };
    this.tills.push(till);
    await this.reopens(till);
  }
  async reopens(till: Till): Promise<void> {
    till.took = Story.took(await this.app(till.seller, 'cards.openBill', this.face(till)));
  }
  private readonly face = (till: Till) => ({ id: till.id, shop: till.shop, category: '5812', minor: till.cents.toString() });
  async paysTill(till: Till, card: Card): Promise<void> {
    till.payers.push({ who: card.owner, card });
    const said = await this.app(card.owner, 'cards.payBill', { ...this.face(till), cardId: card.id });
    if (said?.status === 200) this.readsTill(till, card.owner, said.data);
  }
  readsTill(till: Till, who: Somebody, data: unknown): void {
    const [state, card, mine] = [at(data, 'state'), at(data, 'cardId'), at(data, 'mine')];
    const own = typeof card === 'string' ? this.cardOf(card)?.owner : undefined;
    if (typeof card === 'string' && own !== who)
      this.wrong('5 private', `${who.name} reads the card of ${own?.name ?? 'somebody'} in ${till.shop}`);
    if (mine === true && !till.payers.some((one) => one.who === who))
      this.wrong('4 as it is', `${till.shop} is called ${who.name}'s, who never paid there`);
    if (typeof state === 'string') till.said = state;
  }
  purchasesAt(till: Till): readonly Purchase[] {
    return [...this.purchases.values()].filter((one) => one.heard.some((other) => other.notice.shop?.name === till.shop));
  }

  // ---- in a shop
  async asks(card: Card, cents: bigint, fault: string | null): Promise<void> {
    const id = `buy-${this.seed}-${this.visits.length}`;
    const shop = { name: `Store ${this.visits.length}`, category: '5411', country: 'US', online: this.dice.chance(0.5) };
    const purchase = this.purchases.get(id) ?? new Purchase(id, card.id);
    this.purchases.set(id, purchase);
    const visit: Visit = {
      purchase,
      card,
      cents,
      yes: null,
      open: null,
      sent: [],
      taken: 0n,
      back: 0n,
      disputed: 0n,
      released: 0n,
      isOver: false,
    };
    this.visits.push(visit);
    if (fault !== null) {
      this.say(`(the issuer will be "${fault}" for ${id})`);
      await this.at.tellIssuer({ id, fault });
    }
    await this.sends(visit, { id, is: 'ask', card: card.id, minor: cents.toString(), currency: 'USD', shop });
  }
  async follows(visit: Visit, is: Notice['is'], { cents, last }: { readonly cents: bigint; readonly last?: boolean }): Promise<void> {
    const { id, card } = visit.purchase;
    await this.sends(visit, {
      id: `${is}-${visit.sent.length}-${id}`,
      is,
      card,
      minor: cents.toString(),
      currency: 'USD',
      ask: id,
      ...(last === undefined ? {} : { last }),
    });
  }
  /** Sends what a shop has to say, or says it again word for word. */
  async sends(visit: Visit, what: ShopNotice | null = visit.open): Promise<void> {
    if (what === null) return;
    if (visit.open === null) visit.sent.push(what);
    visit.open = what;
    const notice = what;
    const said = await this.at.shop(notice);
    this.say(`the shop sends ${this.words(notice)}: ${said === null ? 'no answer' : `${said.status} ${said.text.slice(0, 80)}`}`);
    if (said === null || said.status >= 500) return;
    // The answer to an earlier one says nothing about what the shop has sent since.
    if (visit.open === notice) visit.open = null;
    const isIn = said.status === 200;
    const cents = BigInt(notice.minor);
    if (notice.is === 'ask') {
      visit.yes = isIn && at(parsed(said.text), 'approved') === true;
      visit.isOver = !visit.yes;
      return;
    }
    // Each of these is something that a shop may do. The bank has to take it, or the money stays wrong for good.
    if (!isIn) return this.wrong('6 settles', `the bank refuses ${this.words(notice)}`, notice.id);
    if (notice.is === 'cleared') {
      visit.taken += cents;
      visit.isClear = notice.last === true;
    }
    if (notice.is === 'released') visit.released += cents;
    if (notice.is === 'refund') visit.back += cents;
    if (notice.is === 'dispute') visit.disputed = cents;
    if (notice.is === 'won' || notice.is === 'lost') visit.isOver = true;
  }
  /** The next thing that can happen to this purchase, by the dice. */
  async goesOn(visit: Visit): Promise<void> {
    const { dice } = this;
    if (visit.open !== null) return this.sends(visit);
    if (visit.isOver || visit.yes !== true) return;
    const left = visit.cents - visit.taken - visit.released;
    const some = (most: bigint): bigint => (most <= 1n || dice.chance(0.4) ? most : (most * BigInt(dice.whole(10, 90))) / 100n || 1n);
    if (!visit.isClear && left > 0n) {
      const how = dice.byWeight(
        [
          ['all', 5],
          ['part', 5],
          ['tip', 2],
          ['release', 2],
        ] as const,
        ([, weight]) => weight,
      )[0];
      if (how === 'all') return this.follows(visit, 'cleared', { cents: left, last: true });
      if (how === 'part') {
        const now = some(left);
        return this.follows(visit, 'cleared', { cents: now, last: now === left || dice.chance(0.4) });
      }
      if (how === 'tip') return this.follows(visit, 'cleared', { cents: left + some(left / 5n + 1n), last: true });
      return this.follows(visit, 'released', { cents: some(left) });
    }
    const kept = visit.taken - visit.back;
    if (kept <= 0n) return void (visit.isOver = true);
    if (visit.disputed > 0n) return this.follows(visit, dice.one(['won', 'lost'] as const), { cents: visit.disputed });
    // They can only ask back what they paid themselves, and that is less where the programme paid some of it.
    const [stands, ...others] = visit.purchase.stands();
    if (dice.chance(0.25) && visit.back === 0n && others.length === 0 && stands !== undefined && stands.paid > 0n)
      return this.follows(visit, 'dispute', { cents: stands.paid });
    return this.follows(visit, 'refund', { cents: some(kept) });
  }

  // ---- what goes wrong
  cut(): Cut {
    const { dice } = this;
    const where = dice.one(['commit', 'commit', 'database'] as const);
    return {
      at: where,
      nth: where === 'commit' ? dice.whole(1, 4) : dice.whole(1, 40),
      side: dice.one(['before', 'after'] as const),
      what: dice.chance(0.5) ? 'service' : 'line',
    };
  }
  plans(cut: Cut): void {
    this.at.bank.plan(cut);
    this.say(`(the ${cut.what} goes at ${cut.at} ${cut.nth}, ${cut.side})`);
  }
  async starts(): Promise<void> {
    if (!this.at.bank.on) {
      await this.at.bank.start();
      this.say(`the bank starts, ${this.at.bank.starts}`);
    }
    if (!this.at.issues) {
      await this.at.startIssuer();
      this.say('the issuer starts');
    }
  }
  async keeps(): Promise<void> {
    const why = await this.at.keeps();
    this.say(`the beta's loop looks: ${why ?? 'all is there'}`);
    if (why !== null && this.calm && this.at.bank.on) await pause(200);
  }

  // ---- the look
  /** All that somebody can have free now, by what came and went. */
  free(who: Somebody): Set<bigint> {
    let ways = new Set([0n]);
    const adds = (values: readonly bigint[]): void => {
      const all = new Set(values);
      if (all.size === 1 && all.has(0n)) return;
      ways = new Set([...ways].flatMap((sum) => [...all].map((one) => sum + one)));
    };
    const maybe = (took: boolean | null, cents: bigint): readonly bigint[] => (took === null ? [0n, cents] : took ? [cents] : [0n]);
    for (const one of who.funds) adds(maybe(one.took, one.cents));
    for (const one of who.spends) adds(maybe(one.took, -one.cents));
    for (const bill of who.bills) adds(Story.outOf(bill).map((is) => (is ? -bill.cents : 0n)));
    for (const purchase of this.purchases.values())
      if (this.cardOf(purchase.card)?.owner === who) adds(purchase.stands().map(({ held, paid }) => -held - paid));
    return ways;
  }
  held(who: Somebody): Set<bigint> {
    let ways = new Set([0n]);
    for (const purchase of this.purchases.values())
      if (this.cardOf(purchase.card)?.owner === who) {
        const all = new Set(purchase.stands().map((one) => one.held));
        ways = new Set([...ways].flatMap((sum) => [...all].map((one) => sum + one)));
      }
    return ways;
  }
  /** Whether the money of this bill has left free Spending: yes, no, or either. */
  static outOf(bill: Dated): readonly boolean[] {
    switch (bill.stage) {
      case 'paid':
        return [true];
      case 'cancelled':
      case 'refused':
        return [false];
      case 'reserved':
      case 'checking':
        return bill.wantsOff ? [true, false] : [true];
      default:
        return [true, false];
    }
  }
}
export { centsOf, dollars, least, pause, DAY_MS, USD };
