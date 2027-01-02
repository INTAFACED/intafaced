import { MoneyUnanswered, type DayDoor, type Held, type MoneyDoor, type TakeAnswer, type TakeNo, type Whose } from './door.js';
import {
  ANY,
  billsOf,
  carried,
  countedOf,
  dayLeftOf,
  dayNow,
  leftIn,
  decide,
  goesBack,
  joined,
  NO_WAY,
  NOTHING_SAID,
  numberOf,
  promiseOf,
  purseOf,
  receiptOf,
  ripe,
  settledOf,
  takeElsewhere,
  unseenPurse,
  wardOf,
  withDay,
  type Announced,
  type Elsewhere,
  type Kept,
  type Most,
  type Numbered,
  type Said,
  type Seen,
  type When,
} from './rules.js';
import {
  carrySchema,
  givesBackSchema,
  takeSchema,
  type Carry,
  type MoneyPromise,
  type OpenPayments,
  type Purse,
  type Receipt,
  type Room,
  type Take,
  type Terms,
  type Ward,
  type WhatFor,
} from './schemas.js';
import { toInstant, toSeconds, toUnits } from './units.js';

const FINAL_AFTER = 64n;
const CHAIN = 84532;
/** What a payer signs, and the token checks. */
type Signed = Pick<Terms, 'amount' | 'to' | 'nonce' | 'validFrom' | 'diesAt' | 'beside'>;

interface Used {
  readonly block: bigint;
  readonly at: bigint;
  readonly moved: { readonly id: string; readonly from: string; readonly to: string; readonly units: bigint } | null;
}

/** What a shop said to go back. `isAway`: a newer one stands in its place. */
type Draft = Announced & { readonly userId: string; readonly wallet: string; readonly isAway: boolean };

/**
 * THE SAME ANSWERS WITHOUT A SERVICE, for the tests of a part of the app, with a small network of its own. A signature is somebody's word here: `pay` is
 * the network taking a payment that was signed. It refuses exactly what the token would.
 */
export class MemoryMoney {
  private readonly rows = new Map<string, Kept>();
  private readonly wallets = new Map<string, bigint>();
  /** Every payment number that the token took, and the transfer it made. Null: it was cancelled. */
  private readonly used = new Map<string, Used>();
  private readonly said = new Map<string, Said>();
  private readonly onSince = new Map<string, number>();
  /** Whose each wallet is, once something was promised from it. */
  private readonly owners = new Map<string, string>();
  /** What was carried and contradicts what stands here. */
  private readonly held = new Map<string, Held & { readonly wallet: string; readonly nonce: string; readonly diesAt: string }>();
  /** What each key was told for good. */
  private readonly refused = new Map<string, TakeNo>();
  /** What was said to go back, by its own number. */
  private readonly announced = new Map<string, Draft>();
  private readonly elsewhere = new Map<string, Elsewhere & { readonly userId: string }>();
  private block = 1_000n;
  private sent = 0;
  private made = 0;
  private sees = true;
  private readonly ice = new Set<string>();
  /** When each account was last frozen or thawed. */
  private readonly changed = new Map<string, number>();
  private identitySays = true;
  /** The next answers that get lost after the work was done. */
  losesAnswers = 0;

  constructor(
    private time: bigint = toSeconds('2026-12-31T12:00:00Z'),
    private readonly most: Most = ANY,
  ) {}

  // ---------------------------------------------------------------- the network

