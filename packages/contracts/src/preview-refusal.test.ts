import { describe, expect, it } from 'vitest';
import { isPreviewRefusal, previewRefusal, previewRefusalSchema } from './preview-refusal.js';

const built = previewRefusal('bank.loan_schedule', 'change_repayment_date');

describe('typed Preview refusal (BK-loan-09, IA-SPEC 3.3)', () => {
  it('refuses a NotConnected kind, an allowlist code, extra keys, bad engine, bad action and wrong label', () => {
    for (const change of [
      { kind: 'not_connected' },
      { code: 'vendor.email' },
      { notConnected: 'rail.bank' },
      { engine: 'Loan Schedule' },
      { engine: 'loan_schedule' },
      { action: 'Change-Date' },
      { label: 'Preview' },
    ])
      expect(previewRefusalSchema.safeParse({ ...built, ...change }).success).toBe(false);
    expect(() => previewRefusal('bank', 'repay')).toThrow();
  });
  it('isPreviewRefusal tells it apart from a NotConnected', () => {
    expect(isPreviewRefusal(built)).toBe(true);
    expect(isPreviewRefusal({ status: 'not_connected', notConnected: 'vendor.kyc' })).toBe(false);
  });
});
