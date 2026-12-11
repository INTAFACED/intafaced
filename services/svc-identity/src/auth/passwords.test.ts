import { describe, expect, it } from 'vitest';
import { algorithmOf, assertPasswordNotBreached, breachedPasswordScreening, parseBreachedPasswords, useBreachedPasswords, hashRecoveryCode, hashToken, indexOfVerifiedRecoveryCode, verifyRecoveryCodeHash } from './passwords.js';




describe('breached-password list', () => {

  it('refuses a listed password with its own code, and screens nothing while unset', () => {
    try {
      useBreachedPasswords(null);
      expect(breachedPasswordScreening()).toBe('unset');
      expect(() => assertPasswordNotBreached('TEST-breached-password-0001')).not.toThrow();
      useBreachedPasswords(parseBreachedPasswords('638F34801EC5D76EE0162EDF72DBAA147110536D'));
      expect(breachedPasswordScreening()).toBe('on');
      expect(() => assertPasswordNotBreached('TEST-breached-password-0001')).toThrow(
        expect.objectContaining({ code: 'auth.password_breached' }) as Error,
      );
      expect(() => assertPasswordNotBreached('TEST-breached-password-0002')).not.toThrow();
    } finally {
      useBreachedPasswords(null);
    }
  });
});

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
    expect(await indexOfVerifiedRecoveryCode(list, code)).toBe(0);
    expect(await indexOfVerifiedRecoveryCode(list, '99999-11111')).toBe(1);
    expect(await indexOfVerifiedRecoveryCode(list, 'NOPE0-00000')).toBe(-1);
  });
});
