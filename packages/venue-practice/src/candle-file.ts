import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { KeptCandles, KeptChart, RealCandle } from '@intafaced/market-reader';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS charts (coin TEXT NOT NULL, bar TEXT NOT NULL, from_ms INTEGER NOT NULL, whole_to_ms INTEGER NOT NULL, PRIMARY KEY (coin, bar)) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS candles (coin TEXT NOT NULL, bar TEXT NOT NULL, open_ms INTEGER NOT NULL, o TEXT NOT NULL, h TEXT NOT NULL, l TEXT NOT NULL, c TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (coin, bar, open_ms)) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS checked (coin TEXT NOT NULL, bar TEXT NOT NULL, whole_to_ms INTEGER NOT NULL, PRIMARY KEY (coin, bar)) STRICT, WITHOUT ROWID;
`;

/**
 * The real market's closed candles in a file of their own, so that a restart reads none of them again. It holds only what the
 * exchange publishes to everybody: it may be deleted at any time, and no backup needs it.
 *
 * `checked` names the charts without half bars, and up to when that was said. A version from before that table writes only the other two, so whatever
 * it kept is doubted again.
 */
export class CandleFile implements KeptCandles {
  private readonly db: DatabaseSync;
  private readonly loadChartsStmt: StatementSync;
  private readonly loadCandlesStmt: StatementSync;
  private readonly insertCandleStmt: StatementSync;
  private readonly trimCandlesStmt: StatementSync;
  private readonly upsertChartStmt: StatementSync;
  private readonly checkedStmt: StatementSync;
  private readonly doubtedStmt: StatementSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(
      `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA cache_size = -32000; PRAGMA temp_store = MEMORY; ${SCHEMA}`,
    );
    this.loadChartsStmt = this.db.prepare(
      'SELECT c.bar, c.from_ms, c.whole_to_ms, k.coin IS NULL AS doubted FROM charts c LEFT JOIN checked k ON k.coin = c.coin AND k.bar = c.bar AND k.whole_to_ms = c.whole_to_ms WHERE c.coin = ?',
    );
    this.loadCandlesStmt = this.db.prepare('SELECT open_ms, o, h, l, c, v FROM candles WHERE coin = ? AND bar = ? ORDER BY open_ms');
    this.insertCandleStmt = this.db.prepare('INSERT OR REPLACE INTO candles VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    this.trimCandlesStmt = this.db.prepare('DELETE FROM candles WHERE coin = ? AND bar = ? AND open_ms < ?');
    this.upsertChartStmt = this.db.prepare('INSERT OR REPLACE INTO charts VALUES (?, ?, ?, ?)');
    this.checkedStmt = this.db.prepare('INSERT OR REPLACE INTO checked VALUES (?, ?, ?)');
    this.doubtedStmt = this.db.prepare('DELETE FROM checked WHERE coin = ? AND bar = ?');
  }

  load(coin: string): readonly KeptChart[] {
    return this.loadChartsStmt.all(coin).map(({ bar, from_ms, whole_to_ms, doubted }) => ({
      coin,
      interval: String(bar),
      fromMs: Number(from_ms),
      wholeToMs: Number(whole_to_ms),
      rows: this.loadCandlesStmt.all(coin, String(bar)).map((row): RealCandle => ({
        openMs: Number(row.open_ms),
        open: String(row.o),
        high: String(row.h),
        low: String(row.l),
        close: String(row.c),
        volume: String(row.v),
      })),
      ...(doubted ? { doubted: true } : {}),
    }));
  }

  save(charts: readonly KeptChart[]): void {
    if (charts.length === 0) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const { coin, interval, fromMs, wholeToMs, rows, doubted } of charts) {
        for (const r of rows) this.insertCandleStmt.run(coin, interval, r.openMs, r.open, r.high, r.low, r.close, r.volume);
        this.trimCandlesStmt.run(coin, interval, fromMs);
        this.upsertChartStmt.run(coin, interval, fromMs, wholeToMs);
        if (doubted) this.doubtedStmt.run(coin, interval);
        else this.checkedStmt.run(coin, interval, wholeToMs);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}
