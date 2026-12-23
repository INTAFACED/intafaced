import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { base32Decode, base32Encode, generateSecret, hotp, matchTotpStep, totp, verifyTotp } from './totp.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('TOTP — RFC 6238 Appendix B', () => {
  const secretBase32 = base32Encode(Buffer.from('12345678901234567890'));

  const vectors: Array<[number, string]> = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ];

  it.each(vectors)('t=%i → %s', (seconds, code) => {
    expect(totp(secretBase32, { at: new Date(seconds * 1000), digits: 8 })).toBe(code);
  });
});

describe('verification', () => {
  const secret = generateSecret();

  // Catches: a widened default drift window (window 2) accepting a code exactly two steps old or ahead; the old case only tried three steps back, which window 2 still refuses, and types cannot see the default.
  it('rejects a code two steps away — the window is bounded on purpose', () => {
    const now = new Date(TEST_NOW_MS);
    const stale = new Date(now.getTime() - 90_000);
    expect(verifyTotp(secret, totp(secret, { at: stale }), { at: now })).toBe(false);
    const seed = base32Encode(Buffer.from('12345678901234567890'));
    const at = new Date('2026-01-01T00:00:15.000Z');
    expect(verifyTotp(seed, totp(seed, { at: new Date(at.getTime() - 60_000) }), { at })).toBe(false);
    expect(verifyTotp(seed, totp(seed, { at: new Date(at.getTime() + 60_000) }), { at })).toBe(false);
  });

  it('matches a fresh code to its own unspent step when it equals a spent step’s code', () => {
    const seed = base32Encode(Buffer.from('12345678901234567890'));
    const key = base32Decode(seed);
    expect(hotp(key, 153567n)).toBe('468457');
    expect(hotp(key, 153569n)).toBe('468457');
    const at = new Date(153568 * 30_000 + 1_000);
    expect(matchTotpStep(seed, '468457', { at })).toBe(153567n);
    expect(matchTotpStep(seed, '468457', { at, after: 153568n })).toBe(153569n);
    expect(matchTotpStep(seed, '468457', { at, after: 153569n })).toBeNull();
    expect(matchTotpStep(seed, hotp(key, 153568n), { at, after: 153568n })).toBeNull();
  });
});