  /** A new wallet of somebody. */
  wallet(): string {
    return `0x${(0xa0_0000 + ++this.made).toString(16).padStart(40, '0')}`;
  }
  /** Whether the network can be seen. */
  see(sees: boolean): void {
    this.sees = sees;
  }
  /** Somebody freezes everything of theirs, or thaws it. */
  freeze(userId: string, frozen: boolean): void {
    this.ice[frozen ? 'add' : 'delete'](userId);
    this.changed.set(userId, this.ms);
  }
  /** Whether anybody can say who has frozen everything. */
  identity(says: boolean): void {
    this.identitySays = says;
  }
  get now(): string {
    return toInstant(this.time);
  }
  has(wallet: string): bigint {
    return this.wallets.get(wallet) ?? 0n;
  }
  give(wallet: string, amount: string): void {
    this.wallets.set(wallet, this.has(wallet) + toUnits(amount));
  }
  /** Blocks of two seconds. */
  pass(seconds: number): void {
    this.time += BigInt(seconds);
    this.block += BigInt(Math.max(1, Math.ceil(seconds / 2)));
    this.settle();
  }
  /** The token takes a signed payment, or says why not. What comes out of savings beside it arrives in the wallet in the same transaction. */
  pay(wallet: string, terms: Signed): 'paid' | 'used' | 'early' | 'late' | 'empty' {
    const [number, units] = [`${wallet} ${terms.nonce}`, toUnits(terms.amount)];
    this.pass(2);
    if (this.used.has(number)) return 'used';
    if (terms.validFrom !== null && this.time <= toSeconds(terms.validFrom)) return 'early';
    if (this.time >= toSeconds(terms.diesAt)) return 'late';
    const beside = terms.beside === undefined ? 0n : toUnits(terms.beside);
    if (this.has(wallet) + beside < units) return 'empty';
    this.wallets.set(wallet, this.has(wallet) + beside);
    this.move(wallet, terms.to, units);
    const id = `${CHAIN}:0x${(++this.sent).toString(16).padStart(64, '0')}:0`;
    this.used.set(number, { block: this.block, at: this.time, moved: { id, from: wallet, to: terms.to, units } });
    return 'paid';
  }
  /** The payer cancels a number at the token. */
  cancel(wallet: string, nonce: string): void {
    this.pass(2);
    const number = `${wallet} ${nonce}`;
    if (!this.used.has(number)) this.used.set(number, { block: this.block, at: this.time, moved: null });
  }
  /** The network takes back its newest blocks. What is final stays. */
  takeBack(blocks: number): void {
    const from = this.block - BigInt(Math.min(blocks, Number(FINAL_AFTER) - 1));
    for (const [number, { block, moved }] of [...this.used].reverse()) {
      if (block <= from) continue;
      this.used.delete(number);
      if (moved) this.move(moved.to, moved.from, moved.units);
    }
  }

  private move(from: string, to: string, units: bigint): void {
    this.wallets.set(from, this.has(from) - units);
    this.wallets.set(to, this.has(to) + units);
  }
  /** What the network shows for it now. */
  private look(one: Kept): Kept {
    const used = this.used.get(`${one.wallet} ${one.terms.nonce}`);
    const moved = used?.moved ?? null;
    if (!used || !moved) return { ...one, fact: null, instead: null };
    // A wallet can sign the same number for somebody else. To the same one it is this payment, and what moved was signed for it, whoever told us.
    const { id, to, units } = moved;
    if (to !== one.terms.to) return { ...one, fact: null, instead: { to, units, at: used.at } };
    return {
      ...one,
      signed: one.signed.includes(units) ? one.signed : [...one.signed, units],
      fact: { id, at: used.at, block: used.block, units },
      instead: null,
    };
  }
  /** What nothing can change any more is written down. */
  private settle(): void {
    const final = this.block - FINAL_AFTER;
    for (const [id, row] of this.rows) {
      if (row.end !== null) continue;
      const [one, used] = [this.look(row), this.used.get(`${row.wallet} ${row.terms.nonce}`)];
      if (used && used.block <= final) this.rows.set(id, { ...one, end: one.fact ? 'final' : 'stopped' });
      else if (!used && toSeconds(one.terms.diesAt) <= this.time - 2n * FINAL_AFTER) this.rows.set(id, { ...one, end: 'ran_out' });
    }
    for (const [id, { wallet, nonce, diesAt }] of this.held) {
      const used = this.used.get(`${wallet} ${nonce}`);
      if (used ? used.block <= final : toSeconds(diesAt) <= this.time - 2n * FINAL_AFTER) this.held.delete(id);
    }
  }

