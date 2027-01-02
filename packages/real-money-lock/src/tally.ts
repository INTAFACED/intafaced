import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { add, compare, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/money-math';
import { RealMoneyRefusedError } from './refused.js';
import type { RealMoneyPurpose } from './release.js';

export const TALLY_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface TallyEntry {
  readonly purpose: RealMoneyPurpose;
  /** What this move is for, the same on every try: an order's own id at the exchange, or the payment's. Never random. */
  readonly key: string;
  readonly account: string;
  readonly usd: Amount;
  readonly atMs: number;
  /** The signature it goes out with. A second one under the same name is never let through: the first may have gone out. */
  readonly signed?: string;
}

/**
 * What went out lately. A service with a database keeps it there; `TallyFile` is for a program without one. It must hold four things:
 * the sum and the new entry are one step, so that two at once can't both take the last room; an entry is on the disk before anything
 * is sent; the same key counts once in 24 hours; and only a definite no of the other side takes an entry back, never a lost answer.
 */
export interface Tally {
  /**
   * Counts the entry if the total of its purpose over 24 hours stays within `atMost`, or throws and counts nothing. False: an earlier
   * try counted it already. One that was counted longer ago no longer fills the day, so it needs room again and counts from now.
   */
  take(entry: TallyEntry, atMost: Amount): Promise<boolean>;
  /** The same question, and nothing is counted. */
  fits(entry: TallyEntry, atMost: Amount): Promise<void>;
  giveBack(entry: Pick<TallyEntry, 'purpose' | 'key'>): Promise<void>;
  /** Whether a try counted it, so that it may be on its way or done. */
  counted(entry: Pick<TallyEntry, 'purpose' | 'key'>): Promise<boolean>;
}

export type CountedBefore = 'never' | 'counted' | 'longer_ago';

/** What an entry under the same key says about this try. For every tally, wherever it is kept. */
export function countedBefore(row: Pick<TallyEntry, 'account' | 'usd' | 'atMs' | 'signed'> | null, entry: TallyEntry): CountedBefore {
  if (row === null) return 'never';
  if (row.account !== entry.account || row.signed !== entry.signed || compare(row.usd, entry.usd) !== 0)
    throw new RealMoneyRefusedError('key_reused');
  return row.atMs > entry.atMs - TALLY_WINDOW_MS ? 'counted' : 'longer_ago';
}

const SCHEMA = `CREATE TABLE IF NOT EXISTS taken (
  purpose TEXT NOT NULL, key TEXT NOT NULL, account TEXT NOT NULL, usd TEXT NOT NULL, at_ms INTEGER NOT NULL, signed TEXT,
  PRIMARY KEY (purpose, key)) STRICT;
CREATE INDEX IF NOT EXISTS taken_at ON taken (purpose, at_ms);`;

export class TallyFile implements Tally {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    try {
      // External: SQLite reads `file:…` as an address, and some of those keep nothing. Written out from the root it is always a file.
      const at = path === ':memory:' ? path : resolve(path);
      if (at !== ':memory:') mkdirSync(dirname(at), { recursive: true, mode: 0o700 });
      this.db = new DatabaseSync(at, { timeout: 5_000 });
      this.db.exec('PRAGMA synchronous = FULL');
      this.db.exec(SCHEMA);
    } catch (error) {
      throw this.broken(error);
    }
  }

  async take(entry: TallyEntry, atMost: Amount): Promise<boolean> {
    return this.inOneStep(() => {
      const before = this.before(entry);
      if (before === 'counted') return false;
      this.hasRoom(entry, atMost);
      this.db
        .prepare(
          `INSERT INTO taken (purpose, key, account, usd, at_ms, signed) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (purpose, key) DO UPDATE SET at_ms = excluded.at_ms`,
        )
        .run(entry.purpose, entry.key, entry.account, formatAmount(entry.usd), entry.atMs, entry.signed ?? null);
      return before === 'never';
    });
  }

  async fits(entry: TallyEntry, atMost: Amount): Promise<void> {
    this.inOneStep(() => {
      if (this.before(entry) !== 'counted') this.hasRoom(entry, atMost);
    });
  }

  async giveBack({ purpose, key }: Pick<TallyEntry, 'purpose' | 'key'>): Promise<void> {
    this.inOneStep(() => void this.db.prepare('DELETE FROM taken WHERE purpose = ? AND key = ?').run(purpose, key));
  }

  async counted({ purpose, key }: Pick<TallyEntry, 'purpose' | 'key'>): Promise<boolean> {
    return this.inOneStep(() => this.db.prepare('SELECT 1 FROM taken WHERE purpose = ? AND key = ?').get(purpose, key) !== undefined);
  }

  close(): void {
    this.db.close();
  }

  private before(entry: TallyEntry): CountedBefore {
    const row = this.db
      .prepare('SELECT account, usd, at_ms, signed FROM taken WHERE purpose = ? AND key = ?')
      .get(entry.purpose, entry.key);
    return countedBefore(
      row === undefined
        ? null
        : {
            account: String(row.account),
            usd: parseAmount(String(row.usd)),
            atMs: Number(row.at_ms),
            ...(row.signed === null ? {} : { signed: String(row.signed) }),
          },
      entry,
    );
  }

  private hasRoom(entry: TallyEntry, atMost: Amount): void {
    const rows = this.db.prepare('SELECT usd FROM taken WHERE purpose = ? AND at_ms > ?').all(entry.purpose, entry.atMs - TALLY_WINDOW_MS);
    const before = rows.reduce((sum, row) => add(sum, parseAmount(String(row.usd))), ZERO);
    if (compare(add(before, entry.usd), atMost) > 0)
      throw new RealMoneyRefusedError('day_total_reached', `${formatAmount(before)} of ${formatAmount(atMost)} USD is taken`);
  }

  private inOneStep<T>(work: () => T): T {
    try {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const done = work();
        this.db.exec('COMMIT');
        return done;
      } catch (error) {
        if (this.db.isTransaction) this.db.exec('ROLLBACK');
        throw error;
      }
    } catch (error) {
      throw error instanceof RealMoneyRefusedError ? error : this.broken(error);
    }
  }

  private broken(error: unknown): RealMoneyRefusedError {
    return new RealMoneyRefusedError('tally_unreadable', error instanceof Error ? error.message : String(error));
  }
}
