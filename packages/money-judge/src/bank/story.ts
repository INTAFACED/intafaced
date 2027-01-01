import { randomUUID } from 'node:crypto';
import type { Dice } from '@intafaced/pretend-chain';
import { z } from 'zod';
import type { Cut } from '../power.js';
import { isRecord } from '@intafaced/contracts/guards';
import { A_DAY, BILLS_A_DAY, costs, fewest, GONE, leftToday, most, outOf, OVER_THE_DAY, setAsideToday } from './allowance.js';
import {
  Card,
  centsOf,
  dollars,
  Somebody,
  type Dated,
  type Moved,
  type Passed,
  type Payee,
  type Shown,
  type Status,
  type Till,
  type Visit,
  type Wire,
} from './people.js';
import { Purchase, type Heard } from './purchase.js';
import type { Paid } from './wallets.js';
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
  /** In any 24 hours no more leaves than that has room for, whichever way it goes, and nobody is turned away while there was room. */
  | '7 a day'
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
const ORDERS_SHOWN = 200;
/** Nothing of a transfer goes any more. */
const OVER: readonly (string | null)[] = ['cancelled', 'refused', 'returned', 'stopped'];
const DAY_MS = 86_400_000;
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);
/** Those whom the test bank knows: one gets everything, one sends it back after days, and one never gets it. */
const ACCOUNTS = [
  ['us', { country: 'US', bank: '000000000', account: '0000000001', name: 'Test Apartment' }],
  ['returned', { country: 'GB', bank: '000000', account: '00000002', name: 'Test Return' }],
  ['stopped', { country: 'US', bank: '000000000', account: '0000000002', name: 'Test Stop' }],
] as const;
const DECIDED = z.object({ approved: z.boolean() });

export class Story implements Listens {
  readonly log: string[] = [];
  readonly wrongs: Wrong[] = [];
  readonly people: readonly Somebody[];
  readonly purchases = new Map<string, Purchase>();
  readonly visits: Visit[] = [];
  readonly tills: Till[] = [];
  step = 0;
  /** When each night was over. Whatever was asked for before it is more than a day old. */
  readonly nights: number[] = [];
  /** The bank makes some of what they have by itself, like the next month of a bill. Whoever plays that looks it up here before something is called a stranger's. */
  meets: (() => Promise<unknown>) | null = null;
  /** When last something was lost between the bank and svc-money. What was counted then and never left stays counted for its day: too much, never too little. */
  rough = 0;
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
  /** Answers to somebody while nothing else was asked at all. */
  private readonly alone = new WeakSet<Answer>();
  private readonly told = new Set<string>();
  private asking = 0;
  private readonly cards = new Map<string, Card>();
  private readonly byCard = new Map<string, readonly Purchase[]>();
  private town: BankTown | null = null;

