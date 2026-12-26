import { describe, expect, it } from 'vitest';
import { endOf as endOfRecord } from '../../src/domain/end.js';
import { minute } from '../../src/domain/evidence.js';
import { assess } from '../support/assess.js';
import { busyDay, late } from '../support/last-hours.js';
import { endOf, num } from '../support/trader.js';
import { amountOf, compare } from '../support/truth.js';

describe('a record ends at a moment that has settled', () => {
  it.each(late('e1').map((c) => [c.name, c] as const))('%s, all missing from the list: not signed', async (_, { account }) => {
    const { verdict, result, rows } = await assess(account, null);
    expect(verdict.signable).toBe(false);
    expect(result.says).toMatch(/does not list it yet|Hyperliquid counts \$20500\.00 paid in less paid out/);
    // What is given out instead ends there too.
    const end = new Date(endOf(account.at)).toISOString();
    expect(result.to).toBe(end);
    expect(result.statement[0]).toContain(` to ${minute(Date.parse(end))}, UTC.`);
    expect(result.statement[0]).toContain('Later entries are not in it.');
    expect(rows.filter((r) => r.time >= end)).toEqual([]);
    expect([amountOf(result, 'USDC', 'paid_in'), amountOf(result, 'USDC', 'paid_out')]).toEqual(['20000', '0']);
    expect(result.notes.join(' ')).toContain('Hyperliquid itself counted $');
  });

  it('with all of them there it is signed, and nothing after the end is in a row or a sum', async () => {
    const trader = busyDay('e21');
    const assessed = await assess(trader.account(), null);
    expect(assessed.verdict.checks.filter((c) => c.outcome !== 'passed')).toEqual([]);
    expect(compare(assessed, trader)).toEqual({ wrong: [], stated: [] });
    expect([amountOf(assessed.result, 'USDC', 'paid_in'), amountOf(assessed.result, 'USDC', 'paid_out')]).toEqual(['20000', '0']);
    // 0.2 BTC for 12,010 dollars, last traded at 60,100 before the end.
    expect(assessed.result.totals.perps.openResult).toBe('10');
  });

  it('the sums of an overview end with its rows as well', async () => {
    const trader = busyDay('e31').strange(busyDay('e32').now - 1_000, '1');
    const { verdict, result, rows } = await assess(trader.account(), null);
    expect(verdict.completeness).toBe('no_match');
    const end = endOf(trader.now);
    expect(rows.filter((r) => Date.parse(r.time) >= end)).toEqual([]);
    expect([amountOf(result, 'USDC', 'paid_in'), amountOf(result, 'USDC', 'paid_out')]).toEqual(['20000', '0']);
    // The unknown entry came after the end, and its dollar is all that nobody can take back out.
    const real = trader.books.reduce((sum, b) => (b.t < end && b.coin === 'USDC' ? sum + b.amount : sum), trader.costAt(end));
    expect(Number(amountOf(result, 'USDC', 'end'))).toBeCloseTo(Number(real + num('1')) / 1e12, 6);
    expect(Number(result.totals.perps.openResult)).toBeCloseTo(10, 0);
    // It is not known what was there at the start, and nothing says that these lines add up.
    expect(amountOf(result, 'USDC', 'start')).toBeNull();
    expect(amountOf(result, 'USDC', 'funding')).toBe(
      trader.truth
        .filter((e) => e.kind === 'funding' && e.t < end)
        .reduce((sum, e) => sum + Number(e.amount) / 1e12, 0)
        .toFixed(6)
        .replace(/0+$/, ''),
    );
  });

  it('the end is a midnight, and never within the last hour', () => {
    const midnight = Date.UTC(2026, 11, 23);
    expect(endOfRecord(midnight + 3_599_999)).toBe(midnight - 86_400_000);
    expect(endOfRecord(midnight + 3_600_000)).toBe(midnight);
  });
});
