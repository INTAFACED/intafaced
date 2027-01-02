import { hexOf } from '@intafaced/feature-kit';
import { lower, secondOf, type Block, type Movement, type Usdc, type World } from '@intafaced/pretend-chain';
import { formatUnits, parseUnits, type Address, type Hex } from 'viem';
import type { LinkVault, VaultLink } from './link-vault.js';
import { Setting } from './bank/past.js';
import type { Human } from './people.js';

/** What has to be true on every day, whatever breaks. `packages/money-judge/README.md` says each in a sentence. */
export type Rule =
  | '1 once'
  | '2 as signed'
  | '3 free'
  | '4 receipts'
  | '5 off'
  | '6 private'
  | '7 settles'
  /** It said for certain that nothing moved, and it did. Whoever reads that pays again. */
  | '8 a no is a no';
export interface Complaint {
  readonly rule: Rule;
  readonly step: number;
  readonly text: string;
}

/** What one person meant to pay once. The judge writes it down itself, and never takes a word of it from the service. */
export interface Deal {
  readonly name: string;
  readonly kind: 'pay' | 'link';
  readonly who: Human;
  /** Whoever it may go to. For a name that changed hands there can be two, until its words are there. */
  payees: Human[];
  /** The most that can leave the wallet by it. It is another sum only once they were told no and sign anew. */
  units: bigint;
  /** The most of it that got a yes, where it was signed for more than one amount. Null: nobody has told these apart, so all of it counts. */
  sure: bigint | null;
  /** Every amount that was signed under its number: only one of them can ever move. */
  readonly amounts: bigint[];
  readonly note: string;
  /** The numbers that were signed for it. A second one could pay a second time. */
  readonly numbers: Hex[];
  validAfter: bigint;
  validBefore: bigint;
  /** The signature has left the wallet: whoever has it can send it, until its time is over or its number is used. */
  signed: boolean;
  /** Signatures that are on their way to the service at this moment. */
  handing: number;
  yes: boolean;
  /** The service refused it, and nothing was on its way any more. Then nothing may move. */
  no: string | null;
  stopping: boolean;
  /** A freeze can have put its signature away without a word yet, or has. It never goes by itself then: whoever got in may have signed it. */
  held: 'maybe' | 'surely' | null;
  /** Somebody was told that it never moves any more. */
  over: string | null;
  /** It gives back what came. That is no spending, so no day counts it. */
  isBack: boolean;
  /** The payment of somebody that it gives back, or a part of it. */
  gives: Deal | null;
  /** Somebody only tries it: whatever happens, it has to be refused. By what they did, and never by what a service said. So it isn't counted as meant. */
  isTry: boolean;
  /** What the service said of it last. Only for a complaint: nothing is held against it. */
  said: string | null;
  /** When somebody can have agreed to it, at the earliest and at the latest. Null: nobody has, or it was before the story. */
  agreed: { readonly from: number; readonly to: number } | null;
  /** When they first pressed for it, and the last press of it that got to the service before there was a yes. */
  pressed: { readonly from: number; last: Press | null } | null;
  /** The part of the day that it belongs to. Two parts can take money out of one wallet, and each tells only of its own. */
  readonly part: string;
}

/**
 * Why something that was taken may rightly never leave. A part only names it, and the book looks whether it is so: by what people did, and by what the
 * network has. What a service says excuses nothing.
 */
