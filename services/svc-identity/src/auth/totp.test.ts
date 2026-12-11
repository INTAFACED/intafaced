import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, generateSecret, hotp, matchTotpStep } from './totp.js';




describe('verification', () => {
  const secret = generateSecret();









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

