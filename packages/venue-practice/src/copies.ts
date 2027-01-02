import { parseAmount } from '@intafaced/ledger-client/money';
import {
  AddressReader,
  AddressReaderError,
  type RealAccount,
  type RealCoins,
  type RealFill,
  type RealLines,
  type RealLoan,
  type RealRecord,
} from '@intafaced/address-reader';
import type {
  AccountBefore,
  AccountCopyForget,
  AccountCopyFrom,
  AccountCopyMade,
  AccountCopyRefusal,
  AccountCopyUndo,
  AccountCopyWanted,
  AccountFound,
  AccountReadFailure,
  AccountReading,
  AccountWorthThen,
  UserVenueAccountCopy,
} from '@intafaced/venue-contracts';
import { beforeOf, heldFor, heldFrom, type WholeTrade } from './before.js';
import { besideOf, historyOf, type CopySource } from './copy.js';

export type AddressReads = Pick<
  AddressReader,
  'account' | 'loans' | 'coins' | 'volume' | 'record' | 'role' | 'others' | 'fills' | 'funding'
>;

/** The account a person has here right now. */
export interface Standing {
  readonly no: number;
  /** They did something of their own on it. */
  readonly traded: boolean;
  /** Dollars are on their way to it or from it. */
  readonly moving: boolean;
  /** Something borrowed isn't paid back. */
  readonly owes: boolean;
  readonly copy: AccountCopyMade | null;
  /** The account that comes back when that copy is taken back. */
  readonly before: number | null;
}

export interface CopiesDeps {
  readonly now: () => number;
  readonly standing: (owner: string) => Standing;
  /** What the copy would hold, with nothing written. Null: nothing that could be copied. A visitor has no account it would take the place of (`no` null). */
  readonly look: (no: number | null, source: CopySource) => AccountFound | null;
  /** Opens the copy in place of this account, whole and at once. */
  readonly take: (standing: Standing, source: CopySource, reading: string) => void;
  readonly undo: (no: number, before: number) => void;
  /** Waits a little for the live books of these markets: from the copy on, a stop in them must be able to go off. */
  readonly books: (symbols: readonly string[]) => Promise<void>;
  /** Whether a deposit of theirs is sent that no account has yet. What is in a block is on the account that stands there when this ends. */
  readonly coming: (owner: string) => Promise<boolean>;
  readonly forget: (no: number) => void;
  /** The deposits that every other account of this person received. */
  readonly paidElsewhere: (owner: string) => readonly string[];
  readonly chart: (no: number) => readonly AccountWorthThen[] | undefined;
  readonly keepChart: (no: number, points: readonly AccountWorthThen[]) => void;
  /** Reads what happened there before, for the copy that may follow. It ends when that is there, or didn't come. */
  readonly past: (no: number, source: CopySource, record: Promise<RealRecord>) => Promise<void>;
  /** The address behind a borrowed book, or null when it is gone. */
  readonly bookOf: (id: string) => string | null;
  readonly warn: (message: string) => void;
  /** How long each step of a reading took. Whose account it is never stands there. */
  readonly took?: Took;
}
/** A line for the log of how long something took. */
export type Took = (what: 'copy' | 'past', line: Readonly<Record<string, number | string | null>>) => void;

/** External: the exchange answers one internet address about at most ten people at a time. */
const READ_AT_ONCE = 5;
const LINE_MOST = 200;
/** What was read is shown and may be copied for this long. Prices go on without it, so an older one would not be what they see. */
const KEPT_MS = 15 * 60_000;
const KEPT_MOST = 1_000;
/** What a lent account did before can be asked for longer: somebody looks around first, and no address of theirs is kept for it. */
const LENT_KEPT_MS = 2 * 3_600_000;
/** The fee tier, what is elsewhere and what happened before come after the reading. Nobody waits longer for them than this. */
const BESIDES_MS = 2_000;
/** A reading that takes longer has failed, so that it holds up nobody who waits behind it. */
const LOOK_MS = 15_000;
const DOLLAR_WORTH = parseAmount('1');
/**
 * Somebody without an account here is read after everybody with one, and never takes more than this of what the exchange allows us. The reading
 * itself comes over the open line. What it was worth before costs weight, so only the first of a minute get it.
 */