export type Ending = { readonly why: string } & (
  | {
      /** They or its seller said that it is over. `to`: when they heard that it is. Null: they never did, and then it ends nothing. */ readonly by: 'stop';
      readonly to: number | null;
    }
  | { readonly by: 'off'; readonly who: Human }
  | { readonly by: 'freeze' }
  | {
      /** A month before it never came, or all of it went back. */ readonly by: 'earlier';
      readonly deal: Deal;
      readonly backs: readonly Deal[];
    }
  | {
      /** So many seconds without the money, once it was due, and they are out. */ readonly by: 'short';
      readonly seconds: number;
      readonly since?: bigint;
    }
  | {
      /**
       * It cost less than they had signed for, from `since` or its first second on until its time was over, and they never signed that lower price. So at no
       * moment anybody could take it. `costs`: every price that its seller can have had in force, by the network's seconds.
       */ readonly by: 'price';
      readonly since: bigint;
      readonly costs: Setting<bigint>;
    }
  | { /** Nobody had to take it any more from this second on. */ readonly by: 'time'; readonly second: bigint }
);

/** One press that got to the service, and the limit for a day that was in force at that moment. Null: they had never said one. */
export interface Press {
  readonly most: bigint | null;
}
/** What somebody has said about everything that leaves their wallet, whichever part of the app sends it. */
export interface Ward {
  readonly off: Setting<boolean>;
  /** They have pressed, and it hasn't got there yet. */
  isMoving: boolean;
  /** Every limit that they asked for. */
  readonly limits: Limit[];
  /** The same without their times. */
  readonly maybe: bigint[];
}
export interface Limit {
  readonly units: bigint;
  /** When it got to the service, by the clock of the day. Null: it never did. */
  there: number | null;
  /** When that request was over, whatever came of it. Null: it isn't yet. */
  over: number | null;
  /** Whether the service said yes to it. Without an answer it can have been taken, and nobody may rely on it. */
  isTold: boolean;
}
export const lowest = (all: readonly bigint[]): bigint | null => (all.length === 0 ? null : all.reduce((a, b) => (a < b ? a : b)));
const DAY_MS = 86_400_000;
/**
 * The limit in force at one moment, as the app promises it: a lower one holds at once, and a higher one from a day after it got to the service. So each one
 * they were told of holds until a higher one that got there after it has been there for a day. Null: they never heard of any.
 */
export function mostOf({ limits }: Ward, at: number): bigint | null {
  const isAfter = (x: Limit, y: Limit): boolean =>
    x !== y && x.there !== null && (x.over === null || y.there === null || x.over >= y.there);
  // Another one that they were told of within that day takes its place, and then it never comes into force.
  const isReplaced = (x: Limit, since: number): boolean =>
    limits.some(
      (y) => y.isTold && y.units !== x.units && x.over !== null && y.there !== null && y.there > x.over && (y.over ?? at) < since,
    );
  return lowest(
    limits
      .filter(({ isTold }) => isTold)
      .map((told) =>
        limits
          .filter((x) => isAfter(x, told) && x.there !== null && x.there + DAY_MS <= at && !isReplaced(x, x.there + DAY_MS))
          .reduce((most, x) => (x.units > most ? x.units : most), told.units),
      ),
  );
}

export const usd = (units: bigint): string => formatUnits(units, 6);
export const unitsOf = (amount: string): bigint => parseUnits(amount, 6);

/**
 * The judge's own book. It is written from what lies outside of our services only: what people signed, and what the network says about its money. What a
 * service says is held against it, and never written into it.
 */
/** In seconds. What begins within these twelve hours counts as promised now: whoever spends that money today can't pay then. */
export const SOON = 43_200n;
export class Book {
  step = 0;
  /**
   * The time of the newest block when the network last replaced some. Whoever hasn't seen a later one yet may still have the balance of the one branch
   * and what left it on the other, so what is free says nothing until then.
   */
  replaced = 0;
  /** Every service has looked whole rounds at a network that stands still. What it says arrived must lie in the branch that counts now. */
  isStill = false;
  /** From this second on nothing goes wrong any more. */
  calmAt = 0n;
  /** So far everything was final when every service had looked last. After a jump of a month none of them knows the new time at once. */
  seen = 0;
  readonly complaints: Complaint[] = [];
  readonly log: string[] = [];
  readonly deals: Deal[] = [];
  readonly byNumber = new Map<string, Deal>();
  /** Payments that people made elsewhere, without us. */
  readonly elsewhere = new Set<Hex>();
  /** When something else is over that a wallet waits for, in the network's seconds. */
  readonly moments: bigint[] = [];
  /** Money that somebody was given in the middle of the story. */
  private readonly gifts: { readonly who: Human; readonly units: bigint; readonly at: number; readonly top: number }[] = [];
  /** Whoever signed with a link's key, by the link. */
  readonly collectors = new Map<Hex, Set<Address>>();
  private readonly texts = new Set<string>();
  /** What only some may read: a note, an id, an address. */
  private readonly secrets: { readonly text: string; readonly what: string; readonly may: (who: Human) => boolean }[] = [];

