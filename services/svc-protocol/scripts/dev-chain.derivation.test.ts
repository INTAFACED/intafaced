import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const calls = { mnemonicToAccount: 0, pbkdf2Sync: 0 };

vi.mock('viem/accounts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('viem/accounts')>();
  return {
    ...actual,
    mnemonicToAccount: (...args: Parameters<typeof actual.mnemonicToAccount>) => {
      calls.mnemonicToAccount += 1;
      return actual.mnemonicToAccount(...args);
    },
  };
});

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return {
    ...actual,
    pbkdf2Sync: (...args: Parameters<typeof actual.pbkdf2Sync>) => {
      calls.pbkdf2Sync += 1;
      return actual.pbkdf2Sync(...args);
    },
  };
});

const serviceRoot = join(import.meta.dirname, '..');

function suiteUrl(name: string): string {
  return pathToFileURL(join(serviceRoot, name)).href;
}

async function loadDevChain() {
  vi.resetModules();
  calls.mnemonicToAccount = 0;
  calls.pbkdf2Sync = 0;
  return import('./dev-chain.js');
}

describe('suite account derivation', () => {
  it('derives the HD seed once and returns the same account object', async () => {
    const { devAccount, suiteAccount } = await loadDevChain();

    for (let i = 0; i < 30; i += 1) {
      suiteAccount(suiteUrl(`src/suite-${i}.onchain.test.ts`));
    }
    for (let i = 0; i < 10; i += 1) {
      devAccount(i);
    }

    expect(calls.mnemonicToAccount + calls.pbkdf2Sync).toBeLessThanOrEqual(1);
    expect(calls.pbkdf2Sync).toBe(1);

    const url = suiteUrl('src/lending/lending-oracle.onchain.test.ts');
    const first = suiteAccount(url);
    expect(suiteAccount(url)).toBe(first);
  }, 17_000);
});
