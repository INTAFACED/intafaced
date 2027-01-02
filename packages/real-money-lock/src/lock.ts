import { readFileSync } from 'node:fs';
import { compare, formatAmount, ZERO, type Amount } from '@intafaced/money-math';
import { RealMoneyRefusedError } from './refused.js';
import type { RealMoneyPurpose, RealMoneyRelease } from './release.js';
import { foundersFromSetting, parseSignedRelease, signedByBoth } from './signed.js';
import type { Tally } from './tally.js';

export const REAL_MONEY_RELEASE_FILE = 'REAL_MONEY_RELEASE_FILE';
export const REAL_MONEY_FOUNDERS = 'REAL_MONEY_FOUNDERS';
/** The image writes it while it is built. No setting can name another commit. */
const BUILT_FROM = new URL('../../../.built-from', import.meta.url);

export interface RealMoneyLockOptions {
  readonly tally: Tally;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly clock?: () => Date;
  /** For tests. Left out, both are read from the disk. */
  readonly builtFrom?: () => string | null;
  readonly readRelease?: (path: string) => string | null;
  /**
   * Start although the release has ended, so that people can still close, cancel and take their money out. Everything that
   * opens is refused then, as `release_ended`. Any other fault still stops the start.
   */
  readonly evenIfEnded?: boolean;
}

/** One move that puts real money to work. What closes, cancels or brings money home never asks the lock. */
export interface RealMoneyMove {
  readonly purpose: RealMoneyPurpose;
  readonly key: string;
  /** Which signature this is, where the other side could take two under one name. */
  readonly signed?: string;
  readonly account: string;
  /** What it is worth in US dollars, rounded up. Null: nobody knows, and then it is refused. */
  readonly usd: Amount | null;
}

const fromDisk = (path: string | URL): string | null => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

/**
 * Whether this very build may move real money. It reads the release anew for every move: a file that is taken away, replaced or has
 * ended shuts at once, without a restart.
 */
export class RealMoneyLock {
  private constructor(private readonly options: RealMoneyLockOptions) {}

  /** Throws a `RealMoneyRefusedError` unless everything about the release holds now. Call it before anything else starts. */
  static async open(options: RealMoneyLockOptions): Promise<RealMoneyLock> {
    const lock = new RealMoneyLock(options);
    try {
      await lock.release();
    } catch (error) {
      if (!(options.evenIfEnded === true && error instanceof RealMoneyRefusedError && error.reason === 'release_ended')) throw error;
    }
    return lock;
  }

  /** The release as it holds this moment. */
  async release(): Promise<RealMoneyRelease> {
    const env = this.options.env ?? process.env;
    if (env.APP_ENV !== 'prod' || (env.INTAFACED_BETA_POSTURE ?? '').trim() !== '') throw new RealMoneyRefusedError('not_production');
    const builtFrom = (this.options.builtFrom ?? (() => fromDisk(BUILT_FROM)))()?.trim() ?? '';
    if (!/^[0-9a-f]{40}$/.test(builtFrom)) throw new RealMoneyRefusedError('build_unknown');
    const founders = foundersFromSetting(env[REAL_MONEY_FOUNDERS]);
    const path = (env[REAL_MONEY_RELEASE_FILE] ?? '').trim();
    if (path === '') throw new RealMoneyRefusedError('release_missing', `${REAL_MONEY_RELEASE_FILE} is not set`);
    const release = await signedByBoth(parseSignedRelease((this.options.readRelease ?? fromDisk)(path)), founders);
    if (release.commit !== builtFrom) throw new RealMoneyRefusedError('other_build');
    if (this.now().getTime() >= release.endsAt.getTime()) throw new RealMoneyRefusedError('release_ended');
    return release;
  }

  /** Before something is prepared for a signature: says no early, and counts nothing. */
  async check(move: RealMoneyMove): Promise<void> {
    const { entry, release } = await this.judged(move);
    await this.options.tally.fits(entry, release.largestPerDay);
  }

  /**
   * Right before the signed move goes out: counts it, on the disk, and throws if it may not go. Asked again for the same key within
   * 24 hours it counts once. False: an earlier try was counted. Whatever happens next stays counted, a lost answer too, until `giveBack`.
   */
  async take(move: RealMoneyMove): Promise<boolean> {
    const { entry, release } = await this.judged(move);
    return await this.options.tally.take(entry, release.largestPerDay);
  }

  /**
   * Only once the other side definitely refused the move, so that it can never happen, and only by the try for which
   * `take` said true: an earlier one may still be on its way. Never after a lost answer.
   */
  async giveBack(move: Pick<RealMoneyMove, 'purpose' | 'key'>): Promise<void> {
    await this.options.tally.giveBack(move);
  }

  /**
   * After `take` said no: whether an earlier try of the same move was counted. Then it may have gone out, and "refused" would be wrong;
   * ask the other side what became of it.
   */
  async counted(move: Pick<RealMoneyMove, 'purpose' | 'key'>): Promise<boolean> {
    return await this.options.tally.counted(move);
  }

  private async judged(move: RealMoneyMove) {
    const release = await this.release();
    const account = move.account.toLowerCase();
    if (!release.allows.includes(move.purpose)) throw new RealMoneyRefusedError('not_allowed', move.purpose);
    if (!release.accounts.includes(account)) throw new RealMoneyRefusedError('account_not_allowed');
    if (move.usd === null || compare(move.usd, ZERO) <= 0) throw new RealMoneyRefusedError('amount_unknown');
    if (compare(move.usd, release.largest) > 0)
      throw new RealMoneyRefusedError('above_largest', `${formatAmount(move.usd)} of at most ${formatAmount(release.largest)} USD`);
    const { purpose, key, signed, usd } = move;
    return { release, entry: { purpose, key, account, usd, atMs: this.now().getTime(), ...(signed === undefined ? {} : { signed }) } };
  }

  private now(): Date {
    return (this.options.clock ?? (() => new Date()))();
  }
}