  constructor(
    readonly world: World,
    readonly usdc: Usdc,
    readonly vault: LinkVault,
  ) {}

  /** What was signed and surely never goes any more by this second, though its own time isn't over: a part knows why. */
  readonly ended: ((deal: Deal, block: Block) => boolean)[] = [];
  /** Whether something they signed contradicts what stands for their wallet, so that it waits. Only the part that plays whoever keeps the promises knows. */
  isHeld?: (who: Human) => boolean;
  /** How long before its beginning a payment counts as promised already. Without svc-money it counts only from the moment it can leave. */
  soon = SOON;
  /** The parts that have something promised before anybody signs it, and let it go a while after they said no. */
  readonly asksFirst = new Set<string>();
  /** Hears each line as it is written: for a day that hangs. */
  live: ((line: string) => void) | null = null;
  say(text: string): void {
    this.live?.(text);
    this.log.push(`${this.step} [${this.world.newest.number}] ${text}`);
  }
  complain(rule: Rule, text: string): void {
    if (this.texts.has(rule + text)) return;
    this.texts.add(rule + text);
    this.complaints.push({ rule, step: this.step, text });
    this.say(`!! ${rule}: ${text}`);
  }
  must(rule: Rule, good: boolean, text: () => string): void {
    if (!good) this.complain(rule, text());
  }

  add(deal: Pick<Deal, 'name' | 'kind' | 'who' | 'payees' | 'units' | 'note' | 'part'>): Deal {
    const all: Deal = {
      ...deal,
      amounts: [deal.units],
      sure: null,
      numbers: [],
      validAfter: 0n,
      validBefore: 0n,
      signed: false,
      handing: 0,
      yes: false,
      no: null,
      stopping: false,
      held: null,
      over: null,
      isBack: false,
      gives: null,
      isTry: false,
      said: null,
      agreed: null,
      pressed: null,
    };
    this.deals.push(all);
    return all;
  }
  /** The person is about to sign this number for it. */
  number(deal: Deal, { nonce, validAfter, validBefore }: { nonce: Hex; validAfter: bigint; validBefore: bigint }): void {
    const key = `${deal.who.address}:${lower(nonce)}`;
    const other = this.byNumber.get(key);
    this.must('1 once', other === undefined || other === deal, () => `${deal.name} was to be signed under the number of ${other?.name}`);
    if (!deal.numbers.includes(lower(nonce))) {
      this.must('1 once', !deal.signed, () => `${deal.name} is signed already and was to be signed again under another number`);
      deal.numbers.push(lower(nonce));
      this.byNumber.set(key, deal);
    }
    [deal.validAfter, deal.validBefore] = [validAfter, validBefore];
  }

  // ------------------------------------------------------------------ what the network says