  // ---------------------------------------------------------------- the door

  private seen(wallet: string): Seen {
    if (!this.sees) throw new MoneyUnanswered('the network can’t be seen');
    return { has: this.has(wallet), block: this.block, time: this.time, now: this.time };
  }
  private answered<T>(answer: T): T {
    if (this.losesAnswers > 0) {
      this.losesAnswers--;
      throw new MoneyUnanswered('the answer got lost');
    }
    return answer;
  }
  private readonly at = (room: Room, key: string): Kept | undefined => {
    const row = this.rows.get(`${room} ${key}`);
    return row && this.look(row);
  };
  private readonly all = (): Kept[] => [...this.rows.values()].map((row) => this.look(row));
  private write(room: Room, row: Omit<Kept, 'room' | 'end' | 'fact' | 'instead' | 'letGo' | 'signed'>): void {
    this.rows.set(`${room} ${row.terms.key}`, {
      ...row,
      room,
      signed: [toUnits(row.terms.amount)],
      end: null,
      letGo: false,
      fact: null,
      instead: null,
    });
  }
  private add(room: Room, terms: Terms): void {
    const [row, units] = [this.rows.get(`${room} ${terms.key}`), toUnits(terms.amount)];
    if (row)
      this.rows.set(`${room} ${terms.key}`, {
        ...row,
        terms: units < toUnits(row.terms.amount) ? terms : row.terms,
        signed: [...row.signed, units],
      });
  }
  /** Nobody hears anything about a wallet of somebody else. */
  private readonly isTheirs = ({ userId, wallet }: Whose): boolean => (this.owners.get(wallet) ?? userId) === userId;

