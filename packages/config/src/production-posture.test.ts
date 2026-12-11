import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PUBLISHED_DATABASE_PASSWORDS,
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
/** Connection URLs are assembled at runtime so no credential-shaped literal sits in the tree (the secret scan flags those). */
const cred = (scheme: string, user: string, password: string, rest: string) => [scheme, '://', user, ':', password, '@', rest].join('');
const REAL = 'q8Vx2mZr7LpT4nBw9KcYh3JdFgA6sUeO1iRtXvNzMoE';
const realProd = (extra: Env = {}): Env => ({
  APP_ENV: 'prod',
  INTERNAL_SERVICE_SECRET: REAL,
  INTERNAL_SERVICE_BODY_BIND: 'require',
  DATABASE_URL: cred('postgres', 'svc', 'Zr7LpT4nBw9K', 'db.internal:5432/app'),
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
  it.each([
    'dev-only-edge-secret-at-least-32-chars-long',
    'test-only-internal-service-secret-0123456789',
    'replace-me-before-anything-real',
    'prefix-CHANGE-ME-suffix',
  ])('refuses the placeholder %s', (value) => {
    expect(productionPostureIssues(realProd({ JWT_ACCESS_SECRET: value }))).toEqual([
      expect.stringContaining('JWT_ACCESS_SECRET holds a dev/test placeholder'),
    ]);
  });

  describe('refuses a production-posture process that holds the service secret without require', () => {
    it.each([
      ['unset', undefined],
      ['accept-both (the migration setting)', 'accept-both'],
      ['empty', ''],
      ['a typo', 'requre'],
      ['a different case', 'Require'],
      ['padded with whitespace', ' require '],
      ['the unrelated word "required"', 'required'],
    ] as const)('%s', (_label, value) => {
      const env = realProd({ INTERNAL_SERVICE_BODY_BIND: value });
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
  });

  it('keeps the published-password list in step with the init SQL that creates the roles', () => {
    const sql = readFileSync(resolve(import.meta.dirname, '../../../tooling/infra/postgres-init/01-service-schemas.sql'), 'utf8');
    const block = /services text\[\] := ARRAY\[([\s\S]*?)\];/.exec(sql)?.[1] ?? '';
    const names = [...block.matchAll(/'([a-z_0-9]+)'/g)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(15);
    for (const name of names) expect(PUBLISHED_DATABASE_PASSWORDS.has(`svc_${name}`), name).toBe(true);
    expect(PUBLISHED_DATABASE_PASSWORDS.has('intafaced_ops')).toBe(true);
  });
});