const VISITORS = { atOnce: 2, line: 40, kept: 300, inMinute: 30, recordsInMinute: 10, pastsInMinute: 4 } as const;
/**
 * Whoever opens the past of an account waits for it. A very large one costs almost half of what the exchange allows such readings in a minute, so
 * only the first two go at once. The next ones stand behind everything else.
 */
const PASTS_AT_ONCE = 2;
/**
 * Everybody who is lent an account is lent one of the same few. So what it did before is read once for all of them, and anew after this long or once
 * a trade of it has ended: the third in a minute stood before "Loading…" for half a minute (the beta, 27 Dec 2026).
 */
const LENT_PAST_MS = 5 * 60_000;
const MINUTE_MS = 60_000;

/** What a lent account did, up to `askedAt`. `held`: its open trades then, by coin. */
interface LentPast {
  readonly askedAt: number;
  readonly held: ReadonlyMap<string, 'long' | 'short'>;
  readonly lines: Promise<RealLines<RealFill>>;
}
const heldIn = ({ lists }: RealAccount): Map<string, 'long' | 'short'> =>
  new Map(lists.flatMap(({ positions }) => positions.map(({ coin, size }) => [coin, size > 0n ? 'long' : 'short'] as const)));

interface Job {
  readonly id: string;
  readonly owner: string;
  /** They have no account here: it is only shown. */
  readonly visitor: boolean;
  /** What they pasted, or whose book they borrow. */
  readonly address: string;
  /** The borrowed book. Then nothing that is told may say whose it is. */
  readonly book: string | null;
  readonly askedAt: number;
  state: AccountReading['state'];
  failure: AccountReadFailure | null;
  byKey: boolean;
  others: AccountReading['others'];
  source: CopySource | null;
  found: AccountFound | null;
  refused: AccountCopyRefusal | null;
  /** What the account did before. Null: nobody has asked for it. */
  before: AccountBefore | null;
}

/**
 * Who reads which public account, a few at a time, and what they saw. That is only remembered here. The copy itself is one change of the
 * file, so a stop at any moment leaves either the account as it was or the whole copy. The address stands in no log.
 */
export class AccountCopies {
  private readonly jobs = new Map<string, Job>();
  /** By address. It never leaves this file. */
  private readonly lentPasts = new Map<string, LentPast>();
  private readonly since: number;
  private asked = 0;
  private readingNow = 0;
  private visitorsNow = 0;
  /** When a visitor was read in the last minute, and when one was told what the account was worth or did before. `soon`: whose past went at once. */
  private readonly lately: Record<'read' | 'record' | 'past' | 'soon', number[]> = { read: [], record: [], past: [], soon: [] };

  constructor(
    private readonly reads: AddressReads,
    private readonly deps: CopiesDeps,
  ) {
    this.since = deps.now();
  }

  view(owner: string, refused: AccountCopyRefusal | null = null): UserVenueAccountCopy {
    const { no, traded, copy } = this.deps.standing(owner);
    const job = this.jobOf(owner);
    const reading = job && this.readingOf(job);
    const chart = copy?.address === null && !reading ? this.deps.chart(no) : undefined;
    const paidElsewhere = this.deps.paidElsewhere(owner);
    return { reading, stands: String(no), traded, copy, paidElsewhere, refused: refused ?? job?.refused ?? null, ...(chart && { chart }) };
  }

  private jobOf(owner: string): Job | null {
    const job = this.jobs.get(owner);
    if (!job || runs(job)) return job ?? null;
    const age = this.deps.now() - job.askedAt;
    if (age > (job.book === null ? KEPT_MS : LENT_KEPT_MS)) this.jobs.delete(owner);
    return age > KEPT_MS ? null : job;
  }

  /** Somebody of ours asked for this address a moment ago. */
  pasted(address: string): boolean {
    return [...this.jobs.values()].some((job) => job.address === address && job.book === null);
  }

