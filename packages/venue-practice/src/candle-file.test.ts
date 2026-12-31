import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import type { RealCandle } from '@intafaced/market-reader';
import { CandleFile } from './candle-file.js';
import { ownDir } from './workspace.testkit.js';

const bar = (openMs: number, close = '1'): RealCandle => ({
  openMs,
  open: '1',
  high: close,
  low: '1',
  close,
  volume: '1',
});

// Catches: broken cached SQLite prepared statements or PRAGMA setup corrupting incremental backfill writes, trimming, or
// restart reloads; types and lint cannot verify runtime SQLite statement reuse across saves and loads.
it('reuses cached statements across incremental saves, backfills, trims, and reloads', () => {
  const dir = ownDir('candle-file-');
  const path = join(dir, 'candles.sqlite');
  let file: CandleFile | null = new CandleFile(path);
  try {
    file.save([
      {
        coin: 'BTC',
        interval: '1m',
        fromMs: 1_000,
        wholeToMs: 3_000,
        rows: [bar(1_000), bar(2_000), bar(3_000)],
      },
    ]);
    expect(file.load('BTC')).toEqual([
      {
        coin: 'BTC',
        interval: '1m',
        fromMs: 1_000,
        wholeToMs: 3_000,
        rows: [bar(1_000), bar(2_000), bar(3_000)],
      },
    ]);

    // Incremental backfill writes only older rows while keeping existing ones intact.
    file.save([
      {
        coin: 'BTC',
        interval: '1m',
        fromMs: 0,
        wholeToMs: 3_000,
        rows: [bar(0), bar(500)],
      },
    ]);
    expect(file.load('BTC')[0]?.rows.map((row) => row.openMs)).toEqual([0, 500, 1_000, 2_000, 3_000]);

    // Forward save with a newer fromMs trims older rows and persists across reopen.
    file.save([
      {
        coin: 'BTC',
        interval: '1m',
        fromMs: 1_000,
        wholeToMs: 4_000,
        rows: [bar(4_000, '2')],
      },
    ]);
    file.close();
    file = null;

    file = new CandleFile(path);
    expect(file.load('BTC')).toEqual([
      {
        coin: 'BTC',
        interval: '1m',
        fromMs: 1_000,
        wholeToMs: 4_000,
        rows: [bar(1_000), bar(2_000), bar(3_000), bar(4_000, '2')],
      },
    ]);
  } finally {
    file?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches: a file from before half bars were found being trusted, so that they never heal, or everything in it being read anew at every start; and
// what an older version writes after a step back being taken for checked.
it('doubts what a version without the check has kept, until it was checked', () => {
  const dir = ownDir('candle-file-');
  const path = join(dir, 'candles.sqlite');
  const old = (sql: string) => {
    const db = new DatabaseSync(path);
    db.exec(sql);
    db.close();
  };
  const withFile = <T>(use: (file: CandleFile) => T): T => {
    const file = new CandleFile(path);
    try {
      return use(file);
    } finally {
      file.close();
    }
  };
  const doubted = () => withFile((file) => file.load('BTC').map((chart) => chart.doubted ?? false));
  const chart = { coin: 'BTC', interval: '1h', fromMs: 1_000, wholeToMs: 2_500, rows: [bar(1_000)] };
  try {
    old(`
      CREATE TABLE charts (coin TEXT NOT NULL, bar TEXT NOT NULL, from_ms INTEGER NOT NULL, whole_to_ms INTEGER NOT NULL, PRIMARY KEY (coin, bar)) STRICT, WITHOUT ROWID;
      CREATE TABLE candles (coin TEXT NOT NULL, bar TEXT NOT NULL, open_ms INTEGER NOT NULL, o TEXT NOT NULL, h TEXT NOT NULL, l TEXT NOT NULL, c TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (coin, bar, open_ms)) STRICT, WITHOUT ROWID;
      INSERT INTO charts VALUES ('BTC', '1h', 1000, 2000);
      INSERT INTO candles VALUES ('BTC', '1h', 1000, '1', '1', '1', '1', '1');`);
    expect(doubted()).toEqual([true]);
    withFile((file) => file.save([{ ...chart, doubted: true }]));
    expect(doubted()).toEqual([true]);
    withFile((file) => file.save([chart]));
    expect(doubted()).toEqual([false]);
    old("INSERT OR REPLACE INTO charts VALUES ('BTC', '1h', 1000, 3000)");
    expect(doubted()).toEqual([true]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
