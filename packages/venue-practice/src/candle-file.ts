import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { KeptCandles, KeptChart, RealCandle } from '@intafaced/market-reader';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS charts (coin TEXT NOT NULL, bar TEXT NOT NULL, from_ms INTEGER NOT NULL, whole_to_ms INTEGER NOT NULL, PRIMARY KEY (coin, bar)) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS candles (coin TEXT NOT NULL, bar TEXT NOT NULL, open_ms INTEGER NOT NULL, o TEXT NOT NULL, h TEXT NOT NULL, l TEXT NOT NULL, c TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (coin, bar, open_ms)) STRICT, WITHOUT ROWID;
`;

/**
 * The real market's closed candles in a file of their own, so that a restart reads none of them again. It holds only what the
 * exchange publishes to everybody: it may be deleted at any time, and no backup needs it.
 */
export class CandleFile implements KeptCandles {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; ${SCHEMA}`);
  }

  load(coin: string): readonly KeptChart[] {
    const rows = this.db.prepare('SELECT open_ms, o, h, l, c, v FROM candles WHERE coin = ? AND bar = ? ORDER BY open_ms');
    return this.db
      .prepare('SELECT bar, from_ms, whole_to_ms FROM charts WHERE coin = ?')
      .all(coin)
      .map(({ bar, from_ms, whole_to_ms }) => ({
        coin,
        interval: String(bar),
        fromMs: Number(from_ms),
        wholeToMs: Number(whole_to_ms),
        rows: rows.all(coin, String(bar)).map((row): RealCandle => ({
          openMs: Number(row.open_ms),
          open: String(row.o),
          high: String(row.h),
          low: String(row.l),
          close: String(row.c),
          volume: String(row.v),
        })),
      }));
  }

  save(charts: readonly KeptChart[]): void {
    if (charts.length === 0) return;
    const row = this.db.prepare('INSERT OR REPLACE INTO candles VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const older = this.db.prepare('DELETE FROM candles WHERE coin = ? AND bar = ? AND open_ms < ?');
    const chart = this.db.prepare('INSERT OR REPLACE INTO charts VALUES (?, ?, ?, ?)');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const { coin, interval, fromMs, wholeToMs, rows } of charts) {
        for (const r of rows) row.run(coin, interval, r.openMs, r.open, r.high, r.low, r.close, r.volume);
        older.run(coin, interval, fromMs);
        chart.run(coin, interval, fromMs, wholeToMs);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}
