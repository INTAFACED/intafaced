import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { QuantSignalRules } from '@intafaced/contracts';
import type { Bar } from './bars.js';
import { simulateSignalRules } from './simulate.js';

const HOUR = 3_600_000;
const T0 = Date.parse('2026-10-20T00:00:00.000Z');

const bar = (i: number, open: string, high: string, low: string, close: string): Bar => ({
  openTimeMs: T0 + i * HOUR,
  open: parseAmount(open),
  high: parseAmount(high),
  low: parseAmount(low),
  close: parseAmount(close),
});

const RULES: QuantSignalRules = {
  symbol: 'BTC/USDT',
  barSize: '1h',
  signal: { kind: 'ma_cross', average: 'sma', fast: '1', slow: '2' },
  sizing: { kind: 'quantity', value: '1' },
  exit: { stopLossPercent: '5', takeProfitPercent: '' },
};

describe('simulateSignalRules exit clearing pending sell', () => {
  it('drops a queued sell when stop_loss closes the position, allowing re-entry without a no_size rejection', () => {
    const bars: Bar[] = [
      bar(0, '100', '100', '100', '100'),
      bar(1, '100', '100', '100', '100'),
      bar(2, '100', '102', '100', '102'),
      bar(3, '102', '102', '102', '102'),
      bar(4, '102', '102', '100', '100'),
      bar(5, '100', '105', '95', '105'),
      bar(6, '105', '106', '105', '106'),
      bar(7, '106', '107', '106', '107'),
    ];

    const out = simulateSignalRules({
      rules: RULES,
      bars,
      spanMs: HOUR,
      cash: parseAmount('1000'),
      feeBps: 10,
      slippageBps: parseAmount('0'),
      delayBars: 1,
    });

    expect(out.trades.some((t) => t.reason === 'stop_loss')).toBe(true);
    expect(out.rejected.filter((r) => r.reason === 'no_size')).toEqual([]);
    expect(out.trades.filter((t) => t.side === 'buy')).toHaveLength(2);
  });
  it('drops a queued sell when take_profit closes the position, allowing re-entry without a no_size rejection', () => {
    const bars: Bar[] = [
      bar(0, '100', '100', '100', '100'),
      bar(1, '100', '100', '100', '100'),
      bar(2, '100', '102', '100', '102'),
      bar(3, '102', '102', '102', '102'),
      bar(4, '102', '102', '100', '100'),
      bar(5, '100', '105', '100', '105'),
      bar(6, '105', '106', '105', '106'),
      bar(7, '106', '107', '106', '107'),
    ];

    const out = simulateSignalRules({
      rules: { ...RULES, exit: { stopLossPercent: '', takeProfitPercent: '2' } },
      bars,
      spanMs: HOUR,
      cash: parseAmount('1000'),
      feeBps: 10,
      slippageBps: parseAmount('0'),
      delayBars: 1,
    });

    expect(out.trades.some((t) => t.reason === 'take_profit')).toBe(true);
    expect(out.rejected.filter((r) => r.reason === 'no_size')).toEqual([]);
    expect(out.trades.filter((t) => t.side === 'buy')).toHaveLength(2);
  });
});
