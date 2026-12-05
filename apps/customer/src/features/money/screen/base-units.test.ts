import { describe, expect, it } from 'vitest';
import { sourceCsv } from './activity-csv';
import { walletLines } from './activity-sources';
import { sourcesCopy } from './activity-sources-copy';
import { lineAmount } from './SourceActivity';

// #13756: a wallet token that did not answer decimals() has its amount in base units. They are said as base units,
// never shown as the amount (25 of a 6-decimal token is 25000000 base units, not "+25000000 USDC").
const ME = '0x00000000000000000000000000000000000000aa';
const OTHER = '0x00000000000000000000000000000000000000bb';
const TOKEN = '0x000000000000000000000000000000000000d011';
const { t } = sourcesCopy.forLocale('en');
const lineOf = (decimals: number | null) =>
  walletLines(
    [
      {
        hash: '0xC1',
        timestamp: 1_700_000_000,
        from: OTHER,
        to: ME,
        status: 'success',
        transfers: [{ token: { address: TOKEN, symbol: 'USDC', decimals }, from: OTHER, to: ME, amount: '25000000', direction: 'in' }],
      },
    ],
    'TEST network',
  )[0]!;

describe('a wallet line whose token did not answer decimals()', () => {
  it('keeps the base units and marks them as base units', () => {
    const line = lineOf(null);
    expect([line.amount, line.asset, line.baseUnits]).toEqual(['25000000', 'USDC', true]);
  });

  it('the activity says them as base units, signed as the row signs it', () => {
    expect(lineAmount(lineOf(null), t, '+')).toBe('+25,000,000 base units of USDC');
    expect(lineAmount(lineOf(null), t)).toBe('25,000,000 base units of USDC');
  });

  it('a token with decimals shows its own unit, unmarked', () => {
    const line = lineOf(6);
    expect(line.baseUnits).toBeUndefined();
    expect(lineAmount(line, t, '+')).toBe('+25 USDC');
  });

  it('the CSV names the base units in its Asset column', () => {
    const rows = sourceCsv(
      [lineOf(null), lineOf(6)],
      () => 'Title',
      (l) => l.state,
    )
      .slice(1)
      .trim()
      .split('\r\n');
    expect(rows[1]).toBe('2023-11-14T22:13:20.000Z,Title,TEST network,in,USDC (base units),25000000,completed,0xc1');
    expect(rows[2]).toBe('2023-11-14T22:13:20.000Z,Title,TEST network,in,USDC,25,completed,0xc1');
  });
});
