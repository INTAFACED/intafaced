import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeSettings, NEEDED, readOwnerFile } from '../../../tooling/host/settings.mjs';
import {
  BETA_POSTURE_ENV,
  BETA_POSTURE_VALUE,
  KNOWN_DEV_ADDRESSES,
  KNOWN_DEV_PRIVATE_KEYS,
  PUBLISHED_DATABASE_PASSWORDS,
  PRODUCTION_POSTURE_REFUSE_CODE,
  ProductionPostureError,
  assertProductionPosture,
  baseEnvSchema,
  isProductionPosture,
  loadEnv,
  productionPostureIssues,
  productionPostureS2sIssues,
  S2S_BODY_BIND_REFUSE_CODE,
} from './index.js';

type Env = Record<string, string | undefined>;
const cred = (scheme: string, user: string, password: string, rest: string) => [scheme, '://', user, ':', password, '@', rest].join('');
const REAL = 'q8Vx2mZr7LpT4nBw9KcYh3JdFgA6sUeO1iRtXvNzMoE';
const realProd = (extra: Env = {}): Env => ({
  APP_ENV: 'prod',
  S2S_AUTH_MODE: 'keypair',
  DATABASE_URL: cred('postgres', 'svc', 'Zr7LpT4nBw9K', 'db.internal:5432/app?sslmode=verify-full'),
  ...extra,
});

describe('isProductionPosture', () => {
  it.each([
    ['dev', { APP_ENV: 'dev' }, false],
    ['test', { APP_ENV: 'test' }, false],
    ['dev inside a production container (compose)', { APP_ENV: 'dev', NODE_ENV: 'production' }, false],
    ['unset on a laptop or unit test', {}, false],
    ['unset in a production container', { NODE_ENV: 'production' }, true],
    ['empty in a production container', { APP_ENV: '', NODE_ENV: 'production' }, true],
    ['staging', { APP_ENV: 'staging' }, true],
    ['prod', { APP_ENV: 'prod' }, true],
    ['near miss "DEV"', { APP_ENV: 'DEV' }, true],
    ['typo "production"', { APP_ENV: 'production' }, true],
  ] as const)('%s', (_label, env, expected) => {
    expect(isProductionPosture(env)).toBe(expected);
  });
});

