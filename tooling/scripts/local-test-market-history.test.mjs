import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { DEFAULT_SYMBOLS, HISTORY_SYMBOLS } from './local-test-market.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const JOURNEYS = join(ROOT, 'apps/customer/tests/real-app');

const READS_PAST = /candle|ohlcv|kline|chart|tape|\/trades\//i;

export function pastMarketsRead(src, symbols = DEFAULT_SYMBOLS) {
  if (!READS_PAST.test(src)) return [];
  const spot = symbols.filter((s) => !s.includes(':'));
  return spot.filter((s) => {
    const [base, quote] = s.split('/');
    return new RegExp(`(^|[^A-Za-z])${base}[/-]${quote}(?![A-Za-z:/-])`, 'i').test(src);
  });
}

export function historySymbolsJourneysRead(files, history = HISTORY_SYMBOLS) {
  const missing = [];
  for (const [file, src] of files) for (const s of pastMarketsRead(src)) if (!history.includes(s)) missing.push(`${file}: ${s}`);
  return missing;
}

test('every spot market a journey reads the past of gets history', () => {
  const files = readdirSync(JOURNEYS)
    .filter((f) => f.endsWith('.pw.mjs'))
    .map((f) => [f, readFileSync(join(JOURNEYS, f), 'utf8')]);
  assert.ok(files.length > 100, `read ${files.length} journey files`);
  assert.ok(
    files.some(([, src]) => pastMarketsRead(src).includes('BTC/USDT')),
    'some journey charts BTC/USDT',
  );
  assert.deepEqual(historySymbolsJourneysRead(files), []);
});

test('history markets are default spot markets', () => {
  for (const s of HISTORY_SYMBOLS) {
    assert.ok(DEFAULT_SYMBOLS.includes(s), `${s} is a default market`);
    assert.ok(!s.includes(':'), `${s} is spot`);
  }
});

test('a journey charting a market history leaves out is named (planted fault)', () => {
  const planted = [['J-planted.pw.mjs', "await page.goto('/charts'); const c = await candles('ETH/BTC', '15m');"]];
  assert.deepEqual(historySymbolsJourneysRead(planted), ['J-planted.pw.mjs: ETH/BTC']);
  assert.deepEqual(historySymbolsJourneysRead([['J-trades-only.pw.mjs', "await buy('ETH/BTC');"]]), [], 'trading a market reads no past');
  assert.deepEqual(pastMarketsRead("chart of 'BTC/USDT:USDT'"), [], 'the perpetual is not the spot market');
  assert.deepEqual(pastMarketsRead("await page.goto('/charts/eth-btc')"), ['ETH/BTC'], 'a route names the market too');
  assert.deepEqual(pastMarketsRead("getByTestId('chart-ETH-USDC')"), ['ETH/USDC'], 'so does a test id');
});