  private get ms(): number {
    return Number(this.time) * 1000;
  }
  private get when(): When {
    return { now: this.ms, most: this.most };
  }
  private readonly of = (userId: string): Kept[] => this.all().filter((one) => one.userId === userId);
  private beside(userId: string): Elsewhere[] {
    return [...this.elsewhere.values()].filter((one) => one.userId === userId);
  }
  /** What they have said, with a raise in it once it counts. */
  private saidBy(userId: string): Said {
    const said = this.said.get(userId) ?? NOTHING_SAID;
    if (said.next === null || !this.identitySays) return said;
    const now = ripe(said, this.ms, { now: this.ice.has(userId), changedAt: this.changed.get(userId) ?? null });
    this.said.set(userId, now);
    return now;
  }
  private day(userId: string) {
    const said = this.saidBy(userId);
    const numbers = new Map<string, Numbered>();
    for (const one of this.of(userId)) {
      const name = `${one.wallet} ${one.terms.nonce}`;
      const back = this.announcedNow(name);
      const isSure = back !== undefined && this.came(back.came)?.isSure === true;
      const its = { ...NO_WAY, back: isSure ? { ...back, diesAt: Number(back.diesAt) * 1000 } : null };
      // Whatever else stands under that number stays beside it.
      numbers.set(name, joined([numbers.get(name) ?? NO_WAY, numberOf(one, this.ms), its]));
    }
    return { said, numbers, counted: countedOf([...numbers.values()], this.beside(userId), this.ms), limit: dayNow(said, this.when) };
  }
  private allows(userId: string, wallet: string, nonces: readonly string[]) {
    const { said, numbers, limit } = this.day(userId);
    const under = new Map(nonces.map((nonce) => [nonce, numbers.get(`${wallet} ${nonce}`) ?? NO_WAY] as const));
    for (const nonce of nonces) numbers.delete(`${wallet} ${nonce}`);
    const counted = countedOf([...numbers.values()], this.beside(userId), this.ms);
    return { off: said.offSince !== null, onSince: this.onSince.get(userId) ?? null, day: limit, counted, under, now: this.ms };
  }
  /** What a payment that was signed with this number brought, and whether nothing can take that back. */
  private came({ from, nonce }: Announced['came']) {
    const used = this.used.get(`${from} ${nonce}`);
    return used?.moved ? { ...used.moved, isSure: used.block <= this.block - FINAL_AFTER } : null;
  }
  /** What was said to go back under a number, unless a newer one took its place. */
  private announcedNow(name: string): Draft | undefined {
    const one = this.announced.get(name);
    return one?.isAway ? undefined : one;
  }
  private readonly isAsked = ({ wallet, nonce }: Draft): boolean =>
    this.used.has(`${wallet} ${nonce}`) || this.all().some((it) => it.wallet === wallet && it.terms.nonce === nonce);
  /** What of an announcement went, or can still go. */
  private readonly backStill = ({ wallet, nonce, to, units, diesAt }: Announced & { readonly wallet: string }): bigint => {
    const used = this.used.get(`${wallet} ${nonce}`);
    if (used) return used.moved?.to === to ? used.moved.units : 0n;
    return this.time >= diesAt ? 0n : units;
  };
  private say(userId: string, change: (said: Said) => Said): void {
    this.said.set(userId, change(this.saidBy(userId)));
  }
  someone(): string {
    return `6f1c2b1e-5a0d-4b52-8f0b-${(0x0f3f_6b20_0000 + ++this.made).toString(16).padStart(12, '0')}`;
  }
  /** What somebody asks about their own wallet. */
  payer(userId: string) {
    const ward = (): Ward => wardOf(this.day(userId).said, this.day(userId).counted, this.when);
    const receipt = (one: Kept): Receipt =>
      receiptOf(
        one,
        this.all().filter((it) => it.room === one.room && it.terms.refunds === one.terms.key),
        this.time,
      );
    const open = (): OpenPayments => ({
      ward: ward(),
      open: this.of(userId)
        .filter((one) => one.end === null)
        .map(receipt),
      signed: [],
      sending: [],
    });
    return {
      receipts: async () => this.of(userId).reverse().map(receipt),
      whatFor: async (transaction: string): Promise<WhatFor> => {
        const its = this.all().filter((one) => one.fact?.id.split(':')[1] === transaction && (one.end === null || one.end === 'final'));
        const gave = this.all().filter((one) => its.some((by) => by.room === one.room && by.terms.refunds === one.terms.key));
        const [paid = [], refundOf = []] = [its, gave].map((all) => all.filter((one) => one.userId === userId).map(receipt));
        return { paid, refundOf };
      },
      open: async () => open(),
      off: async () => {
        this.say(userId, (said) => ({ ...said, offSince: said.offSince ?? this.now }));
        return open();
      },
      on: async () => {
        if (this.said.get(userId)?.offSince) this.onSince.set(userId, this.ms);
        this.say(userId, (said) => ({ ...said, offSince: null }));
        return ward();
      },
      day: async (day: string | null) => {
        this.say(userId, (said) => {
          const then = withDay(said, day === null ? null : toUnits(day), this.when);
          if (then.next === null || then.next === said.next) return then;
          if (!this.identitySays) throw new MoneyUnanswered('nobody can say whether everything is frozen');
          if (this.ice.has(userId)) throw new Error('money.frozen');
          return then;
        });
        return ward();
      },
    };
  }