  /** What moved by it, on the branch that wins. */
  moved = (deal: Deal, all = this.usdc.movements()): Movement[] =>
    all.filter((m) => m.from === deal.who.address && m.nonce !== null && deal.numbers.includes(lower(m.nonce)));
  /** Whether a block ever held it, on the branch that wins or on one that was left. */
  everPaid = (deal: Deal): boolean => this.fates(deal).includes('used');
  /** Whether the token ever took its number, for this or for something else. */
  everUsed = (deal: Deal): boolean => this.fates(deal).some((fate) => fate !== null);
  /** The same, and only on the branch that wins by now. */
  isUsed = (deal: Deal): boolean => deal.numbers.some((nonce) => this.usdc.fate(deal.who.address, nonce) !== null);
  private fates(deal: Deal) {
    const { chain, left } = this.world;
    return [chain, ...left].flatMap((branch) => deal.numbers.map((nonce) => this.usdc.fate(deal.who.address, nonce, branch.newest)));
  }
  private maybePromised = (deal: Deal): boolean => this.asksFirst.has(deal.part) && deal.numbers.length > 0;
  /** The next time something signed becomes due or is over, in the network's seconds. */
  nextTime(): number | null {
    const now = BigInt(this.world.seconds);
    const times = this.deals
      // What was promised for somebody who then never signed it stays promised until its time is over.
      .filter((d) => (d.signed && d.no === null) || this.maybePromised(d))
      // One whose block was replaced is open again, and what it waits for is its own time.
      .filter((d) => d.over === null && d.numbers.every((n) => this.usdc.fate(d.who.address, n) === null))
      .flatMap((d) => [d.validAfter + 1n, d.validBefore]);
    const next = [...times, ...this.moments].filter((t) => t > now).sort((a, b) => (a < b ? -1 : 1))[0];
    return next === undefined ? null : Number(next);
  }
  link = (number: Hex | undefined, block?: Block): VaultLink | undefined =>
    number === undefined ? undefined : this.world.stateOf(this.vault, block).get(number);
  /** Whether somebody may say now that it arrived by this transaction. While blocks are replaced it may be one of those that were there a moment ago. */
  mayStand = (hash: Hex): boolean => !this.isStill || this.world.where(hash) !== null;
  /** What a transaction moved, in whichever block that ever was, also in one that the network has replaced since. */
  everMoved(hash: Hex): { from: Address; to: Address; units: bigint; nonce: Hex | null; log: number; second: number }[] {
    const token = this.usdc.address;
    return this.world.blocksWith(hash).flatMap((block) => {
      const mined = block.mined.find((m) => m.tx.hash === hash);
      const logs = mined?.logs ?? [];
      return logs.flatMap((log, i) => {
        const [, from, to] = log.topics;
        if (log.address !== token || log.topics.length !== 3 || log.data === '0x' || from === undefined || to === undefined) return [];
        const before = logs[i - 1];
        const nonce = before?.address === token && before.data === '0x' && before.topics[1] === from ? (before.topics[2] ?? null) : null;
        return [
          {
            from: hexOf(`0x${from.slice(-40)}`),
            to: hexOf(`0x${to.slice(-40)}`),
            units: BigInt(log.data),
            nonce,
            log: (mined?.firstLog ?? 0) + i,
            second: secondOf(block),
          },
        ];
      });
    });
  }

