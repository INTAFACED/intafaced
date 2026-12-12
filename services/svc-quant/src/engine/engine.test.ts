import { describe, expect, it } from 'vitest';
import { add, formatAmount, mul, parseAmount, sub } from '@intafaced/ledger-client/money';
import type { QuantSignalRules } from '@intafaced/contracts';
import type { Bar } from './bars.js';
import { simulateSignalRules, type SimulationInput } from './simulate.js';

const HOUR = 3_600_000;
const T0 = Date.parse('2026-10-20T00:00:00.000Z');

function barsOf(closes: readonly (string | null)[]): Bar[] {
  const out: Bar[] = [];
  let prev = closes.find((c) => c !== null) ?? '1';
  closes.forEach((close, i) => {
    if (close === null) return;
    const open = parseAmount(prev);
    const c = parseAmount(close);
    out.push({ openTimeMs: T0 + i * HOUR, open, high: open > c ? open : c, low: open < c ? open : c, close: c });
    prev = close;
  });
  return out;
}

const RULES: QuantSignalRules = {
  symbol: 'BTC/USDT',
  barSize: '1h',
  signal: { kind: 'ma_cross', average: 'sma', fast: '1', slow: '2' },
  sizing: { kind: 'quantity', value: '1' },
  exit: { stopLossPercent: '', takeProfitPercent: '' },
};

function run(closes: readonly (string | null)[], patch: Partial<SimulationInput> = {}) {
  return simulateSignalRules({
    rules: RULES,
    bars: barsOf(closes),
    spanMs: HOUR,
    cash: parseAmount('1000'),
    feeBps: 10,
    slippageBps: parseAmount('0'),
    delayBars: 0,
    ...patch,
  });
}

describe('bar loop', () => {
  // Catches: a percentage size taken of the starting capital instead of the cash held now; both are Amounts so types cannot tell them apart, and no other case sizes a second entry by percent.
  it('sizes a percentage of the cash held now, not of the starting capital', () => {
    const rules = { ...RULES, sizing: { kind: 'percent_equity' as const, value: '50' } };
    const [buy1, sell1, buy2] = run(['100', '101', '99', '104', '98', '107', '95', '110'], { rules }).trades;
    const amt = (t: { qty: string; price: string }) => mul(parseAmount(t.qty), parseAmount(t.price), 'half-up');
    const held = add(sub(parseAmount('1000'), add(amt(buy1!), parseAmount(buy1!.fee))), sub(amt(sell1!), parseAmount(sell1!.fee)));
    const budget = mul(held, parseAmount('0.5'), 'floor');
    const spent = add(amt(buy2!), parseAmount(buy2!.fee));
    expect(held).not.toBe(parseAmount('1000'));
    expect(spent <= budget, `${formatAmount(spent)} <= ${formatAmount(budget)}`).toBe(true);
    expect(spent > sub(budget, parseAmount('0.01')), `${formatAmount(spent)} near ${formatAmount(budget)}`).toBe(true);
  });
});
