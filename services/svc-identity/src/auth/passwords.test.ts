import { describe, expect, it } from 'vitest';
import { algorithmOf, hashRecoveryCode, hashToken, indexOfVerifiedRecoveryCode, verifyRecoveryCodeHash } from './passwords.js';
import type { Reservation } from './attempt-lockout.js';

const TEST_MFA = {} as Reservation<'mfa'>;

describe('recovery code hashing', () => {
  it('hashes newly issued codes with salted memory-hard KDF and verifies both salted and legacy SHA-256 hashes', async () => {
    const code = 'A1B2C-D3E4F';
    const saltedA = await hashRecoveryCode(code);
    const saltedB = await hashRecoveryCode(code);
    expect(saltedA).not.toBe(saltedB);
    expect(['argon2id', 'scrypt']).toContain(algorithmOf(saltedA));
    expect(await verifyRecoveryCodeHash(saltedA, code)).toBe(true);
    expect(await verifyRecoveryCodeHash(saltedA, ` ${code} `)).toBe(true);
    expect(await verifyRecoveryCodeHash(saltedA, 'FFFFF-00000')).toBe(false);

    const legacy = hashToken('99999-11111');
    expect(await verifyRecoveryCodeHash(legacy, '99999-11111')).toBe(true);
    expect(await verifyRecoveryCodeHash(legacy, 'wrong')).toBe(false);

    const list = [saltedA, legacy];
    expect(await indexOfVerifiedRecoveryCode(TEST_MFA, list, code)).toBe(0);
    expect(await indexOfVerifiedRecoveryCode(TEST_MFA, list, '99999-11111')).toBe(1);
    expect(await indexOfVerifiedRecoveryCode(TEST_MFA, list, 'NOPE0-00000')).toBe(-1);
  });
});