  /** After every step: whatever moved was meant, once, and as it was signed. */
  look(): void {
    const all = this.usdc.movements();
    const count = new Map<Deal, number>();
    for (const m of all) {
      const what = `${usd(m.units)} from ${m.from} to ${m.to} in ${m.tx}`;
      if (this.elsewhere.has(m.tx)) continue;
      if (m.from === this.vault.address) {
        this.leaves(m, what);
        continue;
      }
      if (m.nonce === null) {
        this.complain('2 as signed', `nobody signed ${what}`);
        continue;
      }
      const deal = this.byNumber.get(`${m.from}:${lower(m.nonce)}`);
      if (deal === undefined) {
        this.complain('2 as signed', `nobody meant ${what}`);
        continue;
      }
      count.set(deal, (count.get(deal) ?? 0) + 1);
      this.must('2 as signed', deal.amounts.includes(m.units), () => `${deal.name} is ${deal.amounts.map(usd).join(' or ')}, and ${what}`);
      const to = deal.kind === 'link' ? [this.vault.address] : deal.payees.map((p) => p.address);
      this.must('2 as signed', to.includes(m.to), () => `${deal.name} went to somebody else: ${what}`);
      this.must('8 a no is a no', deal.no === null, () => `${deal.name} was refused with ${deal.no}, and moved all the same`);
      this.must(
        '8 a no is a no',
        deal.over === null,
        () => `${deal.name} was said to be over for good (${deal.over}), and moved all the same`,
      );
    }
    for (const [deal, times] of count) this.must('1 once', times === 1, () => `${deal.name} moved ${times} times`);
  }
  private leaves(m: Movement, what: string): void {
    const place = this.world.where(m.tx);
    const logs = place?.mined.logs ?? [];
    const own = logs.find((l) => l.address === this.vault.address && l.topics[0] !== undefined);
    const number = own?.topics[1];
    const deal = this.deals.find((d) => d.kind === 'link' && number !== undefined && d.numbers.includes(number));
    const link = this.link(number);
    if (deal === undefined || link === undefined) return this.complain('2 as signed', `no link of anybody's: ${what}`);
    this.must('2 as signed', deal.units === m.units, () => `${deal.name} holds ${usd(deal.units)}, and out went ${what}`);
    const may = m.to === deal.who.address || (number !== undefined && this.collectors.get(number)?.has(m.to) === true);
    this.must('2 as signed', may, () => `${deal.name} was collected by somebody who never opened it: ${what}`);
  }

  // ------------------------------------------------------------------ what can still be promised

  /** Whether it has moved, or can: its time isn't over for good, and the token hasn't taken its number for something else. */
  canStill = (deal: Deal): boolean =>
    this.paidBy(deal) !== null || (!this.isPast(deal) && deal.numbers.every((n) => this.usdc.fate(deal.who.address, n) === null));
  /** It left before that second, and the network can't take that back. */
  wentBefore = (deal: Deal, second: bigint): boolean =>
    this.moved(deal).some(({ block, final }) => final && secondOf(block) < Number(second));
  /** What it moved, if it did: of two amounts under one number only one goes. */
  paidBy = (deal: Deal): bigint | null => this.moved(deal).find((m) => !this.elsewhere.has(m.tx))?.units ?? null;
  /** Its time is over, and the network can't take that back. */
  private isPast = (deal: Deal): boolean => deal.validBefore <= BigInt(secondOf(this.world.final));
  /** The block that somebody means who says "as of" this second: with replaced blocks there can be more than one. */
  blocksAt(second: number): Block[] {
    return [this.world.chain, ...this.world.left].flatMap((branch) => {
      for (let n = branch.top; n >= 0; n--) {
        const block = branch.get(n);
        if (block !== undefined && secondOf(block) <= second) return secondOf(block) === second ? [block] : [];
      }
      return [];
    });
  }
  /** What this person has promised and can still be taken, as this block knows it. A number that was put out of use since then promises nothing. */
  owes(who: Human, block: Block, among: readonly Deal[] = this.deals): bigint {
    const now = BigInt(secondOf(block));
    // For whoever has no account nobody else keeps the promises, so there they count only from the moment they can leave.
    const soon = who.hasAccount ? this.soon : -1n;
    return (
      among
        .filter((d) => d.who === who && d.yes && d.held === null && d.over === null && d.validAfter <= now + soon && d.validBefore > now)
        .filter((d) => !this.ended.some((isOver) => isOver(d, block)))
        // Whoever says "as of" an earlier block can know by now that this one never goes any more.
        .filter((d) => !this.isPast(d))
        .filter((d) =>
          d.numbers.every((n) => this.usdc.fate(who.address, n, block) === null && this.usdc.fate(who.address, n) !== 'cancelled'),
        )
        .reduce((sum, d) => sum + (d.sure ?? d.units), 0n)
    );
  }