  /** What whoever keeps Spending asks. */
  spending(): DayDoor {
    return {
      take: async ({ userId, key, amount, counts, happened }) => {
        const [before, units, { counted, limit: day }] = [this.elsewhere.get(key), toUnits(amount), this.day(userId)];
        if (before && (before.userId !== userId || before.units !== units)) throw new Error('money.key_used');
        if (before && before.back === before.units) throw new Error('money.over');
        const [all, limit] = counts === 'day' ? [counted, day] : [billsOf(this.beside(userId), this.ms), this.most.bills];
        const asking = { limit, counted: all, units, happened, now: this.ms };
        if (before) return this.answered(takeElsewhere({ ...asking, units: 0n, happened: true }));
        const said = takeElsewhere(asking);
        if (said.ok) this.elsewhere.set(key, { userId, counts, units, back: 0n, at: this.now });
        return this.answered(said);
      },
      read: async ({ userId }) => {
        const { said, counted } = this.day(userId);
        return this.answered({
          day: dayLeftOf(said, counted, this.when),
          bill: leftIn(this.most.bills, billsOf(this.beside(userId), this.ms), this.ms),
        });
      },
      back: async ({ userId, key, amount }) => {
        const back = toUnits(amount);
        const before = this.elsewhere.get(key) ?? { userId, counts: 'day', units: back, back: 0n, at: this.now };
        if (before.userId !== userId || back > before.units) throw new Error('money.key_used');
        if (back > before.back) this.elsewhere.set(key, { ...before, back });
        return this.answered(undefined);
      },
    };
  }