describe('productionPostureIssues', () => {
  // Catches: one blank setting, and passwords, sessions and orders go to the database in the open.
  it('refuses a database on another machine without an encrypted line that checks who answers', () => {
    const at = (rest: string, more: Env = {}) =>
      productionPostureIssues(realProd({ DATABASE_URL: cred('postgres', 'svc', 'Zr7LpT4nBw9K', rest), ...more }));
    for (const rest of ['postgres:5432/app', 'postgres:5432/app?sslmode=require', 'postgres:5432/app?sslmode=prefer'])
      expect(at(rest)).toHaveLength(1);
    expect([...at('127.0.0.1:5432/app'), ...at('postgres:5432/app', { DATABASE_WITHOUT_ENCRYPTION: 'postgres' })]).toEqual([]);
  });

  it('refuses what is for the practice exchange alone, and a door beside the keys', () => {
    expect(productionPostureIssues(realProd({ PRACTICE_VENUE_LENDS: 'on' }))).toHaveLength(1);
    expect(
      productionPostureIssues(realProd({ PRACTICE_VENUE_LENDS: 'on', APP_ENV: 'staging', [BETA_POSTURE_ENV]: BETA_POSTURE_VALUE })),
    ).toEqual([]);
    expect(productionPostureS2sIssues(realProd({ IDENTITY_FREEZE_READ_SECRET: REAL }))).toHaveLength(1);
    expect(productionPostureS2sIssues(realProd())).toEqual([]);
  });

  it('refuses every well-known Anvil key, with or without 0x and in any case', () => {
    for (const k of KNOWN_DEV_PRIVATE_KEYS) {
      expect(productionPostureIssues(realProd({ HOT_KEY: k })).length).toBe(1);
      expect(productionPostureIssues(realProd({ HOT_KEY: k.slice(2).toUpperCase() })).length).toBe(1);
    }
    expect(KNOWN_DEV_PRIVATE_KEYS).toHaveLength(20);
  });

  // Catches: a seed that somebody typed, which would stand behind every person's trading key.
  it('takes a key seed only as 32 random bytes, except for the TEST fees of the beta', () => {
    const random = randomBytes(32).toString('hex');
    for (const key of ['TRADE_AGENT_KEY_SEED', 'TRADE_BUILDER_KEY_SEED']) {
      const issues = (value: string, more = {}) => productionPostureIssues({ APP_ENV: 'production', [key]: value, ...more });
      for (const weak of ['a', 'correct horse battery staple', 'a'.repeat(64), 'ab'.repeat(32), random.slice(2)])
        expect(issues(weak), weak).toEqual([expect.stringContaining(key)]);
      expect(issues(random)).toEqual([]);
      expect(issues('')).toEqual([]);
      expect(productionPostureIssues({ APP_ENV: 'test', [key]: 'a' })).toEqual([]);
      expect(issues('a', { APP_ENV: 'staging', [BETA_POSTURE_ENV]: BETA_POSTURE_VALUE })).toHaveLength(
        key === 'TRADE_AGENT_KEY_SEED' ? 1 : 0,
      );
    }
  });

  it('refuses the Anvil mnemonic', () => {
    const issues = productionPostureIssues(
      realProd({ PAY_CRYPTO_DEPOSIT_MNEMONIC: 'Test test test test test test test test test test test junk' }),
    );
    expect(issues).toEqual([expect.stringContaining('PAY_CRYPTO_DEPOSIT_MNEMONIC')]);
  });

  it('refuses a published database password whatever the variable is called, and in query strings', () => {
    for (const [key, value] of [
      ['CONNECT_DATA_LAKE_TSDB_URL', cred('postgres', 'svc_connect_lake', 'svc_connect_lake', 'postgres:5432/x')],
      ['OPS_DB_URL', cred('postgresql', 'ops', 'intafaced', 'db/x')],
      ['DATABASE_URL_PAY', cred('postgres', 'svc_pay_prod', 'svc_pay', 'db/x')],
      ['SOME_URL', 'postgres://u@db/x?password=postgres'],
      ['PGPASSWORD', 'intafaced'],
      ['REDIS_URL', cred('redis', 'default', 'intafaced', 'cache:6379')],
    ] as const) {
      expect(productionPostureIssues(realProd({ [key]: value })).filter((one) => one.includes('published')).length, key).toBe(1);
    }
  });

  it('reads chain ids the way the schemas do (numerically)', () => {
    for (const v of ['0x7a69', '031337', '31337.0', '3.1337e4', ' 31337 ', '0x539', '1337']) {
      expect(productionPostureIssues(realProd({ PAY_CRYPTO_CHAIN_ID: v })).length, v).toBe(1);
    }
    expect(productionPostureIssues(realProd({ PAY_CRYPTO_CHAIN_ID: '8453' }))).toEqual([]);
  });

  it('recognises loopback and the local node in every spelling, across lists and other RPC-ish names', () => {
    for (const url of [
      'http://127.0.0.2:8545',
      'http://localhost.:8545',
      'http://node.localhost:8545',
      'http://[::ffff:127.0.0.1]:8545',
      'http://evm:8545',
      'http://anvil:8545',
      'https://mainnet.base.org,http://127.0.0.1:8545',
    ]) {
      expect(productionPostureIssues(realProd({ PROTOCOL_RPC_URL: url })).length, url).toBe(1);
    }
    expect(productionPostureIssues(realProd({ PROTOCOL_BUNDLER_URL: 'http://localhost:4337' })).length).toBe(1);
    expect(productionPostureIssues(realProd({ INDEXER_WS_URL: 'ws://127.0.0.1:8546' })).length).toBe(1);
    expect(productionPostureIssues(realProd({ PROTOCOL_RPC_URL: 'https://base-mainnet.g.alchemy.com/v2/abc' }))).toEqual([]);
  });

  it('refuses the well-known Anvil addresses and account 0 deployments', () => {
    for (const a of KNOWN_DEV_ADDRESSES) {
      expect(productionPostureIssues(realProd({ PROTOCOL_ROUTER_ADDRESS: a })).length, a).toBe(1);
      expect(productionPostureIssues(realProd({ PROTOCOL_ROUTER_ADDRESS: a.toLowerCase() })).length, a).toBe(1);
    }
    expect(KNOWN_DEV_ADDRESSES).toHaveLength(30);
    expect(productionPostureIssues(realProd({ PROTOCOL_ROUTER_ADDRESS: '0x4200000000000000000000000000000000000006' }))).toEqual([]);
  });

  describe('refuses a staging process that holds the service secret without require', () => {
    const held = { APP_ENV: 'staging', INTERNAL_SERVICE_SECRET: REAL };
    it.each([
      ['unset', undefined],
      ['accept-both (the migration setting)', 'accept-both'],
      ['empty', ''],
      ['a typo', 'requre'],
      ['a different case', 'Require'],
      ['padded with whitespace', ' require '],
      ['the unrelated word "required"', 'required'],
    ] as const)('%s', (_label, value) => {
      const env = realProd({ ...held, INTERNAL_SERVICE_BODY_BIND: value });
      expect(productionPostureS2sIssues(env)).toHaveLength(1);
      try {
        assertProductionPosture(env);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(ProductionPostureError);
        expect((e as ProductionPostureError).code).toBe(S2S_BODY_BIND_REFUSE_CODE);
        expect((e as ProductionPostureError).issues).toHaveLength(1);
        const message = (e as ProductionPostureError).message;
        expect(message).toContain('config.s2s_body_bind_not_required');
        expect(message).toContain('INTERNAL_SERVICE_BODY_BIND=require');
        expect(message).toContain('Refusing to start');
        expect(message).not.toContain(REAL);
      }
      expect(() => loadEnv(baseEnvSchema, { ...env, SERVICE_NAME: 'svc-x' })).toThrow(ProductionPostureError);
    });

    it('lists every problem in one error: development material first, the S2S line riding along', () => {
      try {
        assertProductionPosture(realProd({ ...held, JWT_ACCESS_SECRET: 'dev-only-a', INTERNAL_SERVICE_BODY_BIND: 'accept-both' }));
        expect.unreachable();
      } catch (e) {
        expect((e as ProductionPostureError).code).toBe(PRODUCTION_POSTURE_REFUSE_CODE);
        expect((e as ProductionPostureError).issues).toHaveLength(2);
        expect((e as ProductionPostureError).message).toContain('JWT_ACCESS_SECRET');
        expect((e as ProductionPostureError).message).toContain('INTERNAL_SERVICE_BODY_BIND');
      }
    });
  });

  it('keeps the published-password list in step with the init SQL that creates the roles', () => {
    const sql = readFileSync(resolve(import.meta.dirname, '../../../tooling/infra/postgres-init/01-service-schemas.sql'), 'utf8');
    const block = /services text\[\] := ARRAY\[([\s\S]*?)\];/.exec(sql)?.[1] ?? '';
    const names = [...block.matchAll(/'([a-z_0-9]+)'/g)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(15);
    for (const name of names) expect(PUBLISHED_DATABASE_PASSWORDS.has(`svc_${name}`), name).toBe(true);
    expect(PUBLISHED_DATABASE_PASSWORDS.has('intafaced_ops')).toBe(true);
  });

  it('never prints a value', () => {
    const secret = 'dev-only-super-secret-value-123456789012';
    const message = new ProductionPostureError('prod', productionPostureIssues(realProd({ JWT_ACCESS_SECRET: secret }))).message;
    expect(message).not.toContain(secret);
    expect(message).toContain('JWT_ACCESS_SECRET');
  });
});

describe('boot', () => {
  it('loadEnv refuses before the schema runs, so every service gets the guard', () => {
    expect(() => loadEnv(baseEnvSchema, { APP_ENV: 'prod', SERVICE_NAME: 'svc-x', JWT_ACCESS_SECRET: 'dev-only-a' })).toThrow(
      ProductionPostureError,
    );
    expect(loadEnv(baseEnvSchema, { APP_ENV: 'prod', SERVICE_NAME: 'svc-x' }).APP_ENV).toBe('prod');
    expect(loadEnv(baseEnvSchema, { APP_ENV: 'dev', SERVICE_NAME: 'svc-x', JWT_ACCESS_SECRET: 'dev-only-a' }).APP_ENV).toBe('dev');
  });
});

describe('S2S key-pair mode in production posture', () => {
  const secret = { INTERNAL_SERVICE_SECRET: 'a-real-random-secret-of-more-than-32-characters', INTERNAL_SERVICE_BODY_BIND: 'require' };
  it('a service that holds the shared secret starts in production with its own key alone', () => {
    for (const mode of ['off', undefined, 'dual', 'KEYPAIR', ''])
      expect(productionPostureS2sIssues(realProd({ ...secret, S2S_AUTH_MODE: mode })).join(' ')).toMatch(/must be exactly "keypair"/);
  });

  it('a service with a key of its own refuses to start where the word that all of them share is still set', () => {
    for (const extra of [{}, { APP_ENV: undefined, NODE_ENV: 'production' }, { APP_ENV: 'production' }]) {
      const issues = productionPostureS2sIssues(realProd({ ...secret, ...extra }));
      expect(issues, JSON.stringify(extra)).toHaveLength(1);
      expect(issues[0]).toContain('INTERNAL_SERVICE_SECRET must not be set here');
      expect(issues[0]).not.toContain(secret.INTERNAL_SERVICE_SECRET);
    }
  });

  it('every service starts with the settings that a real server makes for itself', () => {
    const at = (file: string) => readFileSync(resolve(import.meta.dirname, '../../..', file), 'utf8');
    const owner = readOwnerFile(at('tooling/host/owner.env.example'));
    for (const name of NEEDED) owner.env[name] = name === 'SITE' ? 'app.example.com' : 'x';
    const { own } = makeSettings({ as: 'production', owner, compose: at('docker-compose.apps.yml') });
    const refused = Object.entries(own).flatMap(([name, given]) =>
      productionPostureS2sIssues({ APP_ENV: 'prod', ...given }).map((issue) => `${name}: ${issue}`),
    );
    expect(refused).toEqual([]);
    expect(Object.values(own).filter((given) => given.S2S_KEYRING && !given.S2S_SIGNING_KEY)).not.toEqual([]);
  });

  it('a staging host may still run on the secret, and never on both', () => {
    for (const mode of ['keypair', 'off', undefined])
      expect(productionPostureS2sIssues(realProd({ ...secret, APP_ENV: 'staging', S2S_AUTH_MODE: mode }))).toEqual([]);
    expect(productionPostureS2sIssues(realProd({ ...secret, APP_ENV: 'staging', S2S_AUTH_MODE: 'dual' }))).toHaveLength(1);
  });

  it('a process that calls nobody needs no key, and one that has a key uses it', () => {
    for (const mode of ['keypair', undefined])
      expect(productionPostureS2sIssues(realProd({ S2S_AUTH_MODE: mode, S2S_KEYRING: 'the public halves' }))).toEqual([]);
    for (const mode of ['off', 'dual', ''])
      expect(productionPostureS2sIssues(realProd({ S2S_AUTH_MODE: mode })).join(' ')).toMatch(/must be exactly "keypair"/);
    expect(productionPostureS2sIssues(realProd({ S2S_AUTH_MODE: undefined, S2S_SIGNING_KEY: 'some-key' }))).toHaveLength(1);
  });
});
