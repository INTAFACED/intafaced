import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { RealTrade } from '@intafaced/market-reader';
import { tapeCandles } from './candles.js';
import { HOUR_MS, packHour, placeOf } from './hour.js';
import { TradeTape, type TapeOptions } from './tape.js';

const H = Date.UTC(2027, 0, 2, 10);
const dirs: string[] = [];
const tapes: TradeTape[] = [];
afterEach(async () => {
  for (const tape of tapes.splice(0)) await tape.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

let number = 0;
const trade = (timeMs: number, px = '100', sz = '1', takerSide: RealTrade['takerSide'] = 'buy', id = `${++number}`): RealTrade => ({
  id,
  px,
  sz,
  takerSide,
  timeMs,
});

function world() {
  const dir = mkdtempSync(path.join(tmpdir(), 'tape-'));
  dirs.push(dir);
  const at = { now: H };
  const warned: string[] = [];
  const start = (more: Partial<TapeOptions> = {}) => {
    const tape = new TradeTape({ dir, warn: (line) => warned.push(line), clock: () => at.now, ...more });
    tapes.push(tape);
    return tape;
  };
  /** Another market trades, so the line is alive and everything before is there. */
  const beat = (tape: TradeTape, timeMs: number) => {
    at.now = timeMs + 1_500;
    tape.onEach('BEAT', [trade(timeMs + 1_500)]);
  };
  const read = (fromMs: number, toMs: number, seconds = 1, coin = 'BTC') => tapeCandles(dir, { coin, seconds, fromMs, toMs }, at.now);
  return { dir, at, warned, start, beat, read };
}

it('makes exact candles, with what was bought and sold at each price', async () => {
  const { dir, at, start, beat, read } = world();
  const tape = start();
  tape.onHears('BTC', H);
  tape.onEach('BTC', [trade(H + 1, '100.1', '0.1'), trade(H + 2, '100.3', '0.2', 'sell'), trade(H + 2, '100.1', '0.7', 'sell')]);
  tape.onEach('BTC', [trade(H + 4_999, '99.9', '0.000000000000000001')]);
  tape.onEach('BTC', [trade(H + 5_000, '100', '3')]);
  beat(tape, H + 20_000);
  await tape.close();
  const { candles, gaps } = await tapeCandles(dir, { coin: 'BTC', seconds: 5, fromMs: H, toMs: H + 20_000, byPrice: true }, at.now);
  expect(gaps).toEqual([]);
  expect(candles).toHaveLength(2);
  expect(candles[0]).toEqual({
    openMs: H,
    open: '100.1',
    high: '100.3',
    low: '99.9',
    close: '99.9',
    volume: '1.000000000000000001',
    bought: '0.100000000000000001',
    sold: '0.9',
    trades: 4,
    whole: true,
    prices: [
      { price: '99.9', bought: '0.000000000000000001', sold: '0' },
      { price: '100.1', bought: '0.1', sold: '0.7' },
      { price: '100.3', bought: '0', sold: '0.2' },
    ],
  });
  expect((await read(H, H + 20_000)).candles.map((c) => c.openMs - H)).toEqual([0, 4_000, 5_000]);
});

// Catches: a restart that looks like a quiet market, and a trade that counts twice because it came again after it.
it('leaves a gap over a restart, and closes it with what the exchange tells again', async () => {
  const { start, beat, read } = world();
  const one = start();
  one.onHears('BTC', H);
  one.onHears('ETH', H);
  const [early, late] = [trade(H + 1_000), trade(H + 2_000, '101')];
  one.onEach('BTC', [early, late]);
  one.onEach('ETH', [trade(H + 1_000)]);
  beat(one, H + 10_000);
  await one.close();

  const two = start();
  two.onHears('BTC', H + 60_000);
  two.onHears('ETH', H + 60_000);
  two.onEach('BTC', [early, late, trade(H + 30_000, '102')]);
  // Of this one the exchange tells again only what goes back to the middle of the time away.
  two.onEach('ETH', [trade(H + 40_000), trade(H + 50_000)]);
  beat(two, H + 90_000);
  await two.close();

  const btc = await read(H, H + 90_000);
  expect(btc.gaps).toEqual([]);
  expect(btc.candles.map((c) => [c.openMs - H, c.trades])).toEqual([
    [1_000, 1],
    [2_000, 1],
    [30_000, 1],
  ]);
  const eth = await read(H, H + 90_000, 1, 'ETH');
  expect(eth.gaps).toEqual([[H + 10_000, H + 40_001]]);
  expect(eth.candles.map((c) => [c.openMs - H, c.whole])).toEqual([
    [1_000, true],
    [40_000, false],
    [50_000, true],
  ]);
});

// Catches: a market whose trades stopped unnoticed is taken for a quiet one, also in the hour before.
it('takes back what it said of a market that had fallen silent', async () => {
  const { start, beat, read } = world();
  const tape = start();
  tape.onHears('BTC', H);
  tape.onHears('ETH', H);
  tape.onEach('BTC', [trade(H + HOUR_MS - 60_000)]);
  beat(tape, H + HOUR_MS + 60_000);
  tape.onLost('BTC', true);
  tape.onHears('BTC', H + HOUR_MS + 65_000);
  beat(tape, H + HOUR_MS + 90_000);
  await tape.close();
  const span = [H + HOUR_MS - 120_000, H + HOUR_MS + 90_000] as const;
  expect((await read(...span)).gaps).toEqual([[H + HOUR_MS - 60_000, H + HOUR_MS + 65_000]]);
  expect((await read(...span, 1, 'ETH')).gaps).toEqual([]);
  expect((await read(...span, 1, 'NEVER')).gaps).toEqual([span]);
});

// Catches: a crash in the middle of a line that leaves a wrong size behind, or swallows the next trade.
it('counts nothing of a line that was cut off', async () => {
  const { dir, start, beat, read } = world();
  const one = start();
  one.onHears('BTC', H);
  one.onEach('BTC', [trade(H + 1_000)]);
  beat(one, H + 10_000);
  await one.close();
  appendFileSync(placeOf(dir, H).lines, `t,BTC,9,${H + 3_000},100,12`);
  const two = start();
  two.onHears('BTC', H + 20_000);
  two.onEach('BTC', [trade(H + 21_000)]);
  beat(two, H + 30_000);
  await two.close();
  const { candles, gaps } = await read(H, H + 30_000);
  expect(candles.map((c) => [c.openMs - H, c.volume])).toEqual([
    [1_000, '1'],
    [21_000, '1'],
  ]);
  expect(gaps).toEqual([[H + 10_000, H + 20_000]]);
});

// Catches: a full or slow disk whose lost trades look like nobody traded, or that grows in the memory orders are filled in.
it.each([
  ['a disk that refuses', { fails: true }],
  ['a disk that is too slow', { mostWaiting: 20 }],
])('says a gap after %s', async (_, { fails = false, mostWaiting }: { fails?: boolean; mostWaiting?: number }) => {
  const { start, beat, read, warned } = world();
  let broken = false;
  const tape = start({
    mostWaiting,
    append: async (file, text) => {
      if (broken && fails) throw new Error('no space left');
      await appendFile(file, text);
    },
  });
  tape.onHears('BTC', H);
  tape.onEach('BTC', [trade(H + 1_000)]);
  beat(tape, H + 10_000);
  await tape.write();
  broken = true;
  for (let i = 0; i < 25; i += 1) tape.onEach('BTC', [trade(H + 16_000 + i)]);
  if (fails) await tape.write();
  broken = false;
  beat(tape, H + 40_000);
  await tape.close();
  const { gaps, candles } = await read(H, H + 40_000);
  expect(gaps).toHaveLength(1);
  const [from, to] = gaps[0] ?? [0, 0];
  expect(from).toBeLessThanOrEqual(H + 16_000);
  expect(to).toBeGreaterThan(H + 16_000);
  expect(candles.every((c) => c.openMs < from || !c.whole || c.openMs >= to)).toBe(true);
  expect(tape.status().lost).toBeGreaterThan(0);
  expect(warned).toHaveLength(1);
});

// Catches: a record that takes the last room from the accounts beside it, and time without room that looks like a quiet market.
it('adds nothing while the disk is nearly full, keeps what it has, and goes on after that', async () => {
  const { start, beat, read } = world();
  let free = 100e9;
  const files: number[] = [];
  const tape = start({
    freeBytes: async () => free,
    append: async (file, text) => {
      files.push(text.length);
      await appendFile(file, text);
    },
  });
  await tape.tidy();
  tape.onHears('BTC', H);
  tape.onEach('BTC', [trade(H + 1_000)]);
  beat(tape, H + 10_000);
  await tape.write();
  free = 4e9;
  await tape.tidy();
  const before = files.length;
  tape.onEach('BTC', [trade(H + 15_000)]);
  await tape.write();
  await tape.write();
  expect(files).toHaveLength(before);
  expect(tape.status()).toMatchObject({ lost: 1, problem: 'less than 5 GB are free on the disk' });
  free = 100e9;
  await tape.tidy();
  tape.onEach('BTC', [trade(H + 25_000)]);
  beat(tape, H + 40_000);
  await tape.close();
  const { candles, gaps } = await read(H, H + 40_000);
  expect(candles.map((c) => c.openMs - H)).toEqual([1_000, 25_000]);
  expect(gaps).toEqual([[H + 10_000, H + 15_001]]);
});

it('packs an old hour into the same answer, and deletes the oldest whole days at the limit', async () => {
  const { dir, at, start, beat, read, warned } = world();
  const one = start();
  one.onHears('BTC', H);
  one.onHears('xyz:TSLA', H + 500);
  for (let i = 0; i < 300; i += 1) one.onEach(i % 2 ? 'BTC' : 'xyz:TSLA', [trade(H + 1_000 + i * 10, `${100 + (i % 7)}.5`, '0.3')]);
  beat(one, H + 30_000);
  await one.close();
  const before = [await read(H, H + 60_000), await read(H, H + 60_000, 5, 'xyz:TSLA')];
  const raw = readFileSync(placeOf(dir, H).lines).length;
  await packHour(dir, H);
  expect(existsSync(placeOf(dir, H).lines)).toBe(false);
  expect(readFileSync(placeOf(dir, H).packed).length).toBeLessThan(raw / 2);
  expect([await read(H, H + 60_000), await read(H, H + 60_000, 5, 'xyz:TSLA')]).toEqual(before);

  for (const day of ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']) {
    mkdirSync(path.join(dir, day));
    writeFileSync(path.join(dir, day, '01.pack'), Buffer.alloc(1_000));
  }
  at.now = H + 1;
  const two = start({ mostBytes: 3_500 });
  await two.tidy();
  expect(existsSync(path.join(dir, '2026-12-28'))).toBe(false);
  expect(existsSync(path.join(dir, '2026-12-31'))).toBe(true);
  expect(two.status()).toMatchObject({ firstDay: two.status().droppedDays === 1 ? '2026-12-29' : '2026-12-30' });
  expect(warned[0]).toContain('2026-12-28, its oldest day, was deleted');
});
