import { describe, expect, it } from 'vitest';
import { walletLines } from './activity-sources';
import { sourcesCopy } from './activity-sources-copy';
import { lineAmount } from './SourceActivity';

const { t } = sourcesCopy.forLocale('en');
const lineOf = (decimals: number | null) =>
  walletLines(
    [
      {
        hash: '0xC1',
        timestamp: 1_700_000_000,
        from: '0x00000000000000000000000000000000000000bb',
        to: '0x00000000000000000000000000000000000000aa',
        status: 'success',
        transfers: [
          {
            token: { address: '0x000000000000000000000000000000000000d011', symbol: 'USDC', decimals },
            from: '0x00000000000000000000000000000000000000bb',
            to: '0x00000000000000000000000000000000000000aa',
            amount: '25000000',
            direction: 'in',
          },
        ],
        native: [],
      },
    ],
    'TEST network',
    { symbol: 'ETH', decimals: 18 },
  )[0]!;

describe("a wallet line's amount as the activity shows it", () => {
  it('says base units a token did not scale as base units, signed as the row signs it', () => {
    expect(lineAmount(lineOf(null), t, '+')).toBe('+25,000,000 base units of USDC');
    expect(lineAmount(lineOf(null), t)).toBe('25,000,000 base units of USDC');
  });

  it('shows a token with decimals in its own unit', () => {
    expect(lineAmount(lineOf(6), t, '+')).toBe('+25 USDC');
  });
});
