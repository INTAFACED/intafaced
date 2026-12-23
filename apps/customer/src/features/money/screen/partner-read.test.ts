import { describe, expect, it } from 'vitest';
import { partlyRead, partnerReadOf, someUnread } from './partner-read';
import { standing, type PartRead } from './standing';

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

  it('a partner that does not answer stays unread, with no ask to verify', () => {
    expect(partnerReadOf(null, { ok: false, reason: 'unreachable', status: 502, message: 'bad gateway' })).toEqual({ state: 'unread' });
  });

  it('nothing asked yet is reading; an answer with no space the partner holds is none', () => {
    expect(partnerReadOf(null, null)).toEqual({ state: 'reading' });
    expect(partnerReadOf([], kyc)).toEqual({ state: 'none' });
  });

  // Catches: a new tester with 25 USDC saw no exposure, no weights and an empty trade simulation, because the bank
  // refuses the spending account until they are verified (beta, 23 Dec 2026).
  it('an account that waits for verification leaves the rest known; anything that did not answer does not', () => {
    const asOf = '2026-12-22T18:00:00.000Z';
    const read: PartRead = { state: 'read', asOf, rows: [{ asset: 'USDC', amount: '25' }] };
    const partner = (failure: Parameters<typeof partnerReadOf>[1]) => partnerReadOf(null, failure);
    const part = (failure: Parameters<typeof partnerReadOf>[1], venue: PartRead = read) => ({
      partner: partner(failure),
      standing: standing(
        [
          { id: 'venue', label: 'Venue', read: venue },
          { id: 'partner', label: '', read: partner(failure) as PartRead },
        ],
        { published: true, source: 'TEST', asOf, test: true, prices: [] },
        'USD',
      ),
    });
    expect(partlyRead(part(kyc))).toBe(false);
    // The Money page said “couldn’t be read” and “Not known” for the same account (beta, 23 Dec 2026).
    expect(part(kyc).standing.parts.find((p) => p.id === 'partner')).toMatchObject({ state: 'unread', unopened: true });
    // And “opens once you’re verified” to someone verified at Basic, without the level it needs (#16621).
    const gap = { needs: 'full' as const, held: 'basic' as const };
    const atBasic = part({ ...kyc, messageCopy: { key: 'verifyFirst', gap } });
    expect(atBasic.standing.parts.find((p) => p.id === 'partner')).toMatchObject({ unopened: true, needs: 'full' });
    const silent = part({ ok: false, reason: 'unreachable', status: 502, message: 'bad gateway' });
    expect(partlyRead(silent)).toBe(true);
    expect(silent.standing.parts.find((p) => p.id === 'partner')).not.toHaveProperty('unopened');
    expect(partlyRead(part(kyc, { state: 'unread' }))).toBe(true);
    expect(partlyRead(part(kyc, { ...read, missing: ['PURR'] }))).toBe(true);
    // Home said “some couldn’t be read” while it was still reading them (beta, 23 Dec 2026, #16620).
    const loading = part(kyc, { state: 'reading' });
    expect([partlyRead(loading), someUnread(loading)]).toEqual([true, false]);
    expect([someUnread(silent), someUnread(part(kyc, { state: 'unread' }))]).toEqual([true, true]);
  });
});
