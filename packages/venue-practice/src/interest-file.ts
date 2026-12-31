import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** The clock is cut into pieces of this length, and each market is noted once in each. */
export const NOTE_EVERY_MS = 5 * MINUTE_MS;
/** As far back as anybody may ask. */
export const MOST_INTEREST_HOURS = 8 * 24;
/** Eight days, and an hour so that the oldest note a reader may ask for is still there. */
const KEPT_MS = (MOST_INTEREST_HOURS + 1) * HOUR_MS;
/** The file never grows beyond this. Eight days of 400 markets are 37 MB. */
const MOST_BYTES = 128 * 1024 * 1024;
const PAGE_BYTES = 4096;
/** How many pieces of the clock a read looks through, all markets together, for one that was away right then. After that it isn't known. */
const LOOKS = 16;
/** A change that counts from less than this ago says nothing yet. */
const LEAST_AGE_MS = MINUTE_MS;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS coins (id INTEGER PRIMARY KEY, coin TEXT NOT NULL UNIQUE, first_ms INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS notes (at_ms INTEGER NOT NULL, coin INTEGER NOT NULL, size TEXT NOT NULL, mark TEXT NOT NULL, PRIMARY KEY (at_ms, coin)) STRICT, WITHOUT ROWID;
`;

export interface InterestNow {
  readonly coin: string;
  /** Contracts open, in the market's own coins. */
  readonly size: string;
  readonly mark: string;
}
export interface InterestThen {
  readonly atMs: number;
  readonly size: string;
  readonly mark: string;
}
export interface KeptInterest {
  /** Each market that wasn't noted yet in these five minutes. */
  note(nowMs: number, markets: () => Iterable<InterestNow>): void;
  /** What each market held about `hours` ago, or at its first note since. A market that isn't here wasn't noted. */
  then(nowMs: number, hours: number): ReadonlyMap<string, InterestThen>;
}

/**
 * How many contracts were open in every market of the real exchange, which tells only how many are open now. In a file of its own, as the closed
 * candles are: it holds only what the exchange publishes to everybody, may be deleted at any time, and no backup needs it.
 *
 * A time in which nothing was read has no note and never gets one. The notes lie by time and not by market: orders are filled in this same process, and
 * so a note is one short piece at the end of the file, and a read is one short piece somewhere in it.
 */
export class InterestFile implements KeptInterest {
  private readonly db: DatabaseSync;
  private readonly nameStmt: StatementSync;
  private readonly insertStmt: StatementSync;
  private readonly trimStmt: StatementSync;
  private readonly beforeStmt: StatementSync;
  private readonly afterStmt: StatementSync;
  private readonly oneStmt: StatementSync;
  /** `firstMs`: when it was noted for the first time. */
  private readonly coins = new Map<string, { readonly id: number; readonly firstMs: number }>();
  /** In which piece of the clock each market was last noted. */
  private readonly noted = new Map<string, number>();
  private readonly answers = new Map<number, { readonly minute: number; readonly value: ReadonlyMap<string, InterestThen> }>();

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(
      `PRAGMA page_size = ${PAGE_BYTES}; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 1000; PRAGMA cache_size = -4000; PRAGMA max_page_count = ${MOST_BYTES / PAGE_BYTES}; ${SCHEMA}`,
    );
    this.nameStmt = this.db.prepare('INSERT INTO coins (coin, first_ms) VALUES (?, ?) RETURNING id');
    this.insertStmt = this.db.prepare('INSERT OR REPLACE INTO notes VALUES (?, ?, ?, ?)');
    this.trimStmt = this.db.prepare('DELETE FROM notes WHERE at_ms < ?');
    this.beforeStmt = this.db.prepare('SELECT * FROM notes WHERE at_ms BETWEEN ? AND ? ORDER BY at_ms DESC LIMIT ?');
    this.afterStmt = this.db.prepare('SELECT * FROM notes WHERE at_ms BETWEEN ? AND ? ORDER BY at_ms LIMIT ?');
    this.oneStmt = this.db.prepare('SELECT * FROM notes WHERE at_ms = ? AND coin = ?');
    for (const { id, coin, first_ms } of this.db.prepare('SELECT * FROM coins').all())
      this.coins.set(String(coin), { id: Number(id), firstMs: Number(first_ms) });
  }

  note(nowMs: number, markets: () => Iterable<InterestNow>): void {
    const piece = Math.floor(nowMs / NOTE_EVERY_MS);
    const due = [...markets()].filter(({ coin }) => this.noted.get(coin) !== piece);
    if (due.length === 0) return;
    // Also when it can't be written: the next try is in the next piece, not every second.
    for (const { coin } of due) this.noted.set(coin, piece);
    const named: string[] = [];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // Room first.
      this.trimStmt.run(nowMs - KEPT_MS);
      for (const { coin, size, mark } of due) {
        let known = this.coins.get(coin);
        if (!known) {
          known = { id: Number(this.nameStmt.get(coin, nowMs)?.id), firstMs: nowMs };
          this.coins.set(coin, known);
          named.push(coin);
        }
        this.insertStmt.run(nowMs, known.id, size, mark);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      for (const coin of named) this.coins.delete(coin);
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw error;
    }
    this.answers.clear();
  }

  then(nowMs: number, hours: number): ReadonlyMap<string, InterestThen> {
    const minute = Math.floor(nowMs / MINUTE_MS);
    const known = this.answers.get(hours);
    if (known?.minute === minute) return known.value;
    const value = this.find(nowMs, hours * HOUR_MS);
    this.answers.set(hours, { minute, value });
    return value;
  }

  /**
   * The last note before that moment. After a gap that one can be much older than what is asked for, and then the first one behind the gap counts. Only
   * markets that were noted since this program started are looked for: of any other it isn't known what is open now.
   */
  private find(nowMs: number, spanMs: number): ReadonlyMap<string, InterestThen> {
    const value = new Map<string, InterestThen>();
    const missing = new Map<number, string>();
    for (const coin of this.noted.keys()) {
      const known = this.coins.get(coin);
      if (known) missing.set(known.id, coin);
    }
    const [wishMs, newestMs, most] = [nowMs - spanMs, nowMs - LEAST_AGE_MS, LOOKS * missing.size];
    const take = (rows: Iterable<Record<string, unknown>>): void => {
      for (const row of rows) {
        const { coin: id, ...then } = noteOf(row);
        const coin = missing.get(id);
        if (coin === undefined) continue;
        value.set(coin, then);
        missing.delete(id);
        if (missing.size === 0) return;
      }
    };
    take(this.beforeStmt.iterate(wishMs - Math.max(2 * NOTE_EVERY_MS, spanMs / 20), wishMs, most));
    for (const [id, coin] of [...missing]) {
      const firstMs = this.coins.get(coin)?.firstMs ?? 0;
      if (firstMs > wishMs && firstMs <= newestMs) take(this.oneStmt.iterate(firstMs, id));
    }
    if (missing.size > 0) take(this.afterStmt.iterate(wishMs + 1, newestMs, most));
    return value;
  }

  close(): void {
    this.db.close();
  }
}

const noteOf = ({ at_ms, coin, size, mark }: Record<string, unknown>) => ({
  coin: Number(coin),
  atMs: Number(at_ms),
  size: String(size),
  mark: String(mark),
});
