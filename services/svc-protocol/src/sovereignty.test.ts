import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { checkAccess, SCREENING_FAIL_CLOSED_ENV, UNSET_SCREENING_LIST } from '@intafaced/config';

const here = dirname(fileURLToPath(import.meta.url));
const serviceRoot = join(here, '..');


describe('§22 — zero KYC on the Protocol Plane, by architecture', () => {







  it('isolates the structural probe without clearing an ordinary unconfigured request', () => {
    const previous = process.env[SCREENING_FAIL_CLOSED_ENV];
    delete process.env[SCREENING_FAIL_CLOSED_ENV];
    try {
      const query = { module: 'protocol', plane: 'protocol', region: 'XX', kycTier: 'none', screening: UNSET_SCREENING_LIST } as const;
      const structural = checkAccess({ ...query, regionFailClosed: false, screeningFailClosed: false });
      expect(structural.code).toBe('allowed.permissionless');
      expect(structural.regionResolved).toBe(false);
      expect(structural.screening).toMatchObject({
        declaration: 'unset',
        listConfigured: false,
        moneyGrade: 'unconfigured',
        readsAsScreenedClean: false,
      });
      const request = checkAccess(query);
      expect(request.allowed).toBe(false);
      expect(request.code).toBe('denied.screening_unconfigured');
      expect(request.regionResolved).toBe(false);
      expect(request.screening).toEqual(structural.screening);
    } finally {
      if (previous === undefined) delete process.env[SCREENING_FAIL_CLOSED_ENV];
      else process.env[SCREENING_FAIL_CLOSED_ENV] = previous;
    }
  });
});

describe('§16.10 — the custody boundary, asserted from inside the service', () => {
  function* walk(dir: string): Generator<string> {
    for (const name of readdirSync(dir)) {
      if (['node_modules', 'dist', '.turbo', 'coverage'].includes(name)) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) yield* walk(full);
      else yield full;
    }
  }

  const tsFiles = [...walk(join(serviceRoot, 'src'))].filter((f) => f.endsWith('.ts'));
  const shippedFiles = tsFiles.filter((f) => !f.endsWith('.test.ts'));
  const solFiles = [...walk(join(serviceRoot, 'contracts'))].filter((f) => f.endsWith('.sol'));



  it('declares no signing key in its environment', async () => {
    for (const [key, value] of Object.entries({
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      DATABASE_POOL_MAX: '1',
      EDGE_PRINCIPAL_SECRET: 's'.repeat(32),
      PROTOCOL_CHAIN_ID: '1',
      PROTOCOL_RPC_URL: 'http://127.0.0.1:8545',
      PROTOCOL_ENTRYPOINT_ADDRESS: '0x0000000071727De22E5E9d8BAf0edAc6f37da032',
    }))
      vi.stubEnv(key, value);
    vi.resetModules();
    const { schema: envSchema } = await import('./env.js');
    vi.unstubAllEnvs();
    const names = Object.keys(envSchema.shape);
    expect(names.length).toBeGreaterThan(10);
    expect(names.filter((name) => /(PRIVATE_KEY|MNEMONIC|SEED_PHRASE|SIGNER_KEY|SECRET_KEY)/.test(name))).toEqual([]);
  });

  it('creates no viem wallet client in shipped code — reads only', () => {
    for (const file of shippedFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} creates a wallet client`).not.toMatch(/createWalletClient|privateKeyToAccount/);
    }
  });




});
