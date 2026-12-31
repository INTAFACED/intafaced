import { describe, expect, it } from 'vitest';
import { approx } from '../../src/fx.js';
import { draftFrom, type Draft } from '../../src/intake/intake.js';
import { Refusal } from '../../src/refusal.js';
import { rulesSignal } from '../../src/signal/rules.js';
import type { Wish } from '../../src/signal/signal.js';
import { dice, randomCandles } from '../support/candles.js';
import { RandomPine, type Bar } from '../support/pine-mini.js';

/**
 * One script again, printed: `PINE_SEED=123 npx vitest run --project unit test/unit/pine-random.test.ts`. A longer hunt: `PINE_SCRIPTS=20000`
 * with `--testTimeout 600000`.
 */
const ONE = process.env.PINE_SEED;
const SEEDS = ONE === undefined ? Array.from({ length: Number(process.env.PINE_SCRIPTS ?? 1000) }, (_, i) => i + 1) : [Number(ONE)];
const CANDLES = 60;
const FORM = { coin: 'BTC', interval: '1h', size: { usd: '200' }, stopPercent: '3' } as const;

/** The draft, or why the lab does not take it. */
function read(text: string): Draft | Refusal {
  try {
    return draftFrom({ from: 'pine', text, settings: FORM });
  } catch (error) {
    if (error instanceof Refusal) return error;
    throw error;
  }
}

/** The first candle where the lab wishes something else than the script, or null, and how many were compared. */
function compared(script: RandomPine, draft: Draft, seed: number): { wrong: string | null; candles: number; wishes: number } {
  const { signal } = draft.strategy;
  if (signal.kind !== 'rules') throw new Error('these are no rules');
  const lab = rulesSignal(signal);
  // Only what an entry can open can be held.
  const sides = [...(signal.enterLong ? ['long' as const] : []), ...(signal.enterShort ? ['short' as const] : [])];
  const roll = dice(seed + 1_000_000);
  let held: 'flat' | 'long' | 'short' = 'flat';
  let wishes = 0;
  for (const [i, c] of randomCandles(seed, CANDLES, 3_600_000).entries()) {
    if (roll() < 0.25) held = (['flat', ...sides] as const)[Math.floor(roll() * (sides.length + 1))] ?? 'flat';
    const bar: Bar = { open: approx(c.o), high: approx(c.h), low: approx(c.l), close: approx(c.c), volume: approx(c.v) };
    const expected = script.next(bar, held);
    const said = lab.next(c, held) as Wish;
    if (expected === null) return { wrong: null, candles: i, wishes };
    // Who holds nothing on a side has nothing to leave there, whatever the lab says.
    const got = { ...said, exitLong: said.exitLong && held === 'long', exitShort: said.exitShort && held === 'short' };
    wishes += Object.values(expected).filter(Boolean).length;
    for (const k of ['enterLong', 'exitLong', 'enterShort', 'exitShort'] as const) {
      if (got[k] !== expected[k])
        return { wrong: `candle ${i}, held ${held}: ${k} is ${got[k]} in the lab and ${expected[k]} in the script`, candles: i, wishes };
    }
  }
  return { wrong: null, candles: CANDLES, wishes };
}

describe('random Pine scripts', () => {
  it('ask for the same in the lab as in a separate interpreter, candle by candle', () => {
    const refused = new Map<string, number>();
    const wrong: string[] = [];
    const count = { accepted: 0, nested: 0, openEnded: 0, candles: 0, wishes: 0 };
    for (const seed of SEEDS) {
      const script = new RandomPine(seed);
      if (ONE !== undefined) console.log(script.text);
      const draft = read(script.text);
      if (draft instanceof Refusal) {
        const why = (draft.problems?.[0]?.why ?? draft.detail).replace(/\d+/g, 'N').slice(0, 90);
        refused.set(why, (refused.get(why) ?? 0) + 1);
        if (ONE !== undefined) console.log(draft.detail);
        continue;
      }
      if (ONE !== undefined) console.log(draft.readBack.join('\n'));
      const got = compared(script, draft, seed);
      count.accepted += 1;
      count.nested += script.nested ? 1 : 0;
      count.openEnded += script.openEnded ? 1 : 0;
      count.candles += got.candles;
      count.wishes += got.wishes;
      if (got.wrong !== null) wrong.push(`PINE_SEED=${seed}: ${got.wrong}`);
    }
    console.log(
      `Pine: ${SEEDS.length} scripts, seeds ${SEEDS[0]} to ${SEEDS[SEEDS.length - 1]}: ${JSON.stringify(count)}. Refused:`,
      Object.fromEntries(refused),
    );
    expect(wrong).toEqual([]);
    if (ONE !== undefined) return;
    expect(count.accepted).toBeGreaterThan(0.65 * SEEDS.length);
    expect(count.nested).toBeGreaterThan(0.3 * SEEDS.length);
    expect(count.openEnded).toBeGreaterThan(0.3 * SEEDS.length);
    expect(count.wishes).toBeGreaterThan(20 * SEEDS.length);
  });
});
