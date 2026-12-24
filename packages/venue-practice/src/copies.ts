import { parseAmount } from '@intafaced/ledger-client/money';
import { AddressReader, AddressReaderError, type RealAccount } from '@intafaced/address-reader';
import type {
  AccountCopyForget,
  AccountCopyFrom,
  AccountCopyMade,
  AccountCopyRefusal,
  AccountCopyUndo,
  AccountCopyWanted,
  AccountFound,
  AccountReadFailure,
  AccountReading,
  UserVenueAccountCopy,
} from '@intafaced/venue-contracts';
import { besides, type CopySource } from './copy.js';

export type AddressReads = Pick<AddressReader, 'account' | 'coins' | 'volume' | 'total' | 'role' | 'others'>;

/** The account a person has here right now. */
export interface Standing {
  readonly no: number;
  /** They did something of their own on it. */
  readonly traded: boolean;
  /** Dollars are on their way to it or from it. */
  readonly moving: boolean;
  readonly copy: AccountCopyMade | null;
  /** The account that comes back when that copy is taken back. */
  readonly before: number | null;
}

export interface CopiesDeps {
  readonly now: () => number;
  readonly standing: (owner: string) => Standing;
  /** What the copy would hold, with nothing written. Null: nothing that could be copied. */
  readonly look: (no: number, source: CopySource) => AccountFound | null;
  /** Opens the copy in place of this account, whole and at once. */
  readonly take: (standing: Standing, source: CopySource, reading: string) => void;
  readonly undo: (no: number, before: number) => void;
  readonly forget: (no: number) => void;
  /** The address behind a borrowed book, or null when it is gone. */
  readonly bookOf: (id: string) => string | null;
  readonly warn: (message: string) => void;
}

/** External: the exchange answers one internet address about at most ten people at a time. */
const READ_AT_ONCE = 5;
const LINE_MOST = 200;
/** What was read is shown and may be copied for this long. Prices go on without it, so an older one would not be what they see. */
const KEPT_MS = 15 * 60_000;
const KEPT_MOST = 1_000;
/** The fee tier and what is elsewhere come after the reading. Nobody waits longer for them than this. */
const BESIDES_MS = 2_000;
/** A reading that takes longer has failed, so that it holds up nobody who waits behind it. */
const LOOK_MS = 15_000;
const DOLLAR_WORTH = parseAmount('1');

interface Job {
  readonly id: string;
  readonly owner: string;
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
}

/**
 * Who reads which public account, a few at a time, and what they saw. That is only remembered here. The copy itself is one change of the
 * file, so a stop at any moment leaves either the account as it was or the whole copy. The address stands in no log.
 */
export class AccountCopies {
  private readonly jobs = new Map<string, Job>();
  private readonly since: number;
  private asked = 0;
  private readingNow = 0;

  constructor(
    private readonly reads: AddressReads,
    private readonly deps: CopiesDeps,
  ) {
    this.since = deps.now();
  }

  view(owner: string, refused: AccountCopyRefusal | null = null): UserVenueAccountCopy {
    const { no, traded, copy } = this.deps.standing(owner);
    const job = this.jobOf(owner);
    return { reading: job && this.readingOf(job), stands: String(no), traded, copy, refused: refused ?? job?.refused ?? null };
  }

  private jobOf(owner: string): Job | null {
    const job = this.jobs.get(owner);
    if (job && this.deps.now() - job.askedAt > KEPT_MS && !runs(job)) this.jobs.delete(owner);
    return this.jobs.get(owner) ?? null;
  }

  /** Somebody of ours asked for this address a moment ago. */
  pasted(address: string): boolean {
    return [...this.jobs.values()].some((job) => job.address === address && job.book === null);
  }

  private waiting(): Job[] {
    return [...this.jobs.values()].filter(({ state }) => state === 'waiting');
  }

  private readingOf(job: Job): AccountReading {
    const { id, state, failure, byKey, others, found, source } = job;
    const elsewhere = found && source?.total != null ? besides(source.total.worth, found.there) : null;
    const ahead = Math.max(0, this.waiting().indexOf(job));
    if (job.book !== null) return { id, state, ahead, failure, byKey: false, others: [], found: state === 'done' && found ? found : null };
    return { id, state, ahead, failure, byKey, others, found: state === 'done' && found ? { ...found, elsewhere } : null };
  }

