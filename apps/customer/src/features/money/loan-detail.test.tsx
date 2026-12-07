import { describe, expect, it } from 'vitest';
import { loanStatementMonth } from './LoanDetail';
import { loanStatementSchema } from './contracts';
import { BANK_LOANS_PAYOFF_QUOTE } from '@intafaced/contracts/bank-loans-2-procedures';

/** BK-loan-06 screen half (J-bank-11 #1): the bank's loan reads as their schemas, and what each refusal says. */

describe('loan details', () => {
  it('reads the payoff quote and the statement as the bank sends them', () => {
    expect(
      BANK_LOANS_PAYOFF_QUOTE.output.parse({
        loanId: 'l1',
        principal: '100',
        interest: '0.4',
        fee: '0',
        total: '100.4',
        assetId: 'USDT',
        interestThrough: '2026-10-24',
        validUntil: '2026-10-24T11:25:58.422Z',
      }).total,
    ).toBe('100.4');
    expect(() => BANK_LOANS_PAYOFF_QUOTE.output.parse({ loanId: 'l1', total: 100.4 })).toThrow();
    expect(() => loanStatementSchema.parse({ format: 'pdf' })).toThrow();
  });

  it("asks for a statement month up to the next month's first instant, so the last day's interest is in it", () => {
    expect(loanStatementMonth('2026-10')).toEqual({ from: '2026-10-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z' });
    expect(loanStatementMonth('2026-12')).toEqual({ from: '2026-12-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z' });
    expect(loanStatementMonth('2026-13')).toBeNull();
    expect(loanStatementMonth('')).toBeNull();
  });
});