  /** Whoever has an account here comes first. */
  private waiting(): Job[] {
    const all = [...this.jobs.values()].filter(({ state }) => state === 'waiting');
    return [...all.filter(({ visitor }) => !visitor), ...all.filter(({ visitor }) => visitor)];
  }

  /** Whether the last minute has room for one more visitor. Asking counts. */
  private roomFor(what: 'read' | 'record' | 'past' | 'soon'): boolean {
    const now = this.deps.now();
    const lately = (this.lately[what] = this.lately[what].filter((at) => now - at < MINUTE_MS));
    const most = { read: VISITORS.inMinute, record: VISITORS.recordsInMinute, past: VISITORS.pastsInMinute, soon: PASTS_AT_ONCE }[what];
    if (lately.length >= most) return false;
    lately.push(now);
    return true;
  }

  private readingOf(job: Job): AccountReading {
    const { id, state, failure, byKey, others, found, source } = job;
    const ahead = Math.max(0, this.waiting().indexOf(job));
    if (job.book !== null) {
      // The public line has time and worth only, never the source or activity.
      const history = source?.record?.points.length ? historyOf(source.record) : null;
      return {
        id,
        book: job.book,
        state,
        ahead,
        failure,
        byKey: false,
        others: [],
        found: state === 'done' && found ? { ...found, address: null, elsewhere: null, history } : null,
      };
    }
    const beside = found && source && besideOf(source, found.there);
    return { id, book: null, state, ahead, failure, byKey, others, found: state === 'done' && found ? { ...found, ...beside } : null };
  }

  /** The same address again while it is being read is the same wish. Another one takes its place. */
  read(owner: string, from: AccountCopyFrom): UserVenueAccountCopy {
    this.ask(owner, from, false);
    return this.view(owner);
  }

  /** The same for somebody without an account here: `visitor` is all we know of them, and it never becomes an account. */
  readFor(visitor: string, from: AccountCopyFrom): AccountReading | null {
    this.ask(nameOf(visitor), from, true);
    return this.readingFor(visitor);
  }

  /** What a visitor asked for last. Null: nothing, or it is forgotten. */
  readingFor(visitor: string): AccountReading | null {
    const job = this.jobOf(nameOf(visitor));
    return job && this.readingOf(job);
  }

  /** Null: another account was asked for since, or this reading is forgotten. */
  before(owner: string, reading: string): AccountBefore | null {
    this.jobOf(owner);
    const job = this.jobs.get(owner);
    if (job?.id !== reading || job.state !== 'done' || !job.source) return null;
    return job.before ?? this.askBefore(job, job.source);
  }

  beforeFor(visitor: string, reading: string): AccountBefore | null {
    return this.before(nameOf(visitor), reading);
  }

  /** It costs many times what the account itself does. So it is read only for whoever wants to see it, and once. */
  private askBefore(job: Job, { address, coins, real, shown }: CopySource): AccountBefore {
    const told = (state: AccountBefore['state']): AccountBefore => ({ state, lent: !shown, tradesFrom: null, closed: [], fills: [] });
    const shared = shown ? null : this.sharedPast(address, real);
    if (!shared && job.visitor && !this.roomFor('past')) return told('too_often');
    job.before = told('coming');
    const read = () => this.reads.fills(address, this.roomFor('soon') ? 'person' : 'past');
    (shared ?? (shown ? read() : this.readLentPast(address, real, read))).then(
      async (lines) => {
        const before = beforeOf(lines, { coins, lent: !shown, untilMs: real.atMs });
        // Its trades are here, so nobody waits with them for what holding the newest one cost.
        job.before = shown ? { ...before, state: 'coming' } : before;
        if (shown) job.before = await this.withFunding(address, before);
      },
      (error: unknown) => {
        job.before = told('missing');
        setTimeout(() => (job.before = null), MINUTE_MS).unref();
        this.deps.warn(`what a public account did before was not read: ${error instanceof Error ? error.message : String(error)}`);
      },
    );
    return job.before;
  }