  /**
   * Everything that somebody could still count as promised at this block, also what is over and not for good yet. `by`: only what the token takes by this
   * second.
   */
  mayOwe(who: Human, block: Block, { by = null, but = [] }: { by?: bigint | null; but?: readonly Deal[] } = {}): bigint {
    return this.deals
      .filter((d) => d.who === who && !but.includes(d) && (by === null || d.validAfter <= by))
      .filter((d) => (d.signed && d.no === null) || this.maybePromised(d))
      .filter((d) => d.numbers.every((n) => this.usdc.fate(who.address, n, block) === null))
      .reduce((sum, d) => sum + d.units, 0n);
  }
  /** Money from nowhere. The network of the story has it at every block from then on, those that are long there included. */
  /** All of it, to anybody. */
  get given(): bigint {
    return this.gifts.reduce((sum, { units }) => sum + units, 0n);
  }
  gives(who: Human, units: bigint): void {
    this.gifts.push({ who, units, at: Date.now(), top: this.world.chain.top });
    this.usdc.give(who.address, units);
  }
  /** What somebody has at this block, without what they were given since `from`: whoever was refused then may have been judged without it. */
  hadAt(who: Human, block: Block, from: number): bigint {
    const since = this.gifts.filter((gift) => gift.who === who && gift.at >= from).reduce((sum, { units }) => sum + units, 0n);
    return this.usdc.units(who.address, block) - since;
  }
  /** What somebody had while this block was the newest: without the money from nowhere that the network has put there since. */
  private hadThen(who: Human, block: Block): bigint {
    const since = this.gifts.filter((gift) => gift.who === who && gift.top > block.number).reduce((sum, { units }) => sum + units, 0n);
    return this.usdc.units(who.address, block) - since;
  }
  /** For a complaint: when they were given how much. */
  giftsTo = (who: Human): string =>
    this.gifts
      .filter((gift) => gift.who === who)
      .map(({ units, at }) => `${usd(units)} at ${at}`)
      .join(', ');
  /** The blocks that a service can have looked at since this one was the newest: a node can be some blocks late, and blocks can have been replaced. */
  since(first: Block, { branches = 2 }: { branches?: number } = {}): Block[] {
    const { chain, left } = this.world;
    return [chain, ...left.slice(0, branches)].flatMap((branch) =>
      Array.from({ length: Math.max(0, branch.top - first.number) + 10 }, (_, i) => branch.get(branch.top - i) ?? []).flat(),
    );
  }
  /**
   * A service has taken one more promise of this person, at some block since `first` was the newest. With all the others it has to have been there at one
   * of them.
   */
  taken(who: Human, first: Block, { what, deals }: { what: string; deals: readonly Deal[] }): void {
    // Nobody asks yet whether it is there for something that begins later than that.
    const soon = BigInt(secondOf(this.world.newest)) + SOON;
    if (deals.every((d) => d.validAfter > soon)) return;
    // One whose time began meanwhile was agreed to whatever the wallet had.
    const among = this.deals.filter((d) => d.validAfter < BigInt(secondOf(first)) + SOON);
    const all = this.since(first).map((block) => ({ owes: this.owes(who, block, among), has: this.usdc.units(who.address, block) }));
    const last = all[0];
    this.must(
      '3 free',
      all.some(({ owes, has }) => owes <= has),
      () => `with ${what} ${who.key} has promised ${usd(last?.owes ?? 0n)}, and has ${usd(last?.has ?? 0n)}`,
    );
  }

  // ------------------------------------------------------------------ what somebody lets out in a day

