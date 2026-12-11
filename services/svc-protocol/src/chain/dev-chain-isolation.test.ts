import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { devAccount, PUBLIC_ANVIL_DEV_ACCOUNT_0_ADDRESS, suiteAccount, suiteId, suiteSenderIndex } from '../../scripts/dev-chain.js';

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = join(here, '..');
const serviceRoot = join(srcRoot, '..');

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', '.turbo', 'coverage'].includes(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else yield full;
  }
}

const selfPath = fileURLToPath(import.meta.url);
const testFiles = [...walk(srcRoot)].filter((f) => f.endsWith('.test.ts') && f !== selfPath);

const label = (f: string) => relative(serviceRoot, f).replace(/\\/g, '/');

const onChainSuites = testFiles.filter((f) => /devSuiteClients\(\s*import\.meta\.url/.test(readFileSync(f, 'utf8')));

const PREFUNDED = new Set(Array.from({ length: 10 }, (_, i) => devAccount(i).address.toLowerCase()));

const senders = new Map<string, string[]>();
for (const file of onChainSuites) {
  const address = suiteAccount(pathToFileURL(file).href).address.toLowerCase();
  senders.set(address, [...(senders.get(address) ?? []), label(file)]);
}

describe('every on-chain suite sends from an account no other suite sends from', () => {
  it('found the on-chain suites at all', () => {
    expect(onChainSuites.length).toBeGreaterThanOrEqual(6);
  });

  it('gives every suite a distinct sender', () => {
    const collisions = [...senders.entries()].filter(([, files]) => files.length > 1);
    expect(collisions.map(([address, files]) => `${address} ← ${files.join(' + ')}`)).toEqual([]);
    expect(senders.size).toBe(onChainSuites.length);
  });

  it('never lands a suite on one of anvil\u2019s ten pre-funded accounts', () => {
    for (const [address, files] of senders) {
      expect(PREFUNDED.has(address), `${files.join(' + ')} derived a pre-funded account`).toBe(false);
    }
    expect(devAccount(0).address).toBe(PUBLIC_ANVIL_DEV_ACCOUNT_0_ADDRESS);
    expect(PREFUNDED.has(devAccount(0).address.toLowerCase())).toBe(true);
  }, 30_000);

  it('leaves no suite picking an anvil index by hand', () => {
    // The thing that actually drifted. `devChainClients(url, id, N)` is for
    // `scripts/deploy-dev.ts`, which owns index 0 on purpose; a test file
    // calling it is a suite choosing a sender out of a comment again.
    const offenders = testFiles.filter((f) => /\bdevChainClients\s*\(/.test(readFileSync(f, 'utf8')));
    expect(offenders.map(label)).toEqual([]);
  });
});

describe('the derivation itself', () => {
  it('keys off the path from services/ down, so a worktree and CI agree', () => {
    const a = 'file:///home/runner/work/intafaced/intafaced/services/svc-protocol/src/amm/pool-factory-onchain.test.ts';
    const b = 'file:///C:/Users/dev/plug-x-inta-worktrees/fix-x/services/svc-protocol/src/amm/pool-factory-onchain.test.ts';
    expect(suiteId(a)).toBe('services/svc-protocol/src/amm/pool-factory-onchain.test.ts');
    expect(suiteId(b)).toBe(suiteId(a));
    expect(suiteSenderIndex(b)).toBe(suiteSenderIndex(a));
  });

  it('separates the two files that used to share index 3', () => {
    const base = 'file:///repo/services/svc-protocol/src';
    expect(suiteSenderIndex(`${base}/launch/token-factory-onchain.test.ts`)).not.toBe(
      suiteSenderIndex(`${base}/amm/pool-factory-onchain.test.ts`),
    );
  });
});