  /** What one part of the app can ask. */
  door(room: Room): MoneyDoor {
    return {
      take: async (given: Take): Promise<TakeAnswer> => {
        const { userId, wallet, takes } = takeSchema.parse(given);
        const all = this.all();
        if (!this.identitySays) throw new MoneyUnanswered('nobody can say whether everything is frozen');
        const frozen = this.ice.has(userId);
        const refunded = new Map(
          takes.flatMap(({ refunds }) => {
            const paid = refunds === null ? undefined : this.at(room, refunds);
            return refunds === null || !paid
              ? []
              : [[refunds, { paid, back: all.filter((one) => one.room === room && one.terms.refunds === refunds) }] as const];
          }),
        );
        const said = decide({
          room,
          userId,
          wallet,
          owner: this.owners.get(wallet) ?? null,
          held: [...this.held.values()].some((one) => one.wallet === wallet),
          frozen,
          refused: takes.flatMap(({ key }) => {
            const code = this.refused.get(`${room} ${key}`);
            return code === undefined ? [] : [{ key, code }];
          }),
          takes,
          open: all.filter((one) => one.wallet === wallet),
          known: takes.flatMap(({ key }) => this.at(room, key) ?? []),
          numbers: all.filter((one) => one.wallet === wallet),
          refunded,
          announced: new Map(
            takes.flatMap(({ nonce }) => {
              const one = this.announcedNow(`${wallet} ${nonce}`);
              return one
                ? [[nonce, { ...one, diesAt: Number(one.diesAt) * 1000, sure: this.came(one.came)?.isSure === true }] as const]
                : [];
            }),
          ),
          seen: this.seen(wallet),
          ward: this.allows(
            userId,
            wallet,
            takes.map(({ nonce }) => nonce),
          ),
        });
        const no = (code: TakeNo): TakeAnswer => {
          for (const { key } of takes) if (this.at(room, key) === undefined) this.refused.set(`${room} ${key}`, code);
          return this.answered({ ok: false, code });
        };
        if ('no' in said) return no(said.no);
        if (frozen) throw new MoneyUnanswered('they have frozen everything, so what was agreed to before waits');
        // The token took this number for something that was never promised here. It takes it for nothing else.
        if (said.fresh.some(({ nonce }) => this.used.has(`${wallet} ${nonce}`))) return no('money.number_used');
        for (const terms of said.lower) this.add(room, terms);
        for (const terms of said.fresh) this.write(room, { userId, wallet, terms, takenAt: this.now });
        if (said.fresh.length > 0) this.owners.set(wallet, userId);
        return this.answered({
          ok: true,
          promises: takes.flatMap(({ key }) => this.at(room, key) ?? []).map((one) => promiseOf(one, this.time)),
        });
      },
      carry: async (given: Carry): Promise<readonly Held[]> => {
        const held: Held[] = [];
        for (const { userId, wallet, signedAt, ...terms } of carrySchema.parse(given).rows) {
          const number = this.all().find((one) => one.wallet === wallet && one.terms.nonce === terms.nonce);
          const is = carried({ userId, wallet, terms }, { key: this.at(room, terms.key), number, owner: this.owners.get(wallet) ?? null });
          if (is === 'fresh') {
            this.write(room, { userId, wallet, terms, takenAt: signedAt });
            this.owners.set(wallet, userId);
          } else if (is === 'amount') this.add(room, terms);
          else if (is !== 'same') {
            const { key, nonce, diesAt } = terms;
            held.push({ key, why: is.held });
            this.held.set(`${room} ${key}`, { key, why: is.held, wallet, nonce, diesAt });
          }
        }
        return this.answered(held);
      },
      read: async ({ key, ...whose }): Promise<MoneyPromise | null> => {
        const one = this.at(room, key);
        return this.answered(one && one.userId === whose.userId && one.wallet === whose.wallet ? promiseOf(one, this.time) : null);
      },
      letGo: async ({ key, ...whose }): Promise<MoneyPromise | null> => {
        if (room !== 'save') throw new Error('money.service_only');
        if (!this.sees) throw new MoneyUnanswered('the network can’t be seen');
        const row = this.rows.get(`${room} ${key}`);
        if (row === undefined || row.userId !== whose.userId || row.wallet !== whose.wallet) return this.answered(null);
        if (row.end === null && !this.used.has(`${row.wallet} ${row.terms.nonce}`))
          this.rows.set(`${room} ${key}`, { ...row, letGo: true });
        const one = this.at(room, key);
        return this.answered(one ? promiseOf(one, this.time) : null);
      },
      purse: async ({ userId, wallet, numbers }): Promise<Purse> => {
        if (!this.isTheirs({ userId, wallet })) throw new Error('money.other_owner');
        const held = [...this.held.values()].some((one) => one.wallet === wallet);
        const { said, counted } = this.day(userId);
        const day = dayLeftOf(said, counted, this.when);
        const mine = this.all().filter((one) => one.wallet === wallet);
        if (!this.sees || held) return unseenPurse(day);
        const gone = (number: string): boolean => this.used.has(`${wallet} ${number}`);
        return {
          ...purseOf(mine, this.seen(wallet), day),
          ...(numbers !== undefined && { settled: settledOf(numbers, { gone, kept: mine, now: this.time }) }),
        };
      },
      // Nothing goes through a contract of ours here, so nothing ever comes back out of one.
      cameBack: async () => this.answered({ sure: false }),
      // Nobody here has a phone.
      cardAsks: async () => undefined,
      givesBack: async (given) => {
        const { userId, wallet, nonce, to, amount, diesAt, came } = givesBackSchema.parse(given);
        if (room !== 'get-paid') throw new Error('money.service_only');
        if (!this.sees) throw new MoneyUnanswered('the network can’t be seen');
        const asked = { nonce, to, units: toUnits(amount), diesAt: toSeconds(diesAt), came };
        const isPromisedElsewhere = this.all().some((it) => it.room !== room && it.wallet === came.from && it.terms.nonce === came.nonce);
        const others = [...this.announced.values()].filter(
          (it) => !it.isAway && it.came.from === came.from && it.came.nonce === came.nonce,
        );
        const is = goesBack(
          { ...asked, wallet },
          {
            before: this.announced.get(`${wallet} ${nonce}`) ?? null,
            came: this.isTheirs({ userId, wallet }) && !isPromisedElsewhere ? this.came(came) : null,
            others: others.map((it) => ({ units: this.backStill(it), isAsked: this.isAsked(it) })),
          },
        );
        if (typeof is === 'object') return this.answered({ ok: false, code: is.no });
        if (is === 'instead')
          for (const it of others) if (!this.isAsked(it)) this.announced.set(`${it.wallet} ${it.nonce}`, { ...it, isAway: true });
        if (is !== 'same') this.announced.set(`${wallet} ${nonce}`, { ...asked, userId, wallet, isAway: false });
        return this.answered({ ok: true });
      },
    };
  }
}