  /** The same address again while it is being read is the same wish. Another one takes its place. */
  read(owner: string, from: AccountCopyFrom): UserVenueAccountCopy {
    const book = 'book' in from ? from.book : null;
    const address = 'book' in from ? this.deps.bookOf(from.book) : AddressReader.address(from.address);
    const before = this.jobOf(owner);
    if (before && runs(before) && before.address === address && before.book === book) return this.view(owner);
    this.jobs.delete(owner);
    const failure = address === null ? 'not_an_address' : this.waiting().length >= LINE_MOST ? 'too_many_waiting' : null;
    this.jobs.set(owner, {
      id: `${this.since}-${++this.asked}`,
      owner,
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
    });
    for (const [other, job] of this.jobs) {
      if (this.jobs.size <= KEPT_MOST) break;
      if (!runs(job)) this.jobs.delete(other);
    }
    this.next();
    return this.view(owner);
  }

  /** Copies what was read. The reading is its key: a second press, or a call whose answer was lost, finds the copy that is there. */
  copy(owner: string, { reading, over }: AccountCopyWanted): UserVenueAccountCopy {
    const job = this.jobOf(owner);
    if (this.deps.standing(owner).copy?.reading === reading) return this.view(owner);
    if (job?.id !== reading || job.state !== 'done') return this.view(owner, 'read_again');
    this.take(job, over);
    return this.view(owner);
  }

  /** Takes the copy back. What was read is forgotten with it, so that no late call copies it again. */
  undo(owner: string, { stands, evenTraded }: AccountCopyUndo): UserVenueAccountCopy {
    const { no, traded, moving, before } = this.deps.standing(owner);
    if (String(no) !== stands || before === null) return this.view(owner);
    if (traded && !evenTraded) return this.view(owner, 'has_traded');
    if (moving) return this.view(owner, 'money_on_its_way');
    this.jobs.delete(owner);
    this.deps.undo(no, before);
    return this.view(owner);
  }

  /** The address goes, here and in the file. The copy stays as it is. */
  forget(owner: string, { stands }: AccountCopyForget): UserVenueAccountCopy {
    const { no, copy } = this.deps.standing(owner);
    if (String(no) !== stands || !copy) return this.view(owner);
    this.jobs.delete(owner);
    this.deps.forget(no);
    return this.view(owner);
  }

  private take(job: Job, over: string | null): void {
    const standing = this.deps.standing(job.owner);
    if (!job.source || standing.copy?.reading === job.id) return;
    job.refused = standing.traded && over !== String(standing.no) ? 'has_traded' : standing.moving ? 'money_on_its_way' : null;
    if (!job.refused) this.deps.take(standing, job.source, job.id);
  }

  private next(): void {
    for (const job of this.waiting()) {
      if (this.readingNow >= READ_AT_ONCE) return;
      job.state = 'reading';
      this.readingNow += 1;
      void this.run(job);
    }
  }

  private async run(job: Job): Promise<void> {
    try {
      const looked = within<AccountReadFailure | null>(LOOK_MS, this.look(job), () => 'no_answer');
      job.failure = await looked.finally(() => (this.readingNow -= 1));
      job.state = job.failure ? 'failed' : 'done';
      this.next();
      if (job.failure) return;
      await this.besides(job);
      // Another address took its place, or they took the copy back: then this one is nobody's wish any more.
      if (this.jobs.get(job.owner) === job) this.take(job, null);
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
    const [real, coins] = await Promise.all([this.reads.account(address), this.reads.coins()]);
    if (isEmpty(real)) return 'nothing_there';
    const source = { address, shown: job.book === null, real, coins, volume: null, total: null };
    job.found = this.deps.look(this.deps.standing(job.owner).no, source);
    if (!job.found) return 'nothing_to_copy';
    job.source = source;
    return null;
  }

  private async whyEmpty(job: Job, address: string): Promise<AccountReadFailure> {
    const [total, others] = await Promise.all([this.reads.total(address), this.reads.others(address)]);
    job.others = others;
    return total.worth > DOLLAR_WORTH ? 'nothing_to_copy' : 'nothing_there';
  }

  /** Without them the fees begin at the first tier, and nobody says what is elsewhere. */
  private async besides(job: Job): Promise<void> {
    if (!job.source) return;
    const { address } = job.source;
    const later = (more: Partial<CopySource>) => job.source && (job.source = { ...job.source, ...more });
    const asked = Promise.allSettled([
      this.reads.volume(address).then((volume) => later({ volume })),
      this.reads.total(address).then((total) => later({ total })),
      this.reads.others(address).then((others) => (job.others = others)),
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

const runs = ({ state }: Job): boolean => state === 'waiting' || state === 'reading';

const isEmpty = ({ lists, coins, orders }: RealAccount): boolean =>
  coins.length === 0 && orders.length === 0 && lists.every(({ worth, positions }) => worth === 0n && positions.length === 0);
