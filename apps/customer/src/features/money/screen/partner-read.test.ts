import { describe, expect, it } from 'vitest';
import { partnerReadOf } from './partner-read';

// The bank's refusal of `spaces.list` before full verification, as the gate sends it on the real stack (J-ops-console-27 #1).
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
    // The gate's sentence under another code is the same ask.
    expect(partnerReadOf(null, { ...kyc, code: 'FORBIDDEN' })).toEqual({ state: 'unread', verify: true });
  });

  it('a partner that does not answer stays unread, with no ask to verify', () => {
    expect(partnerReadOf(null, { ok: false, reason: 'unreachable', status: 502, message: 'bad gateway' })).toEqual({ state: 'unread' });
  });

  it('nothing asked yet is reading; an answer with no space the partner holds is none', () => {
    expect(partnerReadOf(null, null)).toEqual({ state: 'reading' });
    expect(partnerReadOf([], kyc)).toEqual({ state: 'none' });
  });
});
