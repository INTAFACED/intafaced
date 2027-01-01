import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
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
}

/**
 * What went out lately. A service with a database keeps it there; `TallyFile` is for a program without one. It must hold four things:
 * the sum and the new entry are one step, so that two at once can't both take the last room; an entry is on the disk before anything
 * is sent; the same key counts once; and only a definite no of the other side takes an entry back, never a lost answer.
 */
export interface Tally {
  /**
   * Counts the entry if the total of its purpose over 24 hours stays within `atMost`, or throws and counts nothing. False: an earlier
   * try counted it already.
   */
  take(entry: TallyEntry, atMost: Amount): Promise<boolean>;
  /** The same question, and nothing is counted. */
  fits(entry: TallyEntry, atMost: Amount): Promise<void>;
  giveBack(entry: Pick<TallyEntry, 'purpose' | 'key'>): Promise<void>;
  /** Whether a try counted it, so that it may be on its way or done. */
  counted(entry: Pick<TallyEntry, 'purpose' | 'key'>): Promise<boolean>;
}

const SCHEMA = `CREATE TABLE IF NOT EXISTS taken (
  purpose TEXT NOT NULL, key TEXT NOT NULL, account TEXT NOT NULL, usd TEXT NOT NULL, at_ms INTEGER NOT NULL,
  PRIMARY KEY (purpose, key)) STRICT;
CREATE INDEX IF NOT EXISTS taken_at ON taken (purpose, at_ms);`;

export class TallyFile implements Tally {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    try {
      if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      this.db = new DatabaseSync(path, { timeout: 5_000 });
      this.db.exec('PRAGMA synchronous = FULL');
      this.db.exec(SCHEMA);
    } catch (error) {
      throw this.broken(error);
    }
  }

  async take(entry: TallyEntry, atMost: Amount): Promise<boolean> {
    return this.inOneStep(() => {
      if (this.known(entry)) return false;
      this.hasRoom(entry, atMost);
      this.db
        .prepare('INSERT INTO taken (purpose, key, account, usd, at_ms) VALUES (?, ?, ?, ?, ?)')
        .run(entry.purpose, entry.key, entry.account, formatAmount(entry.usd), entry.atMs);
      return true;
    });
  }

  async fits(entry: TallyEntry, atMost: Amount): Promise<void> {
    this.inOneStep(() => {
      if (!this.known(entry)) this.hasRoom(entry, atMost);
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

  private known(entry: TallyEntry): boolean {
    const row = this.db.prepare('SELECT account, usd FROM taken WHERE purpose = ? AND key = ?').get(entry.purpose, entry.key);
    if (row === undefined) return false;
    if (row.account !== entry.account || compare(parseAmount(String(row.usd)), entry.usd) !== 0)
      throw new RealMoneyRefusedError('key_reused');
    return true;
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
