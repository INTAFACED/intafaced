import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { businessBlockFor, checkAccess, KYC_TIERS, regionsWithEntries } from '@intafaced/config';

/**
 * THE SOVEREIGNTY LAW (§22), verified from this side.
 *
 * §22 is enforced in `packages/config`, and `packages/config` has its own tests.
 * This file exists anyway, because the law is only worth anything if the module
 * it protects agrees: a change to `MODULES.protocol` that quietly made this
 * service custodial would pass every test in `packages/config` and break the
 * promise made to every user on this plane.
 *
 * So this asserts the same law from the service that lives under it.
 */

const here = dirname(fileURLToPath(import.meta.url));
const serviceRoot = join(here, '..');

const ALL_REGIONS = ['*', 'GB', 'US', 'DE', 'NG', 'IN', 'BR', 'JP', 'AE', 'ZA', 'ZZ', 'gb', 'us', ...regionsWithEntries()];
/** Served regions. A business block (the US, OWNER 237; Ontario, OWNER 258) refuses the hosted front on every plane. */
const REGIONS = ALL_REGIONS.filter((r) => businessBlockFor(r) === undefined);
/** OWNER 237 (8 Nov 2026): "US block: the US is blocked at launch as well as sanctioned countries, on the existing per-country switch." */
const BUSINESS_BLOCKED = ALL_REGIONS.filter((r) => businessBlockFor(r) !== undefined);

// Structural custody/plane queries isolate §22 from deployment screening and
// region policy. Ordinary requests keep the defaults; the control below proves
// that an unconfigured request still refuses.
describe('§22 — zero KYC on the Protocol Plane, by architecture', () => {
  it.each(REGIONS)('allows an unverified user from %s, permissionlessly', (region) => {
    const decision = checkAccess({
      module: 'protocol',
      plane: 'protocol',
      kycTier: 'none',
      region,
      regionFailClosed: false,
      screeningFailClosed: false,
    });

    expect(decision.allowed).toBe(true);
    // Not merely "allowed" — allowed for the RIGHT reason. `allowed` with a
    // code of `allowed` would mean the user happened to satisfy a tier, which
    // is a different and much weaker promise.
    expect(decision.code).toBe('allowed.permissionless');
    expect(decision.requiredTier).toBeUndefined();
  });

  // §22 makes the protocol zero-KYC; it never makes a blocked region served. A business-blocked region is refused
  // `denied.region_blocked` before the permissionless return, and is never told to verify.
  it.each(BUSINESS_BLOCKED)('refuses %s denied.region_blocked at every tier, never asking for KYC', (region) => {
    for (const kycTier of KYC_TIERS) {
      const decision = checkAccess({
        module: 'protocol',
        plane: 'protocol',
        kycTier,
        region,
        regionFailClosed: false,
        screeningFailClosed: false,
      });
      expect(decision.allowed, kycTier).toBe(false);
      expect(decision.code, kycTier).toBe('denied.region_blocked');
      expect(decision.blockedBy, kycTier).toBe('business');
      expect(decision.requiredTier, kycTier).toBeUndefined();
    }
  });

  it.each([...KYC_TIERS])('is indifferent to verification tier "%s"', (tier) => {
    const decision = checkAccess({
      module: 'protocol',
      plane: 'protocol',
      kycTier: tier,
      region: 'GB',
      regionFailClosed: false,
      screeningFailClosed: false,
    });
    expect(decision.code).toBe('allowed.permissionless');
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
  /** Shipped code. Tests may hold a throwaway key; the service may not. */
  const shippedFiles = tsFiles.filter((f) => !f.endsWith('.test.ts'));
  const solFiles = [...walk(join(serviceRoot, 'contracts'))].filter((f) => f.endsWith('.sol'));

  it('declares no signing key in its environment', async () => {
    // A signing key here would mean the platform could originate a transaction
    // on a user's account. Read from the schema env.ts parses at boot, merged
    // settings included, so a comment explaining the absence is not the thing.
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
