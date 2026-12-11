import { afterEach, describe, expect, it, vi } from 'vitest';

const SECRET = 's'.repeat(32);
const OTHER = '0x1111111111111111111111111111111111111111';

const BASE_ENV = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  DATABASE_POOL_MAX: '10',
  EDGE_PRINCIPAL_SECRET: SECRET,
  INDEXER_CHAIN_ID: '1',
  INDEXER_RPC_URL: 'http://127.0.0.1:8545',
  INDEXER_VENUE_ADDRESS: OTHER,
  INDEXER_START_HEIGHT: '0',
  INDEXER_FINALITY_DEPTH: '64',
  INDEXER_BATCH_SIZE: '200',
};

async function loadWith(overrides: Record<string, string | undefined> = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('APP_ENV', undefined);
  vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', undefined);
  vi.stubEnv('INDEXER_CHAIN_ID', undefined);
  vi.stubEnv('INDEXER_RPC_URL', undefined);
  vi.stubEnv('INDEXER_VENUE_ADDRESS', undefined);
  vi.stubEnv('INDEXER_START_HEIGHT', undefined);
  vi.stubEnv('INDEXER_FINALITY_DEPTH', undefined);
  vi.stubEnv('INDEXER_BATCH_SIZE', undefined);
  for (const [key, value] of Object.entries({ ...BASE_ENV, ...overrides })) {
    vi.stubEnv(key, value);
  }
  const module = await import('./env.js');
  return module.env;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('svc-indexer INDEXER_VENUE_ADDRESS refuse-closed', () => {
  it('env.ts has no fixture CLOB or zero-address fallback', async () => {
    await expect(loadWith({ INDEXER_VENUE_ADDRESS: undefined })).rejects.toThrow(
      'INDEXER_VENUE_ADDRESS is unset — will not publish fixture CLOB 0x0116686E2291dbd5e317F47faDBFb43B599786Ef as venue',
    );
    await expect(loadWith({ INDEXER_VENUE_ADDRESS: '' })).rejects.toThrow(
      'INDEXER_VENUE_ADDRESS is unset — will not publish fixture CLOB 0x0116686E2291dbd5e317F47faDBFb43B599786Ef as venue',
    );
  });


  it('unset INDEXER_VENUE_ADDRESS refuses (no silent fixture CLOB)', async () => {
    await expect(loadWith({ INDEXER_VENUE_ADDRESS: undefined })).rejects.toThrow(/INDEXER_VENUE_ADDRESS/);
  });

  it('blank INDEXER_VENUE_ADDRESS refuses', async () => {
    await expect(loadWith({ INDEXER_VENUE_ADDRESS: '' })).rejects.toThrow(/INDEXER_VENUE_ADDRESS/);
  });

  it('whitespace INDEXER_VENUE_ADDRESS refuses', async () => {
    await expect(loadWith({ INDEXER_VENUE_ADDRESS: '   ' })).rejects.toThrow(/INDEXER_VENUE_ADDRESS/);
  });

  it('garbage INDEXER_VENUE_ADDRESS refuses', async () => {
    await expect(loadWith({ INDEXER_VENUE_ADDRESS: 'clob' })).rejects.toThrow(/INDEXER_VENUE_ADDRESS/);
  });


});