  constructor(
    readonly seed: number,
    readonly dice: Dice,
    people?: readonly Somebody[],
  ) {
    this.people =
      people ?? ['ada', 'ben', 'cleo'].map((name, i) => new Somebody(randomUUID(), name, `0x${String(seed).padStart(38, '0')}${i}a`));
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
    return this.cards.get(id);
  }
  /** What was bought with somebody's cards. */
  boughtBy(who: Somebody): readonly Purchase[] {
    return who.cards.flatMap((card) => this.byCard.get(card.id) ?? []);
  }
  /** This purchase, which begins now if nobody has heard of it yet. */
  private purchase(id: string, card: string): Purchase {
    const known = this.purchases.get(id);
    if (known !== undefined) return known;
    const one = new Purchase(id, card);
    this.purchases.set(id, one);
    this.byCard.set(card, [...(this.byCard.get(card) ?? []), one]);
    return one;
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
  isDayHeard(): boolean {
    if (this.calm || this.isScene || !this.dice.chance(0.04)) return true;
    this.rough = Date.now();
    return false;
  }
  sent(notice: Notice): (said: Said | null) => void {
    const id = notice.is === 'ask' || typeof notice.ask !== 'string' ? notice.id : notice.ask;
    const purchase = this.purchase(id, notice.card);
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
  async app(who: Somebody, path: string, input: Readonly<Record<string, unknown>>): Promise<Answer | null> {
    const number = ++this.calls;
    const isFirst = ++this.asking === 1 && this.flying === 0;
    const { heard } = this;
    const began = Date.now();
    const said = await this.at.app(who.id, path, input);
    this.asking--;
    if (said !== null && isFirst && this.calls === number && this.flying === 0 && this.heard === heard) this.alone.add(said);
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
  static took(said: Answer | null): boolean | null {
    if (said === null) return null;
    if (said.status === 200) return true;
    return said.status >= 500 || /unavailable|outcome|unclear|pending/.test(said.code ?? '') ? null : false;
  }
  /** Once a call was left without an answer, a later no says nothing about that one. And what is there stays there, whatever another call heard. */
  private static settles(one: { took: boolean | null }, said: boolean | null, isFirst: boolean): void {
    if (said === true || (said === false && isFirst && one.took === null)) one.took = said;
  }
  /** The same of money that came or went, and since when it is known. */
  private moves(one: Moved, said: Answer | null, isFirst: boolean): void {
    const before = one.took;
    // Turned away before, and asked again without an answer: it can have gone through this time.
    if (said === null && before === false) one.took = null;
    // Whoever has too little left by the evening, or has used up their day, hears that for good when nothing is under way any more. If it did go, their
    // balance says so tonight.
    const isTooLate = this.calm && !isFirst && ['bank.partner_insufficient_funds', OVER_THE_DAY].includes(said?.code ?? '');
    Story.settles(one, Story.took(said), isFirst || isTooLate);
    // One that was turned away first and taken after a night left on the day it was taken.
    if (one.took === true && before !== true) one.known = Date.now();
    else if (one.took !== null) one.known ??= Date.now();
  }
  /** Turned away for the day, although by everything that happened there was still room for it. */
  private hasRoom(who: Somebody, said: Answer | null, { cents, one, isBill }: { cents: bigint; one: object; isBill: boolean }): void {
    if (said?.code !== OVER_THE_DAY || !this.alone.has(said)) return;
    if (this.at.wallets !== null && this.rough > (this.nights.at(-1) ?? 0)) return;
    const [used, limit] = isBill ? [most(setAsideToday(this, who, one)), BILLS_A_DAY] : [most(leftToday(this, who, one)), A_DAY];
    if (used + cents <= limit)
      this.wrong(
        '7 a day',
        `${who.name} may not send ${dollars(cents)} today, and only ${dollars(used)} can have gone`,
        `room ${who.name}`,
      );
  }
  /** Out of their wallet, in one part of the app or the other. */
  async pays(who: Somebody, cents: bigint, again?: Paid): Promise<void> {
    const { wallets } = this.at;
    if (wallets === null) return;
    const to = this.dice.one(this.people.filter((one) => one !== who));
    const one = again ?? wallets.meant(who, to, { room: this.dice.one(wallets.rooms), cents });
    if (again === undefined) who.pays.push(one);
    const from = Date.now();
    // Nobody asks for one again whose own time is over: no answer to that says what became of it, and the book of whoever counts does.
    if (again !== undefined && wallets.isOver(one, this.nights.at(-1))) {
      one.took ??= await wallets.counts(who, one);
      if (one.took !== null) one.known ??= from;
      return;
    }
    const { took, code } = await wallets.pays(who, one);
    this.calls++;
    this.say(`${who.name} pays ${dollars(one.cents)} out of their wallet in ${one.room}${again === undefined ? '' : ', again'}: ${code}`);
    const before = one.took;
    if (before === true && took === false) this.wrong('4 as it is', `${dollars(one.cents)} was promised, and then ${code}`, one.key);
    if (took === true && before !== true && who.frozen.between(from, Date.now()).every(Boolean))
      this.wrong('3 shut', `${who.name} paid ${dollars(one.cents)} out of their wallet while everything was frozen`, one.key);
    Story.settles(one, took, again === undefined);
    // A later no says nothing about the call that got no answer. The book of whoever counts does.
    if (one.took === null && took === false) {
      one.took = await wallets.counts(who, one);
      if (one.took === true) this.wrong('4 as it is', `${dollars(one.cents)} was promised, and then ${code}`, one.key);
    }
    if (one.took === true && before !== true) one.known = Date.now();
    else if (one.took !== null) one.known ??= Date.now();
  }
  /** What they were told of each payment out of their wallet, against the book of whoever counts. */
  async counted(who: Somebody): Promise<void> {
    const { wallets } = this.at;
    if (wallets === null) return;
    for (const one of who.pays) {
      let is: boolean | null = null;
      await this.stays(`${one.key} can’t be read`, async () => (is = await wallets.counts(who, one)) !== null, 8_000);
      if (is !== null && one.took !== null && is !== one.took)
        this.wrong(
          '4 as it is',
          `${dollars(one.cents)} out of the wallet of ${who.name} was ${one.took ? 'promised' : 'refused'}, and the book of it says the opposite`,
          `book ${one.key}`,
        );
    }
  }
  async funds(who: Somebody, cents: bigint, again?: Moved): Promise<void> {
    const one: Moved = again ?? { key: `fund-${randomUUID()}`, cents, took: null, asked: Date.now(), known: null };
    if (again === undefined) who.funds.push(one);
    const said = await this.app(who, 'testPartner.fund', { fundId: one.key, assetId: USD, amount: dollars(one.cents) });
    this.moves(one, said, again === undefined);
  }
  async spends(who: Somebody, cents: bigint, again?: Moved): Promise<void> {
    const one: Moved = again ?? { key: `spend-${randomUUID()}`, cents, took: null, asked: Date.now(), known: null };
    if (again === undefined) who.spends.push(one);
    const kind = this.dice.one(['payment', 'payout'] as const);
    const from = Date.now();
    const said = await this.app(who, 'testPartner.spend', {
      spendId: one.key,
      assetId: USD,
      amount: dollars(one.cents),
      kind: one.kind ?? kind,
    });
    one.kind ??= kind;
    if (Story.took(said) === true && again === undefined && who.isShut(from, Date.now()))
      this.wrong('3 shut', `${who.name} sent ${dollars(cents)} while the account was shut`, one.key);
    this.hasRoom(who, said, { cents: one.cents, one, isBill: false });
    this.moves(one, said, again === undefined);
  }

  // ---- from one person at the bank to another
  async findsSpace(who: Somebody): Promise<void> {
    const said = await this.at.app(who.id, 'spaces.list', { limit: 50, reads: true });
    const rows = Array.isArray(said?.data) ? said.data : at(said?.data, 'spaces');
    const own = Array.isArray(rows) ? rows.filter(isRecord).find((row) => (row['assetId'] ?? USD) === USD) : undefined;
    const id = own?.['id'] ?? own?.['spaceId'];
    if (typeof id === 'string') who.space = id;
    else this.say(`${who.name} has no Spending: ${JSON.stringify(said?.data ?? said?.code)?.slice(0, 200)}`);
  }
  async passes(who: Somebody, to: Somebody, { cents, again }: { cents: bigint; again?: Passed }): Promise<void> {
    if (who.space === null) return;
    const one: Passed = again ?? { key: randomUUID(), cents, took: null, asked: Date.now(), known: null, to };
    if (again === undefined) who.sends.push(one);
    if (again === undefined) to.gets.push(one);
    const from = Date.now();
    const said = await this.app(who, 'transfers.toUser', {
      transferId: one.key,
      fromSpaceId: who.space,
      toUserId: one.to.id,
      amount: dollars(one.cents),
    });
    if (Story.took(said) === true && again === undefined && who.isShut(from, Date.now()))
      this.wrong('3 shut', `${who.name} sent ${one.to.name} ${dollars(one.cents)} while the account was shut`, one.key);
    this.hasRoom(who, said, { cents: one.cents, one, isBill: false });
    this.moves(one, said, again === undefined);
  }

  // ---- by bank transfer to somebody outside
  async saves(who: Somebody, whose?: (typeof ACCOUNTS)[number][0]): Promise<void> {
    const others = ACCOUNTS.filter(([kind]) => !who.payees.some((one) => one.token === kind)).concat(
      who.payees.length > 0 ? [] : [ACCOUNTS[0]],
    );
    const [token, account] = this.dice.one(whose === undefined ? others : ACCOUNTS.filter(([kind]) => kind === whose));
    const said = await this.app(who, 'bankPay.save', { id: randomUUID(), ...account });
    const id = at(said?.data, 'id');
    if (typeof id !== 'string' || who.payees.some((one) => one.id === id)) return;
    who.payees.push({ id, token, currency: account.country === 'GB' ? 'GBP' : 'USD' });
  }
  /** What it costs, and what the bank says that today still has room for. */
  async wires(who: Somebody, payee: Payee, { minor, ahead, isNamed }: { minor: bigint; ahead: number; isNamed: boolean }): Promise<void> {
    const quote = await this.at.app(who.id, 'bankPay.quote', { payee: payee.id, minor: minor.toString(), reads: true });
    const debit = at(quote?.data, 'debit');
    if (typeof debit !== 'string') return;
    const now = Date.now();
    const label = isNamed ? `Bill ${who.wires.length} of ${who.name}` : null;
    const wire: Wire = {
      id: randomUUID(),
      name: label ?? `the transfer ${who.wires.length} of ${who.name}`,
      owner: who,
      payee,
      minor,
      cents: BigInt(debit),
      label,
      firstMs: now + ahead,
      isNow: ahead <= DAY_MS - 60_000,
      asked: now,
      stage: null,
      wasOut: null,
      wasGone: null,
      wantsOff: false,
      flying: 0,
    };
    who.wires.push(wire);
    await this.tellsWire(wire, true);
  }
  async tellsWire(wire: Wire, isFirst = false, previousPayment?: string): Promise<void> {
    const { owner } = wire;
    const from = Date.now();
    wire.flying++;
    const said = await this.app(owner, 'bankPay.schedule', {
      id: wire.id,
      payee: wire.payee.id,
      minor: wire.minor.toString(),
      currency: wire.payee.currency,
      debit: wire.cents.toString(),
      fee: '0',
      firstMs: String(wire.firstMs),
      times: '1',
      cadence: 'once',
      source: wire.label === null ? 'new' : 'bill',
      ...(wire.label === null ? {} : { billLabel: wire.label }),
      ...(previousPayment === undefined ? {} : { previousPayment }),
    });
    wire.flying--;
    const stage = at(said?.data, 'stage');
    if (isFirst && typeof stage === 'string' && stage !== 'waiting' && owner.isShut(from, Date.now()))
      this.wrong('3 shut', `${wire.name} is ${stage}, asked for while the account was shut`, wire.id);
    this.hasRoom(owner, said, { cents: wire.cents, one: wire, isBill: !wire.isNow });
    if (typeof stage === 'string') this.hearsWire(wire, stage);
    // It can be written down and turned away for the day afterwards. Then it is off, and the list says so.
    else if (isFirst && Story.took(said) === false) wire.stage = 'refused';
  }
  /** Exactly the same again within a minute, maybe on two devices at once. It goes only for whoever says that they mean another one, and once for each yes. */
  async sameAgain(who: Somebody): Promise<void> {
    const old = who.wires.at(-1);
    if (old === undefined || Date.now() - old.asked > 40_000 || Math.abs(old.firstMs - Date.now()) > 40_000) return;
    const { payee, minor, cents } = old;
    const next = (): Wire => {
      const now = Date.now();
      const name = `the transfer ${who.wires.length} of ${who.name}`;
      const off = { stage: null, wasOut: null, wasGone: null, wantsOff: false, flying: 0 };
      const wire: Wire = {
        id: randomUUID(),
        name,
        owner: who,
        payee,
        minor,
        cents,
        label: null,
        firstMs: now,
        isNow: true,
        asked: now,
        ...off,
      };
      who.wires.push(wire);
      return wire;
    };
    const says = this.dice.chance(0.6) ? old.id : undefined;
    const all = Array.from({ length: this.dice.chance(0.5) ? 2 : 1 }, next);
    this.say(`${who.name} sends the same as ${old.name} again${says === undefined ? '' : ', and means another one'}`);
    await Promise.all(all.map((one) => this.tellsWire(one, true, says)));
    const [stands, went] = [[old], all].map((some) => some.filter((one) => one.stage !== null && !OVER.includes(one.stage)).length);
    if ((stands ?? 0) > 0 && (went ?? 0) > (says === undefined ? 0 : 1))
      this.wrong(
        '2 once',
        `${who.name} got ${went} more of ${old.name}${says === undefined ? ', and nobody asked them' : ' for one yes'}`,
        old.id,
      );
  }
  async stopsWire(wire: Wire): Promise<void> {
    wire.wantsOff = true;
    await this.hearsWires(wire.owner, await this.app(wire.owner, 'bankPay.cancel', { id: wire.id }));
  }
  async listsWires(who: Somebody): Promise<void> {
    if (who.wires.length === 0) return;
    const { heard } = this;
    const isQuiet = who.wires.every((one) => one.flying === 0);
    const said = await this.at.app(who.id, 'bankPay.orders', { reads: true });
    await this.hearsWires(who, said);
    if (said?.status !== 200 || !isQuiet || this.heard !== heard) return;
    const rows = Array.isArray(said.data) ? said.data.filter(isRecord).map((row) => row['id']) : [];
    // It shows the newest ones and no more. One that isn't there can be older then.
    if (rows.length >= ORDERS_SHOWN) return;
    for (const wire of who.wires)
      if (wire.flying === 0 && !rows.includes(wire.id)) {
        if (wire.wasOut !== null) this.wrong('4 as it is', `${wire.name} was there, and the list doesn't know it any more`, wire.id);
        wire.stage = 'refused';
      }
  }
  private async hearsWires(who: Somebody, said: Answer | null): Promise<void> {
    const rows = Array.isArray(said?.data) ? said.data.filter(isRecord) : [];
    if (rows.some((row) => !who.wires.some((one) => one.id === row['id']))) await this.meets?.();
    for (const row of rows) {
      const wire = who.wires.find((one) => one.id === row['id']);
      if (wire === undefined) this.wrong('5 private', `${who.name} reads a transfer that isn't theirs`, String(row['id']));
      else if (typeof row['stage'] === 'string') this.hearsWire(wire, row['stage']);
      if (wire?.sale !== undefined) [wire.backCents, wire.ours] = [BigInt(String(row['backCents'] ?? 0)), BigInt(String(row['ours'] ?? 0))];
      if (wire !== undefined && (row['debit'] !== wire.cents.toString() || row['minor'] !== wire.minor.toString()))
        this.wrong('4 as it is', `${wire.name} is shown as ${String(row['debit'])} for ${String(row['minor'])}`, `figures ${wire.id}`);
    }
  }
  hearsWire(wire: Wire, stage: string): void {
    const before = wire.stage;
    if (stage !== before) this.say(`${wire.name} (${dollars(wire.cents)}) is ${stage}`);
    const isOver = ['cancelled', 'returned', 'stopped'].includes(before ?? '');
    if (isOver && stage !== before) this.wrong('4 as it is', `${wire.name} was ${before} and is now ${stage}`, wire.id);
    if (GONE.includes(before) && (stage === 'cancelled' || stage === 'reserved' || stage === 'waiting') && before !== 'submitting')
      this.wrong('4 as it is', `${wire.name} was ${before} and is now ${stage}`, wire.id);
    if (stage === 'review') this.wrong('6 settles', `${wire.name} waits for somebody to look at it`, wire.id);
    wire.stage = stage;
    if (outOf(wire).every(Boolean)) wire.wasOut ??= Date.now();
    if (GONE.includes(stage)) wire.wasGone ??= Date.now();
  }
  async issues(who: Somebody, again?: Card, limit = BigInt(this.dice.one([2_000, 5_000, 20_000, 60_000]))): Promise<void> {
    const card = again ?? new Card(randomUUID(), who, limit);
    if (again === undefined) who.cards.push(card);
    this.cards.set(card.id, card);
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
    this.notes(who, now);
    this.say(`${who.name} ${to ? name : `un${name}`} the account`);
  }
  /** The bank reads since when and until when an account was shut. */
  private notes(who: Somebody, now: number): void {
    const { frozen, locked, times } = this.at.identity;
    const all = times.get(who.id) ?? [];
    times.set(who.id, all);
    const last = all.at(-1);
    const isShut = frozen.has(who.id) || locked.has(who.id);
    if (isShut && (last === undefined || last.until !== null)) all.push({ since: Math.max(now, last?.until ?? 0), until: null });
    if (!isShut && last?.until === null) last.until = now;
  }
  opensAll(): void {
    for (const who of this.people)
      for (const [set, all] of [
        [who.frozen, this.at.identity.frozen],
        [who.locked, this.at.identity.locked],
      ] as const) {
        all.delete(who.id);
        if (set.now) set.begins(false, Date.now()).over(Date.now());
        this.notes(who, Date.now());
      }
  }

  // ---- a bill for a day that comes
  async bills(who: Somebody, cents: bigint, inDays = this.dice.whole(2, 200)): Promise<void> {
    const due = new Date((Math.floor(Date.now() / DAY_MS) + inDays) * DAY_MS).toISOString();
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
      asked: Date.now(),
      wasOut: null,
      wasGone: null,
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
    this.hasRoom(bill.owner, said, { cents: bill.cents, one: bill, isBill: true });
    if (typeof stage === 'string') this.hearsStage(bill, stage);
    else if (Story.took(said) === false && isFirst) bill.stage = 'refused';
  }
  /** A bank gives a bill back by itself once its day is long over, and only its list says so. */
  async listsBills(who: Somebody): Promise<void> {
    if (who.bills.length === 0 && who.wires.length === 0) return;
    const said = await this.at.app(who.id, 'payYourself.summary', { reads: true });
    const rows = at(said?.data, 'bills');
    const all = Array.isArray(rows) ? rows.filter(isRecord) : [];
    if (all.some((row) => ![...who.bills, ...who.wires].some(({ id }) => id === row['id']))) await this.meets?.();
    for (const row of all) {
      const bill = who.bills.find((one) => one.id === row['id']);
      if (bill !== undefined && typeof row['stage'] === 'string') this.hearsStage(bill, row['stage']);
      const one = bill ?? who.wires.find(({ id }) => id === row['id']);
      if (one === undefined) this.wrong('5 private', `${who.name} reads a bill that isn't theirs`, String(row['id']));
      else one.shown = Story.waits(row);
    }
  }
  private static waits({ name, amount, dueAt, pause }: Readonly<Record<string, unknown>>): Shown | null {
    const isDone = typeof pause === 'string' && /^\d+$/.test(pause);
    return isDone && typeof name === 'string' && typeof amount === 'string' && typeof dueAt === 'string'
      ? { name, amount, dueAt, pause }
      : null;
  }
  /** What was held by a freeze and found no money when they wanted it to go. */
  readonly lacks = new Set<Dated | Wire>();
  /** It still lay there while everything was shut. Now they look at it: it goes at once, or it comes back. */
  async reviews(one: Dated | Wire, action: 'resume' | 'release'): Promise<Answer | null> {
    const { shown, owner } = one;
    if (shown === null || shown === undefined) return null;
    const from = Date.now();
    const said = await this.app(owner, 'payYourself.bill', {
      action,
      id: one.id,
      ...shown,
      ...('payee' in one && action === 'resume' ? { account: one.payee.id } : {}),
    });
    if (action === 'release' && Story.took(said) !== false) one.wantsOff = true;
    if (action === 'resume' && Story.took(said) !== false) one.resumed = { asked: from, known: said?.status === 200 ? Date.now() : null };
    if (action === 'resume' && said?.code === 'bank.partner_insufficient_funds') this.lacks.add(one);
    if (action === 'resume' && said?.status === 200 && owner.isShut(from, Date.now()))
      this.wrong('3 shut', `${one.name} went when they looked at it, while the account was shut`, one.id);
    const stage = at(said?.data, 'stage');
    if ('due' in one && typeof stage === 'string') this.hearsStage(one, stage);
    if (said?.status === 200) one.shown = null;
    return said;
  }
  /** Somebody looks at it, or presses both on two devices at once. Only one of the two can have its way. */
  async looksAt(one: Dated | Wire): Promise<void> {
    const says = this.dice.one(['resume', 'resume', 'release', 'both', 'twice'] as const);
    if (says === 'resume' || says === 'release') return void (await this.reviews(one, says));
    const [first, second] = await Promise.all([this.reviews(one, 'resume'), this.reviews(one, says === 'both' ? 'release' : 'resume')]);
    if (says === 'both' && first?.status === 200 && second?.status === 200) this.wrong('2 once', `${one.name} goes and comes back`, one.id);
  }
  /** What the bank says of the bill now. What was paid stays paid, and what was called off never goes. */
  hearsStage(bill: Dated, stage: string): void {
    const before = bill.stage;
    bill.took = true;
    if (before === 'paid' && stage !== 'paid') this.wrong('4 as it is', `${bill.name} was paid and is now ${stage}`, bill.id);
    if (before === 'cancelled' && stage !== 'cancelled')
      this.wrong('4 as it is', `${bill.name} was called off and is now ${stage}`, bill.id);
    if (stage !== before) this.say(`${bill.name} (${dollars(bill.cents)}) is ${stage}`);
    bill.stage = stage;
    bill.isOff ||= stage === 'cancelled';
    if (stage === 'reserved' || stage === 'paid') bill.wasOut ??= Date.now();
    if (stage === 'paid') bill.wasGone ??= Date.now();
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
    const purchase = this.purchase(id, card.id);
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
      await this.at.issuer.tell({ id, fault });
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
    this.rough = Date.now();
    this.at.bank.plan(cut);
    this.say(`(the ${cut.what} goes at ${cut.at} ${cut.nth}, ${cut.side})`);
  }
  async starts(): Promise<void> {
    for (const station of this.at.wallets?.stations ?? [])
      if (!station.on) {
        await station.start();
        this.say(`${station.name} starts`);
      }
    if (!this.at.bank.on) {
      await this.at.bank.start();
      this.say(`the bank starts, ${this.at.bank.starts}`);
    }
    if (!this.at.issues) {
      await this.at.issuer.start();
      this.say('the issuer starts');
    }
    if (this.at.rail?.on === false) {
      await this.at.rail.start();
      this.say('the other bank starts');
    }
  }
  async keeps(): Promise<void> {
    const why = await this.at.keeps();
    this.say(`the beta's loop looks: ${why ?? 'all is there'}`);
    if (why !== null && this.calm && this.at.bank.on) await pause(200);
  }

  /** Asks until it is so. What never is stays wrong. It waits by real time: a night that goes by meanwhile, on the town's own clock, doesn't use it up. */
  readonly stays = async (what: string, is: () => Promise<boolean>, most = 12_000): Promise<boolean> => {
    for (const end = performance.now() + most; performance.now() < end; await pause(200)) if (await is()) return true;
    this.wrong('6 settles', `it stays that ${what}`, what.replace(/\d+/g, ''));
    return false;
  };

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
    for (const one of who.arrivals) adds(maybe(one.took, one.cents));
    for (const one of who.spends) adds(maybe(one.took, -one.cents));
    for (const one of who.sends) adds(maybe(one.took, -one.cents));
    for (const one of who.gets) adds(maybe(one.took, one.cents));
    for (const one of who.bills) adds(outOf(one).map((is) => (is ? -one.cents : 0n)));
    for (const one of who.homes) adds(maybe(one.took, -one.cents));
    for (const one of who.wires) if (one.from === undefined) adds(costs(one).map((cents) => -cents));
    for (const purchase of this.boughtBy(who)) adds(purchase.stands().map(({ held, paid }) => -held - paid));
    return ways;
  }
  held(who: Somebody): Set<bigint> {
    let ways = new Set([0n]);
    for (const purchase of this.boughtBy(who)) {
      const all = new Set(purchase.stands().map((one) => one.held));
      if (all.size > 1 || !all.has(0n)) ways = new Set([...ways].flatMap((sum) => [...all].map((one) => sum + one)));
    }
    return ways;
  }
}
export { centsOf, dollars, fewest, least, pause, DAY_MS, USD };
