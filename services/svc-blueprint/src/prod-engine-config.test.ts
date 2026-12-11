import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROD_ENGINE_CONFIG_CODE, ProdEngineConfigError, assertProdEngine, isLoopbackEngineUrl } from './prod-engine.js';

const BASE_ENV = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  DATABASE_POOL_MAX: '10',
  EDGE_PRINCIPAL_SECRET: 'an-edge-principal-secret-long-enough-for-the-schema',
};


async function loadEnvModule(overrides: Record<string, string | undefined>): Promise<unknown> {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const key of Object.keys(process.env)) vi.stubEnv(key, undefined);
  vi.stubEnv('NODE_ENV', 'test');
  for (const [key, value] of Object.entries({ ...BASE_ENV, ...overrides })) {
    vi.stubEnv(key, value);
  }
  return import('./env.js');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('assertProdEngine — prod refuses mock and loopback', () => {





  it('throws blueprint.prod_engine_config for every loopback engine URL in prod', () => {
    const loopbacks = [
      'http://127.0.0.2',
      'http://127.0.0.0:4108',
      'http://127.255.255.255:4108',
      'http://localhost.',
      'http://localhost.:4108',
      'http://LOCALHOST.',
      'http://[::ffff:127.0.0.1]',
      'http://[::ffff:127.0.0.1]:4108',
      'http://[::ffff:7f00:1]',
      'http://[::ffff:7f00:2]:4108',
      'http://[::ffff:7fff:ffff]',
      'http://localhost:4108',
      'http://127.0.0.1:4108',
      'http://[::1]:4108',
      'http://0.0.0.0:4108',
    ];

    for (const url of loopbacks) {
      expect(isLoopbackEngineUrl(url), url).toBe(true);
      try {
        assertProdEngine({
          APP_ENV: 'prod',
          BLUEPRINT_ENGINE_MODE: 'http',
          BLUEPRINT_ENGINE_URL: url,
        });
        expect.unreachable(`must throw for ${url}`);
      } catch (err) {
        expect(err, url).toBeInstanceOf(ProdEngineConfigError);
        expect((err as ProdEngineConfigError).code, url).toBe(PROD_ENGINE_CONFIG_CODE);
      }
    }
  });


});

describe('env load — prod refuses unpublished URL, not only an explicit mock', () => {
  it('refuses APP_ENV=prod + MODE=mock at import', async () => {
    await expect(
      loadEnvModule({
        APP_ENV: 'prod',
        BLUEPRINT_ENGINE_MODE: 'mock',
        BLUEPRINT_ENGINE_URL: 'https://neural-engine.internal/v1',
      }),
    ).rejects.toMatchObject({ name: 'ProdEngineConfigError', code: PROD_ENGINE_CONFIG_CODE });
  });


  it('refuses for the engine, not the runner, when the CI branch name holds a placeholder word (#11312)', async () => {
    const before = process.env.GITHUB_HEAD_REF;
    process.env.GITHUB_HEAD_REF = 't3/bug-test-base-test-only-fix';
    try {
      await expect(loadEnvModule({ APP_ENV: 'prod', BLUEPRINT_ENGINE_MODE: 'http' })).rejects.toThrow(/BLUEPRINT_ENGINE_URL/);
    } finally {
      if (before === undefined) delete process.env.GITHUB_HEAD_REF;
      else process.env.GITHUB_HEAD_REF = before;
    }
  });

});

