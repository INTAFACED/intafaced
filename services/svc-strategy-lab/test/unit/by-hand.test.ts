import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseAmount as a } from '@intafaced/money-math';
import { draftRequestSchema } from '@intafaced/strategy-lab-contract';
import { workOut } from '../../src/engine/work-out.js';
import { candleOf, type CandleRow } from '../../src/fx.js';
import { draftFrom } from '../../src/intake/intake.js';
import { CODE, CODE_SETTINGS, PINE, PINE_SETTINGS, WORDS } from '../support/ideas.js';

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../by-hand/${name}`, import.meta.url), 'utf8'));
/** Real BTC candles and funding rates, 19 November to 30 December 2026, as the exchange gave them out. */
const market = read<{ sizeDecimals: number; candles: CandleRow[]; funding: [number, string][] }>('btc-1h.json');
type Sums = Record<'net' | 'spread' | 'slippage' | 'delay' | 'venueFees' | 'appFees' | 'funding', string>;
/** What `by_hand.py` beside it made of them: another language, other numbers, and not a line shared with the lab. */
const byHand =
  read<Record<'words' | 'pine' | 'code', Sums & { trades: number; won: number; each: [number, 1 | -1, string, string, string][] }>>(
    'by-hand.json',
  );

const HOUR = 3_600_000;
const COSTS = { venueFeeBps: a('4.5'), appFeeBps: a('2.5'), spreadBps: a('0.5'), slippageBps: a('1'), delayMs: 2_000 };
const WAYS = {
  words: { from: 'words', text: WORDS },
  pine: { from: 'pine', text: PINE, settings: PINE_SETTINGS },
  code: { from: 'code', text: CODE, settings: CODE_SETTINGS },
} as const;

type Way = keyof typeof WAYS;
type Spec = Parameters<typeof workOut>[0];
const SUMS = ['net', 'spread', 'slippage', 'delay', 'venueFees', 'appFees', 'funding'] as const;

/** Everything in which the lab and the second program differ. `planted` changes what the lab is given, as a mistake in it would. */
async function apart(way: Way, planted: Partial<Spec> = {}): Promise<string[]> {
  const { report, trades } = await workOut({
    kind: 'try',
    strategy: draftFrom(draftRequestSchema.parse(WAYS[way])).strategy,
    bars: market.candles.map(candleOf),
    tradeFrom: 0,
    spanMs: HOUR,
    funding: new Map(market.funding.map(([hour, rate]) => [hour, a(rate)])),
    sizeDecimals: market.sizeDecimals,
    money: a('1000'),
    costs: COSTS,
    ...planted,
  });
  const hand = byHand[way];
  const differ: string[] = [];
  const same = (what: string, theirs: unknown, mine: unknown): void => {
    if (theirs !== mine) differ.push(`${what}: the lab says ${String(theirs)}, by hand ${String(mine)}`);
  };
  // The lab rounds every cost of every fill up in the 18th digit, so over all trades the two are apart by less than a trillionth of a cent.
  const near = (what: string, theirs: string, mine: string): void => {
    const between = a(theirs) - a(mine.slice(0, mine.indexOf('.') + 19));
    if (between <= -10_000n || between >= 10_000n) differ.push(`${what}: the lab says ${theirs}, by hand ${mine}`);
  };
  same('trades', report.trades, hand.trades);
  same('won', report.won, hand.won);
  for (const cost of SUMS) near(cost, report[cost], hand[cost]);
  hand.each.forEach(([from, side, size, why, net], i) => {
    const t = trades[i];
    same(`trade ${i + 1} opened`, t && Date.parse(t.openedAt), from);
    same(`trade ${i + 1} side`, t?.side, side === 1 ? 'long' : 'short');
    same(`trade ${i + 1} size`, t?.size, String(Number(size)));
    same(`trade ${i + 1} ended by`, t?.exit, why);
    near(`trade ${i + 1} net`, t?.net ?? '0', net);
  });
  return differ;
}

it.each(['words', 'pine', 'code'] as const)(
  '%s: every trade and every cost on real prices is what a second program made of them',
  async (way) => {
    expect(await apart(way)).toEqual([]);
  },
  60_000,
);

/** The ways a test of a strategy usually lies. Each is planted, and the second program has to notice it. */
const LIES: Record<string, Partial<Spec>> = {
  'funding is forgotten': { funding: new Map(market.funding.map(([hour]) => [hour, 0n])) },
  'the app fee is forgotten': { costs: { ...COSTS, appFeeBps: 0n } },
  'the spread is forgotten': { costs: { ...COSTS, spreadBps: 0n } },
  'an order is filled without a delay': { costs: { ...COSTS, delayMs: 0 } },
  'an order is filled at the close that decided it, a price nobody could still get': {
    bars: market.candles.map(candleOf).map((b, i, all) => {
      const o = all[i - 1]?.c ?? b.o;
      return { ...b, o, h: b.h > o ? b.h : o, l: b.l < o ? b.l : o };
    }),
  },
  'every candle is seen one candle early': {
    bars: market.candles.map(candleOf).map((b, i, all) => ({ ...(all[i + 1] ?? b), t: b.t })),
  },
};
it.each(Object.entries(LIES))(
  'planted: %s, and it is noticed',
  async (_what, planted) => {
    expect(await apart('words', planted)).not.toEqual([]);
  },
  60_000,
);
