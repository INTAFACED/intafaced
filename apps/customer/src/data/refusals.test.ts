import { describe, expect, it } from 'vitest';
import { refusalCopy } from './refusals';

describe('refusalCopy: the spec table (UI-SPEC §4.3)', () => {
  it('insufficient balance fills the blanks, and stays honest without them', () => {
    expect(refusalCopy('ledger.insufficient_funds', { asset: 'USDT', available: '15.11' })).toEqual({
      title: 'Not enough USDT',
      body: 'You have 15.11 USDT available.',
    });
    // svc-bank's own refusal (crates/svc-bank/src/errors_table.rs) reads the same as the ledger's.
    expect(refusalCopy('bank.insufficient_funds', { asset: 'USDC', available: '2.50' })).toEqual({
      title: 'Not enough USDC',
      body: 'You have 2.50 USDC available.',
    });
    expect(refusalCopy('trade.hold_uncovered').title).toBe('Not enough funds');
    expect(refusalCopy('trade.hold_uncovered').body).not.toMatch(/[{}]/);
  });
});
