import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client/money';
import { InterestFile, NOTE_EVERY_MS } from './interest-file.js';
import { world } from './practice.testkit.js';
import { ownDir } from './workspace.testkit.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 20);

let dir = '';
let open: InterestFile | null = null;
afterEach(() => {
  open?.close();
  open = null;
  if (dir) rmSync(dir, { recursive: true, force: true });
});
function fileAt(name: string): InterestFile {
  dir ||= ownDir('interest-file-');
  open?.close();
  return (open = new InterestFile(name === ':memory:' ? name : join(dir, name)));
}
/** Notes one market as the server does it: asked every second, here every minute. */
function run(file: InterestFile, fromMs: number, toMs: number, size: (at: number) => string, coin = 'BTC'): void {
  for (let at = fromMs; at < toMs; at += MINUTE) file.note(at, () => [{ coin, size: size(at), mark: '100' }]);
}

// Catches: fewer notes than one in five minutes, less than eight days of them, and a file that grows for ever.
it('notes each market in every five minutes, and keeps eight days and no more', () => {
  const file = fileAt(':memory:');
  const size = (at: number) => String(1 + Math.floor((at - T0) / NOTE_EVERY_MS));
  run(file, T0, T0 + 9 * DAY, size);
  const now = T0 + 9 * DAY;
  for (const hours of [1, 4, 24, 192]) {
    const then = file.then(now, hours).get('BTC')!;
    expect(now - hours * HOUR - then.atMs).toBeGreaterThanOrEqual(0);
    expect(now - hours * HOUR - then.atMs).toBeLessThanOrEqual(NOTE_EVERY_MS);
    expect(then.size).toBe(size(then.atMs));
  }
  // The oldest that is still there: eight days and an hour.
  expect(now - file.then(now, 1_000).get('BTC')!.atMs).toBeLessThanOrEqual(8 * DAY + HOUR + NOTE_EVERY_MS);
});

// Catches: a restart that forgets what was noted, a gap that is filled in, and a note of yesterday told as "an hour ago".
it('loses nothing at a restart, and leaves a gap a gap', () => {
  run(fileAt('gap.sqlite'), T0, T0 + 10 * HOUR, () => '100');
  // Three hours in which nobody read anything, and then half an hour with twice as much.
  const back = T0 + 13 * HOUR;
  const file = fileAt('gap.sqlite');
  run(file, back, back + 30 * MINUTE, () => '200');
  const now = back + 30 * MINUTE;
  // An hour ago lies in the gap: it counts from the first note behind it, and says so.
  expect(file.then(now, 1).get('BTC')).toEqual({ atMs: back, size: '200', mark: '100' });
  // Four hours ago is before it, and is still known after the restart.
  expect(file.then(now, 4).get('BTC')).toMatchObject({ atMs: now - 4 * HOUR, size: '100' });
  // The first note of all is only just made: nothing can be told from it yet.
  file.note(now, () => [{ coin: 'NEW', size: '5', mark: '1' }]);
  expect(file.then(now, 1).has('NEW')).toBe(false);
  expect(file.then(now + 2 * MINUTE, 1).get('NEW')).toMatchObject({ atMs: now, size: '5' });
});

// Catches: one market that was away at that very moment told with the note of another, or not at all while all others are there.
it('looks a little further for a market that was away right then, and says when it counts from', () => {
  const file = fileAt(':memory:');
  const all = (at: number) => ['BTC', 'ETH', 'SOL'].map((coin) => ({ coin, size: `${coin.length}${at === T0 ? 1 : 2}`, mark: '1' }));
  for (let at = T0; at <= T0 + 3 * HOUR; at += NOTE_EVERY_MS) {
    // ETH is away for twenty minutes around "two hours ago", and SOL for the first two and a half hours.
    const away = Math.abs(at - (T0 + HOUR)) <= 10 * MINUTE ? 'ETH' : null;
    file.note(at, () => all(at).filter(({ coin }) => coin !== away && (coin !== 'SOL' || at === T0 || at >= T0 + 2.5 * HOUR)));
  }
  const then = file.then(T0 + 3 * HOUR, 2);
  expect([...then].map(([coin, { atMs }]) => [coin, (atMs - T0) / MINUTE])).toEqual([
    ['BTC', 60],
    ['ETH', 75],
    ['SOL', 150],
  ]);
});

// Catches: a price that moved told as a change of open interest, a market without prices told as "no change", and one that had nothing as endless.
it('tells the change of every market in one read, and leaves out what it can’t tell', async () => {
  const file = fileAt('venue.sqlite');
  const w = world({ interest: file, onlyNeeded: true });
  const hear = (coin: string, mark: string, openInterest: string | null) =>
    w.venue.onPrices({ coin, mark, oracle: mark, dayOpen: null, funding: null, openInterest, dayBaseVolume: null, dayVolume: null });
  try {
    const t = w.now;
    hear('BTC', '100000', '1000');
    hear('ETH', '3000', '0');
    w.venue.tick();
    w.now = t + 2 * HOUR;
    hear('BTC', '110000', '1012.5');
    hear('ETH', '3000', '7');
    hear('HYPE', '30', '50');
    w.venue.tick();
    const read = async (hours: number) =>
      (await w.venue.openInterestChanges(hours)).value.map((one) => [
        one.symbol,
        one.since.getTime() - t,
        formatAmount(one.change),
        formatAmount(one.markPrice),
      ]);
    expect(await read(2)).toEqual([['BTC-PERP', 0, '0.0125', '100000']]);
    // Asked for a day: what is there is two hours, and that is what it says.
    expect(await read(24)).toEqual([['BTC-PERP', 0, '0.0125', '100000']]);
    // Two minutes without a price: it isn't known what is open now.
    w.now += 2 * MINUTE;
    w.venue.tick();
    expect(await read(2)).toEqual([]);
    await expect(w.venue.openInterestChanges(0)).rejects.toThrow('hours');
  } finally {
    w.close();
  }
  const nobody = world();
  await expect(nobody.venue.openInterestChanges(1)).rejects.toMatchObject({ refusal: { code: 'not_offered' } });
  nobody.close();
});

// Catches: a full disk or a broken file that stops prices, stops and orders, because the notes hang on the same beat.
it('goes on trading when a note can’t be written', () => {
  const w = world({
    interest: {
      note: () => {
        throw new Error('disk full');
      },
      then: () => new Map(),
    },
  });
  w.prices('BTC', '100000');
  expect(() => w.venue.tick()).not.toThrow();
  expect(w.warnings).toEqual([expect.stringContaining('disk full')]);
  w.close();
});
