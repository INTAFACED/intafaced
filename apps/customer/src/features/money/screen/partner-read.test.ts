import { describe, expect, it } from 'vitest';
import { partnerReadOf } from './partner-read';

const kyc = {
  ok: false as const,
  reason: 'forbidden' as const,
  status: 403,
  code: 'denied.kyc_required',
  message: 'Verification tier "full" required for bank in XX',
};

describe('the partner read on Assets', () => {
  it('a refusal for want of verification says verify, never that the partner did not answer (J-ops-console-27 #1)', () => {
    expect(partnerReadOf(null, kyc)).toEqual({ state: 'unread', verify: true });
    expect(partnerReadOf(null, { ...kyc, code: 'FORBIDDEN' })).toEqual({ state: 'unread', verify: true });
  });

  // Catches: "opens once you’re verified" to someone verified at Basic, without the level it needs (#16621).
  it('names the level that is missing', () => {
    const gap = { needs: 'full' as const, held: 'basic' as const };
    expect(partnerReadOf(null, { ...kyc, messageCopy: { key: 'verifyFirst', gap } })).toEqual({ state: 'unread', verify: true, gap });
  });

  it('no answer is no refusal: it is unread, and nobody is told to verify', () => {
    expect(partnerReadOf(null, { ok: false, reason: 'unreachable', status: 502, message: 'bad gateway' })).toEqual({ state: 'unread' });
    expect(partnerReadOf(null, null)).toEqual({ state: 'reading' });
  });
});
