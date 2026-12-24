import { describe, expect, it } from 'vitest';
import {
  BETA_CONFIRM_ENV,
  BETA_LEVEL_ENV,
  BETA_NEW_DEVICE_ENV,
  BETA_OUTER_LOGIN_KEY_ENV,
  BETA_POSTURE_ENV,
  BETA_REMEMBER_DAYS_ENV,
  BETA_SHORTCUT_PREFIX,
  BETA_SHORTCUT_REFUSE_CODE,
  BETA_TEST_PERSON_ENV,
  BETA_TEST_WALLET_ENV,
  BetaShortcutError,
  baseEnvSchema,
  betaShortcutIssues,
  betaShortcuts,
  loadEnv,
} from './index.js';

type Env = Record<string, string | undefined>;
const KEY = 'k'.repeat(32);
const PERSON = { label: 'TEST', legalName: 'TEST Person', country: 'DE', dateOfBirth: '1990-05-01' };
const shortcuts: Env = {
  [BETA_REMEMBER_DAYS_ENV]: '90',
  [BETA_NEW_DEVICE_ENV]: 'trusted',
  [BETA_OUTER_LOGIN_KEY_ENV]: KEY,
  [BETA_TEST_PERSON_ENV]: JSON.stringify(PERSON),
  [BETA_TEST_WALLET_ENV]: 'no-passkey',
  [BETA_LEVEL_ENV]: 'full',
  [BETA_CONFIRM_ENV]: 'skip',
};
const refusalOf = (env: Env): unknown => {
  try {
    loadEnv(baseEnvSchema, env);
    return null;
  } catch (err) {
    return err;
  }
};

describe('a shortcut works only where the money is TEST money', () => {
  it.each([
    ['the local test stack', { APP_ENV: 'dev' }],
    ['a test', { APP_ENV: 'test' }],
    ['the beta posture', { APP_ENV: 'staging', [BETA_POSTURE_ENV]: 'test-networks' }],
  ] as const)('%s takes it', (_label, where) => {
    const env = { ...where, ...shortcuts };
    expect(refusalOf(env)).toBeNull();
    expect(betaShortcuts(env)).toEqual({
      rememberSeconds: 90 * 86_400,
      trustNewDevice: true,
      outerLogin: { key: KEY, person: PERSON },
      testWalletWithoutPasskey: true,
      openLevel: 'full',
      skipConfirm: true,
    });
  });

  it.each([
    ['production', { APP_ENV: 'prod' }],
    ['staging without the beta posture', { APP_ENV: 'staging' }],
    ['a start that does not say where it is', {}],
    ['a production container that does not say', { NODE_ENV: 'production' }],
    ['a typo', { APP_ENV: 'production' }],
    ['a near miss', { APP_ENV: 'DEV' }],
  ] as const)('%s refuses to start with any one of them', (_label, where) => {
    for (const [key, value] of [...Object.entries(shortcuts), [`${BETA_SHORTCUT_PREFIX}ADDED_LATER`, 'on']] as [string, string][]) {
      const env = { ...where, [key]: value };
      const err = refusalOf(env);
      expect(err, key).toBeInstanceOf(BetaShortcutError);
      expect((err as BetaShortcutError).code).toBe(BETA_SHORTCUT_REFUSE_CODE);
      expect((err as Error).message).toContain(`${key} is set`);
      expect(() => betaShortcuts(env), key).toThrow(BetaShortcutError);
    }
  });

  it('production starts without them, also when one is there and blank', () => {
    expect(refusalOf({ APP_ENV: 'prod', [BETA_REMEMBER_DAYS_ENV]: ' ' })).toBeNull();
    expect(betaShortcuts({ APP_ENV: 'prod' })).toEqual({
      rememberSeconds: null,
      trustNewDevice: false,
      openLevel: null,
      skipConfirm: false,
      outerLogin: null,
      testWalletWithoutPasskey: false,
    });
  });
});

describe('a shortcut that is not understood stops the start', () => {
  it.each([
    ['a misspelled name', { [`${BETA_SHORTCUT_PREFIX}REMEMBER_DAY`]: '90' }],
    ['a name in lower case', { [`${BETA_SHORTCUT_PREFIX}NEW_DEVICE`.toLowerCase()]: 'trusted' }],
    ['no days', { [BETA_REMEMBER_DAYS_ENV]: '0' }],
    ['more days than a sign-in may last', { [BETA_REMEMBER_DAYS_ENV]: '91' }],
    ['words for days', { [BETA_REMEMBER_DAYS_ENV]: 'ninety' }],
    ['another word for trusted', { [BETA_NEW_DEVICE_ENV]: 'off' }],
    ['a level nobody defined', { [BETA_LEVEL_ENV]: 'institutional' }],
    ['another word for skip', { [BETA_CONFIRM_ENV]: 'true' }],
    ['a key somebody could guess', { [BETA_OUTER_LOGIN_KEY_ENV]: 'short', [BETA_TEST_PERSON_ENV]: JSON.stringify(PERSON) }],
    ['the outer login without a TEST person', { [BETA_OUTER_LOGIN_KEY_ENV]: KEY }],
    [
      'a person who is not marked TEST',
      { [BETA_OUTER_LOGIN_KEY_ENV]: KEY, [BETA_TEST_PERSON_ENV]: JSON.stringify({ ...PERSON, legalName: 'Somebody Real' }) },
    ],
    ['another word for no passkey', { [BETA_TEST_WALLET_ENV]: 'yes' }],
  ] as const)('%s', (_label, planted) => {
    expect(betaShortcutIssues({ APP_ENV: 'dev', ...planted })).toHaveLength(1);
    expect(refusalOf({ APP_ENV: 'dev', ...planted })).toBeInstanceOf(BetaShortcutError);
  });
});
