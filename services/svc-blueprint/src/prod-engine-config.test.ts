import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROD_ENGINE_CONFIG_CODE } from './prod-engine.js';

const BASE_ENV = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  DATABASE_POOL_MAX: '10',
  EDGE_PRINCIPAL_SECRET: 'an-edge-principal-secret-long-enough-for-the-schema',
};

async function loadEnvModule(overrides: Record<string, string | undefined>): Promise<unknown> {
  vi.resetModules();
  vi.unstubAllEnvs();
  // The import sees only what this test sets. With APP_ENV=prod the production-posture guard reads every variable,
  // so anything the runner holds (CI's local chain URLs, a branch name in GITHUB_HEAD_REF) would be refused
  // before the engine check this file is about.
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
    // A pull request's branch name reaches the runner as GITHUB_HEAD_REF; this file must not depend on it.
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
