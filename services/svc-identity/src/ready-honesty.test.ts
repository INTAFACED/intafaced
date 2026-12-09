/**
 * GET /ready must not hide KYC vault / ledger payout unwired behind argon2.
 * Key/URL set is config. This door does not fetch.
 */
import { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { flagEnvPin, identityReadyHonesty } from './ready-honesty.js';

describe('identity /ready honesty — registration / waitlist env pins', () => {
  const apps: FastifyInstance[] = [];
  afterEach(async () => {
    while (apps.length) {
      const app = apps.pop();
      if (app) await app.close();
    }
  });

  it('flagEnvPin is the env pin, not drop-clock isEnabled', () => {
    expect(flagEnvPin(undefined)).toBeNull();
    expect(flagEnvPin(null)).toBeNull();
    expect(flagEnvPin('on')).toBe(true);
    expect(flagEnvPin('true')).toBe(true);
    expect(flagEnvPin('1')).toBe(true);
    expect(flagEnvPin('yes')).toBe(true);
    expect(flagEnvPin('ON')).toBe(true);
    expect(flagEnvPin('off')).toBe(false);
    expect(flagEnvPin('')).toBeNull();
    expect(flagEnvPin('   ')).toBeNull();
    expect(flagEnvPin('0')).toBe(false);
    expect(flagEnvPin('false')).toBe(false);
    expect(flagEnvPin('no')).toBe(false);
    expect(flagEnvPin('maybe')).toBe(false);
  });

  it('a blank compose pin is not reported as waitlist off', () => {
    const body = identityReadyHonesty({
      kycDocKey: '',
      ledgerUrl: undefined,
      registrationOpen: true,
      waitlistEnabled: '',
      referralQueue: '   ',
      launchDrop: '0',
    });
    expect(body.waitlistEnabled).toBeNull();
    expect(body.referralQueue).toBeNull();
    expect(body.launchDrop).toBe('0');
  });
});