  /** What holding the newest finished trade cost. It is one more question, so only that one gets it, and nobody waits long for it. */
  private async withFunding(address: string, before: AccountBefore): Promise<AccountBefore> {
    const [last, ...others] = before.closed.filter((one): one is WholeTrade => one.trade !== undefined);
    if (!last) return before;
    const asked = this.reads.funding(address, { fromMs: heldFrom(last), untilMs: last.filledAt.getTime() }, 'person');
    const lines = await within(BESIDES_MS, asked, () => null).catch(() => null);
    const fundingTotal = heldFor(last, others, lines);
    if (fundingTotal === null) return before;
    return { ...before, closed: [{ ...last, trade: { ...last.trade, fundingTotal } }, ...others] };
  }

  /** Null: nobody asked lately, or a trade that was open then is not any more, and the list would lack its end. */
  private sharedPast(address: string, real: RealAccount): LentPast['lines'] | null {
    const past = this.lentPasts.get(address);
    if (!past || this.deps.now() - past.askedAt >= LENT_PAST_MS) return null;
    const holds = heldIn(real);
    return [...past.held].every(([coin, side]) => holds.get(coin) === side) ? past.lines : null;
  }

  private readLentPast(address: string, real: RealAccount, read: () => LentPast['lines']): LentPast['lines'] {
    const now = this.deps.now();
    for (const [old, { askedAt }] of this.lentPasts) if (now - askedAt >= LENT_PAST_MS) this.lentPasts.delete(old);
    const past: LentPast = { askedAt: now, held: heldIn(real), lines: read() };
    this.lentPasts.set(address, past);
    // One that didn't come serves nobody.
    past.lines.catch(() => this.lentPasts.get(address) === past && this.lentPasts.delete(address));
    return past.lines;
  }

  private ask(owner: string, from: AccountCopyFrom, visitor: boolean): void {
    const book = 'book' in from ? from.book : null;
    const address = 'book' in from ? this.deps.bookOf(from.book) : AddressReader.address(from.address);
    const before = this.jobOf(owner);
    if (before && runs(before) && before.address === address && before.book === book) return;
    this.jobs.delete(owner);
    const line = this.waiting().filter((job) => job.visitor === visitor).length;
    const failure = address === null ? 'not_an_address' : line >= (visitor ? VISITORS.line : LINE_MOST) ? 'too_many_waiting' : null;
    this.jobs.set(owner, {
      id: `${this.since}-${++this.asked}`,
      owner,
      visitor,
      address: address ?? '',
      book,
      askedAt: this.deps.now(),
      state: failure ? 'failed' : 'waiting',
      failure,
      byKey: false,
      others: [],
      source: null,
      found: null,
      refused: null,
      before: null,
    });
    this.forgetOldest(true, VISITORS.kept);
    this.forgetOldest(false, KEPT_MOST);
    this.next();
  }

  /** Many visitors never push out what somebody with an account is looking at. */
  private forgetOldest(visitor: boolean, most: number): void {
    const all = [...this.jobs.values()].filter((job) => job.visitor === visitor);
    for (const job of all.slice(0, Math.max(0, all.length - most))) if (!runs(job)) this.jobs.delete(job.owner);
  }

  /** A minute that was full has room again. */
  tick(): void {
    if (this.readingNow < READ_AT_ONCE) this.next();
  }

  /** The markets that a copy of what was read would stand in. */
  marketsRead(owner: string): readonly string[] {
    const found = this.jobOf(owner)?.found;
    return found ? [...found.positions, ...found.orders].map(({ symbol }) => symbol) : [];
  }

  /** Copies what was read. The reading is its key: a second press, or a call whose answer was lost, finds the copy that is there. */
  copy(owner: string, { reading, over }: AccountCopyWanted, coming = false): UserVenueAccountCopy {
    const job = this.jobOf(owner);
    if (this.deps.standing(owner).copy?.reading === reading) return this.view(owner);
    if (job?.id !== reading || job.state !== 'done') return this.view(owner, 'read_again');
    this.take(job, over, coming);
    return this.view(owner);
  }

