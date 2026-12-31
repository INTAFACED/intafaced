import { formatAmount, parseAmount } from '@intafaced/money-math';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { factsOf, leaves, mayLeave, without } from './index.js';
import { nothingMissing } from './night/judge.js';
import { after, lets, luckOf, make, sightOf, wayOf, type Bars, type Made } from './testing/replay.testkit.js';

/** Real prices of 3 to 6 December 2026. BTC fell from 46,020 to 41,717 within one of these hours. */
const { crash, bars } = JSON.parse(readFileSync(new URL('./testing/december-4.fixture.json', import.meta.url), 'utf8')) as {
  crash: number;
  bars: Bars;
};
const CENT = parseAmount('0.01');
const made = (seed: number, count: number): Made[] => {
  const luck = luckOf(seed);
  return Array.from({ length: count }, () => make(bars, luck, crash - 1 - Math.floor(luck() * 24)));
};

// Catches: money offered to leave trading that gets somebody closed by force who otherwise wouldn't have been.
test('4 December: nobody is closed by force because of what left trading', { timeout: 60_000 }, () => {
  const seen = { ours: 0, theirs: 0 };
  const forced: { ours: Made[]; theirs: number } = { ours: [], theirs: 0 };
  for (const one of made(4, 1_200)) {
    if (after(one, 0, bars) === 'forced') continue;
    const { amount } = leaves(sightOf(one), wayOf(one));
    if (amount !== null && amount > 0n) {
      seen.ours += 1;
      if (after(one, Number(formatAmount(amount)), bars) === 'forced') forced.ours.push(one);
    }
    if (lets(one) > 1) {
      seen.theirs += 1;
      if (after(one, lets(one), bars) === 'forced') forced.theirs += 1;
    }
  }
  expect(forced.ours).toEqual([]);
  expect(seen.ours).toBeGreaterThan(300);
  // What the exchange itself lets go does get people closed on the same prices. Without this the replay would prove nothing.
  expect(forced.theirs).toBeGreaterThan(20);
});

// Catches: a number that holds and is needlessly low, or a check before the money leaves that disagrees with the number on the screen.
test('the number is the most that holds: that much may leave, and a cent more may not', { timeout: 60_000 }, () => {
  let edges = 0;
  for (const one of made(11, 300)) {
    const [sight, way] = [sightOf(one), wayOf(one)];
    const { amount, held } = leaves(sight, way);
    if (amount === null || amount === 0n) continue;
    expect(mayLeave(sight, way, amount)).toBe(true);
    if (held === 'free') expect(mayLeave(sight, way, amount + CENT)).toBe(false);
    if (held !== 'trades') continue;
    edges += 1;
    // The exchange rounds its forced closes, and that much is left on the safe side.
    const more = amount + parseAmount('0.02') + amount / 1_000n;
    expect(nothingMissing(factsOf({ ...sight, account: without(sight.account, more) })), JSON.stringify(one)).toBe(false);
  }
  expect(edges).toBeGreaterThan(50);
});
