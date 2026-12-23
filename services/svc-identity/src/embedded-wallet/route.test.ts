import { describe, expect, it } from 'vitest';
import { embeddedWalletRouteFor, embeddedWalletRouteFromSettings } from './route.js';

const BETA = { APP_ENV: 'staging', INTAFACED_BETA_POSTURE: 'test-networks' };
const WALK = 'zenyoda-0123456789.walk-1@local-test.invalid';
const OPTED = 'zenyoda-0123456789.owner-walk@local-test.invalid';
const INVITED = 'alice-gmail-com-0123456789.1@local-test.invalid';

describe('where a new wallet is made', () => {
  const setting = embeddedWalletRouteFromSettings('TEST:zenyoda', `TEST:${OPTED}`, BETA);

  it("a walker's account gets the TEST provider while an invited account gets the owner's", () => {
    expect(embeddedWalletRouteFor(setting, WALK)).toBe('test');
    expect(embeddedWalletRouteFor(setting, WALK.toUpperCase())).toBe('test');
    expect(embeddedWalletRouteFor(setting, INVITED)).toBe('owner');
    expect(embeddedWalletRouteFor(setting, null)).toBe('test');
  });

  it('the settings are TEST values, refused at boot outside the test stack or the beta, and malformed ones refuse', () => {
    expect(embeddedWalletRouteFromSettings('TEST:zenyoda', undefined, { APP_ENV: 'test' }).walkers).toBe('zenyoda');
    expect(() => embeddedWalletRouteFromSettings('TEST:zenyoda', undefined, { APP_ENV: 'production' })).toThrow(
      /IDENTITY_EMBEDDED_WALLET_WALKERS is a TEST value.*Refusing to boot/,
    );
    expect(() => embeddedWalletRouteFromSettings('zenyoda', undefined, BETA)).toThrow(/must be a TEST value/);
    expect(() => embeddedWalletRouteFromSettings('TEST:z', undefined, BETA)).toThrow(/malformed/);
    expect(() => embeddedWalletRouteFromSettings(undefined, `TEST:${OPTED}`, BETA)).toThrow(/needs IDENTITY_EMBEDDED_WALLET_WALKERS/);
    expect(() => embeddedWalletRouteFromSettings('TEST:zenyoda', 'TEST:not-an-email', BETA)).toThrow(/OWNER_WALK is malformed/);
  });
});