  private readonly wards = new Map<Human, Ward>();
  wardOf(who: Human): Ward {
    const ward = this.wards.get(who) ?? { off: new Setting(false), isMoving: false, limits: [], maybe: [] };
    this.wards.set(who, ward);
    return ward;
  }
  /** Of svc-money. */
  power = (): { readonly on: boolean; readonly starts: number } => ({ on: true, starts: 0 });
  /** Signed while whoever keeps the promises was away, and when that one had started how often. */
  private readonly unasked = new Map<Deal, number>();
  /** One of the services hands this to the network now. By then somebody has to have said yes to it. */
  asked(deal: Deal): void {
    const starts = this.unasked.get(deal);
    this.must(
      '3 free',
      starts === undefined || starts !== this.power().starts,
      () => `${deal.name} was sent, and whoever keeps the promises has been away since it was signed`,
    );
  }
  /** The signatures for these are about to go in. Gives back those that nobody has agreed to yet. */
  presses(deals: readonly Deal[]): readonly Deal[] {
    const fresh = deals.filter((d) => !d.yes);
    if (this.asksFirst.size > 0) {
      const { on, starts } = this.power();
      for (const d of fresh.filter(({ who }) => who.hasAccount))
        if (on) this.unasked.delete(d);
        else if (!d.signed || d.no !== null) this.unasked.set(d, starts);
    }
    // What was refused is over, and whoever presses then begins anew.
    for (const d of fresh) if (d.pressed === null || d.no !== null) d.pressed = { from: Date.now(), last: null };
    for (const d of deals) [d.signed, d.no, d.handing] = [true, null, d.handing + 1];
    return fresh;
  }
  /** Their press gets to the service now. It can have been on its way for days, and is held against the limit of this moment, and no later one. */
  goes(deals: readonly Deal[]): Press | undefined {
    const [first] = deals;
    if (first === undefined) return undefined;
    const press: Press = { most: mostOf(this.wardOf(first.who), Date.now()) };
    for (const d of deals) if (!d.yes && d.pressed !== null) d.pressed.last = press;
    return press;
  }
  /** How many seconds on end the wallet had less than this costs, once it was due, or since then, and until the faults were over, by the blocks alone. */
  wasShort(deal: Deal, then = 0n): number {
    const { chain } = this.world;
    const least = lowest(deal.amounts) ?? deal.units;
    const end = Math.min(Number(this.calmAt), Number(deal.validBefore));
    const begins = Math.max(Number(deal.validAfter), Number(then));
    let [most, since]: [number, number | null] = [0, null];
    for (let n = 0; n <= chain.top; n++) {
      const block = chain.get(n);
      if (block === undefined) continue;
      const until = Math.min(end, n < chain.top ? secondOf(chain.get(n + 1) ?? block) : end);
      if (until <= begins) continue;
      if (this.hadThen(deal.who, block) >= least) since = null;
      else {
        since ??= Math.max(secondOf(block), begins);
        most = Math.max(most, until - since);
      }
    }
    return most;
  }
  /** Whether it is so that this one was over, whoever says it. */
  isOver(deal: Deal, ending: Ending): boolean {
    const [from, to] = [deal.pressed?.from ?? 0, Date.now()];
    switch (ending.by) {
      // What they agreed to after that isn't over by it.
      case 'stop':
        return ending.to !== null && ending.to >= from;
      case 'off':
        return this.wardOf(ending.who).off.between(from, to).includes(true);
      case 'freeze':
        return deal.who.frozen.between(from, to).includes(true);
      case 'earlier': {
        const back = ending.backs.reduce((sum, d) => sum + (this.paidBy(d) ?? 0n), 0n);
        return this.moved(ending.deal).length === 0 || back >= (this.paidBy(ending.deal) ?? 1n);
      }
      case 'short':
        return this.wasShort(deal, ending.since) >= ending.seconds;
      case 'price': {
        const begins = ending.since > deal.validAfter ? ending.since : deal.validAfter;
        const least = lowest(deal.amounts) ?? deal.units;
        const costs = ending.costs.between(Number(begins), Number(deal.validBefore));
        return begins < deal.validBefore && this.isPast(deal) && costs.every((units) => units < least);
      }
      case 'time':
        return ending.second <= this.calmAt;
    }
  }
  /**
   * A service has said yes to these, which nobody had agreed to before. Nothing new is agreed to while everything is frozen or off, and never more in a
   * day than they said, whichever parts of the app it goes through. `press`: the one that heard the yes, and its own
   * limit is what counts. Whoever only reads that it is agreed to had it from their last press.
   */
  agrees(deals: readonly Deal[], press?: Press): void {
    const now = Date.now();
    for (const d of deals) {
      const { who, name } = d;
      const from = d.pressed?.from ?? now;
      // Another yes to the same isn't a new one, and by then another limit can be in force.
      const isFirst = d.agreed === null;
      d.agreed ??= { from, to: now };
      this.must('5 off', who.frozen.between(from, now).includes(false), () => `${name} got a yes while everything is frozen`);
      this.must('5 off', this.wardOf(who).off.between(from, now).includes(false), () => `${name} was agreed to while all is off`);
      const most = (press ?? d.pressed?.last)?.most ?? null;
      if (isFirst && most !== null) this.keepsDays([d], most);
    }
  }
  /**
   * When it can leave the wallet, in milliseconds, and how much. What moved for good left at that second. Everything else can go at any moment from now, or
   * from when it begins, until its time is over, however long ago it was agreed to. Null: it never can.
   */
  private canLeave(d: Deal): { readonly at: number; readonly last: number; readonly units: bigint } | null {
    if (!this.canStill(d)) return null;
    // What has moved counts as what moved, and else the most that was signed can still go.
    const units = this.paidBy(d) ?? (this.everPaid(d) ? lowest(d.amounts) : null) ?? d.sure ?? d.units;
    const went = this.moved(d).find(({ final }) => final);
    if (went !== undefined) return { at: secondOf(went.block) * 1000, last: secondOf(went.block) * 1000, units };
    // Nobody has to take these any more.
    if (d.no !== null || d.held !== null || this.ended.some((isOut) => isOut(d, this.world.newest))) return null;
    return { at: Math.max(Date.now(), Number(d.validAfter) * 1000 + 1_000), last: Number(d.validBefore) * 1000 - 1_000, units };
  }
  /** No 24 hours in which one of these can leave hold more than they said, with everything else that can leave in them, also later or from long ago. */
  keepsDays(fresh: readonly Deal[], limit: bigint): void {
    const who = fresh[0]?.who;
    const all = this.deals.flatMap((d) => {
      if (d.who !== who || (d.agreed === null && !d.yes) || d.isBack || d.over !== null) return [];
      const leaves = this.canLeave(d);
      return leaves === null ? [] : [{ d, ...leaves }];
    });
    // The most leaves in the 24 hours that end when another one begins.
    const ends = all
      .filter(({ d }) => fresh.includes(d))
      .flatMap(({ at, last }) => [at, ...all.map((one) => one.at).filter((end) => end > at && end < last + DAY_MS)]);
    for (const end of new Set(ends)) {
      const day = all.filter(({ at, last }) => at <= end && last + DAY_MS > end);
      const sum = day.reduce((n, { units }) => n + units, 0n);
      this.must(
        '5 off',
        sum <= limit,
        () =>
          `${usd(sum)} can leave ${who?.key} in the day until ${new Date(end).toISOString()}, and they said ${usd(limit)}: ` +
          day.map(({ d }) => d.name).join(', '),
      );
    }
  }

  // ------------------------------------------------------------------ who may read what

  secret(text: string, what: string, may: (who: Human) => boolean): void {
    this.secrets.push({ text: text.toLowerCase(), what, may });
  }
  /** Nothing in an answer to this person is somebody else's alone. */
  reads(who: Human, about: string, { answer, asked }: { answer: string; asked: string }): void {
    const [text, own] = [answer.toLowerCase(), asked.toLowerCase()];
    for (const secret of this.secrets)
      if (text.includes(secret.text) && !own.includes(secret.text) && !secret.may(who))
        this.complain('6 private', `${who.key} read ${secret.what} in ${about}`);
  }
}