  /** Takes the copy back. What was read is forgotten with it, so that no late call copies it again. */
  undo(owner: string, { stands, evenTraded }: AccountCopyUndo, coming = false): UserVenueAccountCopy {
    const { no, traded, moving, owes, before } = this.deps.standing(owner);
    if (String(no) !== stands || before === null) return this.view(owner);
    if (traded && !evenTraded) return this.view(owner, 'has_traded');
    if (owes) return this.view(owner, 'still_owed');
    if (coming || moving) return this.view(owner, 'money_on_its_way');
    this.jobs.delete(owner);
    this.deps.undo(no, before);
    return this.view(owner);
  }

  /** Another account stands there by the person's own wish, so what is still being read never takes its place by itself. */
  forgetReading(owner: string): void {
    this.jobs.delete(owner);
  }

  /** The address goes, here and in the file. The copy stays as it is. */
  forget(owner: string, { stands }: AccountCopyForget): UserVenueAccountCopy {
    const { no, copy } = this.deps.standing(owner);
    if (String(no) !== stands || !copy) return this.view(owner);
    this.jobs.delete(owner);
    this.deps.forget(no);
    return this.view(owner);
  }

  private take(job: Job, over: string | null, coming: boolean): void {
    const standing = this.deps.standing(job.owner);
    if (!job.source || standing.copy?.reading === job.id) return;
    job.refused =
      standing.traded && over !== String(standing.no)
        ? 'has_traded'
        : standing.owes
          ? 'still_owed'
          : coming || standing.moving
            ? 'money_on_its_way'
            : null;
    if (!job.refused) {
      this.deps.take(standing, job.source, job.id);
      this.keepChart(job);
    }
  }

  /** Either the record or the copy can arrive first. Never attach a late record to a replacement or a forgotten copy. */
  private keepChart(job: Job): void {
    if (job.visitor || job.book === null || !job.source?.record || this.jobs.get(job.owner) !== job) return;
    const { no, copy } = this.deps.standing(job.owner);
    if (copy?.reading === job.id) this.deps.keepChart(no, historyOf(job.source.record));
  }

  private next(): void {
    for (const job of this.waiting()) {
      if (this.readingNow >= READ_AT_ONCE) return;
      // Behind the first visitor stand only visitors.
      if (job.visitor && (this.visitorsNow >= VISITORS.atOnce || !this.roomFor('read'))) return;
      job.state = 'reading';
      this.readingNow += 1;
      if (job.visitor) this.visitorsNow += 1;
      void this.run(job);
    }
  }

  private async run(job: Job): Promise<void> {
    const { now, took } = this.deps;
    const began = now();
    try {
      const looked = within<AccountReadFailure | null>(LOOK_MS, this.look(job), () => 'no_answer');
      job.failure = await looked.finally(() => {
        this.readingNow -= 1;
        if (job.visitor) this.visitorsNow -= 1;
      });
      job.state = job.failure ? 'failed' : 'done';
      this.next();
      const read = now();
      if (!job.failure) await this.besides(job);
      took?.('copy', { failure: job.failure, waitedMs: began - job.askedAt, readMs: read - began, besidesMs: now() - read });
      if (job.failure) return;
      if (job.visitor) return;
      const coming = await this.deps.coming(job.owner).catch(() => null);
      // Another address took its place, or they took the copy back: then this one is nobody's wish any more.
      if (this.jobs.get(job.owner) !== job) return;
      if (coming !== null) this.take(job, null, coming);
      else [job.failure, job.state] = ['no_answer', 'failed'];
    } catch (error) {
      job.failure = error instanceof AddressReaderError && error.code !== 'unreadable' ? 'no_answer' : 'unreadable';
      job.state = 'failed';
      this.deps.warn(`a public account was not copied: ${error instanceof Error ? error.message : String(error)}`);
      this.next();
    }
  }

