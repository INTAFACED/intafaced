import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { RealCandle } from '@intafaced/market-reader';
import { CandleFile } from './candle-file.js';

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
  const dir = mkdtempSync(join(tmpdir(), 'candle-file-'));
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
