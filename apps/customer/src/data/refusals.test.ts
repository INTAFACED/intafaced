import { describe, expect, it } from 'vitest';
import { EXACT, PREFIXES, SUFFIXES, classifyRefusal } from './refusal-codes';
import { refusalCopy } from './refusals';


describe('edge.authority_unavailable', () => {
  it('is a retry, not a sign-out', () => {
    expect(classifyRefusal('edge.authority_unavailable')).toBe('tryAgain');
  });
});


describe('refusalCopy: the spec table (UI-SPEC §4.3)', () => {
  it('insufficient balance fills the blanks, and stays honest without them', () => {
    expect(refusalCopy('ledger.insufficient_funds', { asset: 'USDT', available: '15.11' })).toEqual({
      title: 'Not enough USDT',
      body: 'You have 15.11 USDT available.',
    });
    expect(refusalCopy('bank.insufficient_funds', { asset: 'USDC', available: '2.50' })).toEqual({
      title: 'Not enough USDC',
      body: 'You have 2.50 USDC available.',
    });
    expect(refusalCopy('trade.hold_uncovered').title).toBe('Not enough funds');
    expect(refusalCopy('trade.hold_uncovered').body).not.toMatch(/[{}]/);
  });
});

describe('classifyRefusal', () => {
  it("names svc-trade's own trading restriction as a hold, never a retry", () => {
    expect(classifyRefusal('trade.desk_restricted')).toBe('accountOnHold');
  });

  it("never says the account is held for the ledger's platform-wide pause (I-kyc-compliance-17, ENGINE FRZ-1)", () => {
    const sorted = [...Object.keys(EXACT), ...PREFIXES.map(([prefix]) => prefix)].filter((code) => code.startsWith('ledger.'));
    expect(sorted.length).toBeGreaterThan(0);
    const ledgerCodes = [...sorted, 'ledger.freeze', 'ledger.freeze_attributed', 'ledger.not_seen_before'];
    for (const code of ledgerCodes) expect(classifyRefusal(code), code).not.toBe('accountOnHold');
    expect(classifyRefusal('ledger.frozen')).toBe('platformPaused');
  });
});

describe('wallet withdrawal refusals', () => {
  it('uses plain words for a missing travel-rule field and a paused withdrawal', () => {
    expect(refusalCopy('pay.wallet_travel_rule')).toMatchObject({
      title: 'Withdrawal was unsuccessful',
      body: 'Add the missing recipient details and submit the withdrawal again. Nothing was sent.',
    });
    expect(classifyRefusal('pay.wallet_withdraw_unavailable')).toBe('walletPaused');
    expect(classifyRefusal('pay.wallet_forbidden')).toBe('noPermission');
  });
});

describe('customer words', () => {
  it('no banned word is in any message refusals.ts gives, for every code the table sorts (as the E2E run checks)', () => {
    const codes = [
      ...Object.keys(EXACT),
      ...PREFIXES.map(([prefix]) => `${prefix}x`),
      ...SUFFIXES.map(([suffix]) => `x${suffix}`),
      'x.never_sorted',
    ];
    const contexts = [
      {},
      { asset: 'BTC', available: '1', recipient: '@a', pair: 'BTC-USDT', helpHref: '/help', low: '1', high: '2', cap: '3', open: '3' },
    ];
    for (const code of codes)
      for (const context of contexts) {
        const copy = refusalCopy(code, context);
        expect(`${copy.title} ${copy.body} ${copy.action?.label ?? ''} ${copy.reference ?? ''}`, code).not.toMatch(
          /unavailable|not connected|restricted|fixture|lifecycle/i,
        );
      }
  });
});