  private async look(job: Job): Promise<AccountReadFailure | null> {
    const failure = await this.lookAt(job, job.address);
    if (failure !== 'nothing_there') return failure;
    // Only the exchange itself can say that nothing is there. An address that only trades for somebody holds nothing either.
    const role = await this.reads.role(job.address);
    if (role.is !== 'trading key') return this.whyEmpty(job, job.address);
    job.byKey = true;
    const ofKey = await this.lookAt(job, role.of);
    return ofKey === 'nothing_there' ? this.whyEmpty(job, role.of) : ofKey;
  }

  private async lookAt(job: Job, address: string): Promise<AccountReadFailure | null> {
    const [there, coins, loans] = await Promise.all([this.reads.account(address), this.reads.coins(), this.reads.loans(address)]);
    const real = withLoans(there, loans, coins);
    if (isEmpty(real)) return 'nothing_there';
    const source = { address, shown: job.book === null, real, coins, volume: null, record: null };
    job.found = this.deps.look(job.visitor ? null : this.deps.standing(job.owner).no, source);
    if (!job.found) return 'nothing_to_copy';
    job.source = source;
    return null;
  }

  private async whyEmpty(job: Job, address: string): Promise<AccountReadFailure> {
    const [{ now }, others] = await Promise.all([this.reads.record(address), this.reads.others(address)]);
    job.others = others;
    return now.worth > DOLLAR_WORTH ? 'nothing_to_copy' : 'nothing_there';
  }

  /** Without them the fees begin at the first tier, and nobody says what is elsewhere. */
  private async besides(job: Job): Promise<void> {
    if (!job.source) return;
    const { address } = job.source;
    const later = (more: Partial<CopySource>) => job.source && (job.source = { ...job.source, ...more });
    if (job.visitor) {
      // Nothing of theirs is copied, so the fee tier isn't asked for, and what is asked goes behind everybody who has an account.
      if (this.roomFor('record'))
        await within(BESIDES_MS, settled(this.reads.record(address, 'past').then((record) => later({ record }))), () => undefined);
      return;
    }
    const record = this.reads.record(address);
    const asked = Promise.allSettled([
      this.reads.volume(address).then((volume) => later({ volume })),
      record.then((record) => {
        later({ record });
        this.keepChart(job);
      }),
      this.reads.others(address).then((others) => (job.others = others)),
      this.deps.past(this.deps.standing(job.owner).no, job.source, record),
      this.deps.books(this.marketsRead(job.owner)),
    ]);
    await within(BESIDES_MS, asked, () => undefined);
  }
}

async function within<T>(ms: number, work: Promise<T>, late: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<T>((take, refuse) => {
    timer = setTimeout(() => {
      try {
        take(late());
      } catch (error) {
        refuse(error);
      }
    }, ms);
  });
  return Promise.race([work, over]).finally(() => clearTimeout(timer));
}

const settled = (work: Promise<unknown>): Promise<unknown> => Promise.allSettled([work]);

/** No wallet's address begins like this. */
const nameOf = (visitor: string): string => `visitor:${visitor}`;

const runs = ({ state }: Job): boolean => state === 'waiting' || state === 'reading';

/**
 * External: what is borrowed lies among an account's coins as if it were its own, and what is lent is in none of them. So both are counted in, as the
 * exchange's own record of the account does. With portfolio margin the coins count them already.
 */
export function withLoans(real: RealAccount, loans: readonly RealLoan[], { named }: RealCoins): RealAccount {
  if (real.money === 'with loans' || loans.length === 0) return real;
  const owing = new Map(loans.map(({ token, total }) => [token, total]));
  const coins = real.coins.map((one) => {
    const more = one.token === null ? undefined : owing.get(one.token);
    if (one.token === null || more === undefined) return one;
    owing.delete(one.token);
    return { ...one, total: one.total + more };
  });
  for (const [token, total] of owing) {
    const name = [...named].find(([, number]) => number === token)?.[0] ?? String(token);
    coins.push({ token, name, total });
  }
  return { ...real, coins };
}

const isEmpty = ({ lists, coins, orders }: RealAccount): boolean =>
  coins.length === 0 && orders.length === 0 && lists.every(({ worth, positions }) => worth === 0n && positions.length === 0);
