import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { SMALLEST_SHARE, SMALLEST_SHARE_BESIDE_THE_APP, readEnv } from './env.js';

const start = (share: string, appEnv = 'dev', more: Record<string, string> = {}) =>
  readEnv({
    APP_ENV: appEnv,
    DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none',
    DATABASE_POOL_MAX: '1',
    VENUE_WEIGHT_PER_MINUTE: share,
    ...more,
  }).VENUE_WEIGHT_PER_MINUTE;

it('a share too small for certainty about a lost order: the service does not start, and says what it needs', () => {
  for (const share of [1, 200, SMALLEST_SHARE - 1])
    expect(() => start(String(share))).toThrow(
      `VENUE_WEIGHT_PER_MINUTE: ${share} points a minute are too few: it takes at least ${SMALLEST_SHARE} to be certain`,
    );
  expect(start(String(SMALLEST_SHARE))).toBe(SMALLEST_SHARE);
  // Blank starts, and every question is refused by its name. The tests may measure smaller ones.
  expect(start('')).toBeUndefined();
  expect(start('300', 'test')).toBe(300);
  // Where members trade in the app, no order of this page needs room, and the two can share one address.
  const beside = { PARTNER_DESK_APP_URL: 'https://app.example.com' };
  expect(start(String(SMALLEST_SHARE_BESIDE_THE_APP), 'dev', beside)).toBe(SMALLEST_SHARE_BESIDE_THE_APP);
  expect(() => start(String(SMALLEST_SHARE_BESIDE_THE_APP - 1), 'dev', beside)).toThrow('too few');
});

it('practice starts only on the beta, in dev and in tests, and only with an exchange of our own', () => {
  // Staging refuses a database without a password.
  const word = randomBytes(24).toString('hex');
  const practise = (more: Record<string, string>) =>
    readEnv({
      DATABASE_URL: `postgres://nobody:${word}@127.0.0.1:1/none`,
      DATABASE_POOL_MAX: '1',
      PARTNER_DESK_PRACTICE: 'on',
      HL_API_URL: 'http://127.0.0.1:6252',
      ...more,
    }).HL_API_URL;
  const beta = { APP_ENV: 'staging', INTAFACED_BETA_POSTURE: 'test-networks' };
  for (const there of [beta, { APP_ENV: 'dev' }, { APP_ENV: 'test' }]) expect(practise(there)).toBe('http://127.0.0.1:6252');
  // Staging without the word that makes it the beta is somewhere else.
  expect(() => practise({ APP_ENV: 'staging' })).toThrow('practice.outside_the_beta');
  expect(() => practise({ APP_ENV: 'prod' })).toThrow('APP_ENV=prod is refused');
  for (const real of [
    'https://api.hyperliquid-testnet.xyz',
    'https://exchange.example.com',
    'http://10.0.0.7:6252',
    'https://127.0.0.1.example.com',
  ])
    expect(() => practise({ ...beta, HL_API_URL: real }), real).toThrow(/practice\.with_a_real_network|mainnet/);
  // Without the word there is no exchange of our own, on the beta or in dev, and nothing but "on" is the word.
  for (const there of [beta, { APP_ENV: 'dev' }]) expect(() => practise({ ...there, PARTNER_DESK_PRACTICE: '' })).toThrow();
  expect(() => practise({ ...beta, PARTNER_DESK_PRACTICE: 'yes' })).toThrow();
});
