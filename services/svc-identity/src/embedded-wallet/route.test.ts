import { describe, expect, it } from 'vitest';
import { NO_WALLET_ROUTE, embeddedWalletRouteFor, embeddedWalletRouteFromSettings } from './route.js';

/** While the beta runs the owner's paid provider, only invited testers' new wallets are made there. */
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

  it('the opt-in sends exactly one walker account to the owner’s provider, and no other walk', () => {
    expect(embeddedWalletRouteFor(setting, OPTED)).toBe('owner');
    expect(embeddedWalletRouteFor(setting, 'zenyoda-0123456789.owner-walk-2@local-test.invalid')).toBe('test');
    expect(embeddedWalletRouteFor(embeddedWalletRouteFromSettings('TEST:zenyoda', undefined, BETA), OPTED)).toBe('test');
  });

  it('with no walkers set every account goes to the owner’s provider, as before', () => {
    expect(embeddedWalletRouteFromSettings(undefined, undefined, { APP_ENV: 'production' })).toEqual(NO_WALLET_ROUTE);
    expect(embeddedWalletRouteFor(NO_WALLET_ROUTE, WALK)).toBe('owner');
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

describe('embeddedWallet.route mounted', () => {
  it('answers for the signed-in person only, never for an id in the input', async () => {
    const { createEmbeddedWalletRouter } = await import('./router.js');
    const asked: string[] = [];
    const ALICE = '11111111-1111-4111-8111-111111111111';
    const caller = createEmbeddedWalletRouter(null, async (userId) => {
      asked.push(userId);
      return 'test';
    }).createCaller({
      principal: { userId: ALICE, scopes: ['identity:read'], kycTier: 0, kind: 'user' },
      service: null,
      region: 'XX',
      requestId: 'r',
    } as never);
    expect(await caller.embeddedWallet.route()).toEqual({ at: 'test' });
    expect(asked).toEqual([ALICE]);
  });
});
