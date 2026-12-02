import { describe, expect, it } from 'vitest';
import { getAddress, type Address } from 'viem';
import { embeddedWalletKey } from '@intafaced/contracts/protocol-embedded-wallet';
import { EmbeddedWalletRefusedError, MemoryEmbeddedWalletStore, createEmbeddedWallet, type EmbeddedWalletRow } from './embedded.js';
import {
  MemoryPaidSignatureStore,
  monthOf,
  paidSignatureCeilingFromSetting,
  spendPaidSignature,
  type PaidSignatureDeps,
  type PaidSignaturesLine,
} from './paid-signatures.js';
import {
  OWNER_PROVIDER_INFO,
  ProviderUnavailableError,
  TEST_PROVIDER_DISPLAY_NAME,
  type EmbeddedWalletProviderAdapter,
} from './provider.js';

/** Every signature prepared for a wallet at the owner's paid provider spends one of the month's (UTC) ceiling. */
const WALKER = '22222222-2222-4222-8222-222222222222';
const TESTER = '44444444-4444-4444-8444-444444444444';
const OWNER_ADDRESS = getAddress('0x4444444444444444444444444444444444444444');
const TEST_ADDRESS = getAddress('0x2222222222222222222222222222222222222222');
const NOV = new Date('2026-11-29T12:00:00.000Z');
const DEC_1 = new Date('2026-12-01T00:00:00.000Z');
const PASSKEY = { credentialId: 'Y3JlZC1h', publicKey: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE', algorithm: -7 } as const;

const row = (userId: string, address: Address, test: boolean): EmbeddedWalletRow => ({
  userId,
  idempotencyKey: embeddedWalletKey(userId),
  provider: test ? 'test' : 'turnkey',
  providerWalletId: `w-${userId}`,
  address,
  test,
  createdAt: NOV,
});

async function setup(ceiling: number | null = 400) {
  const store = new MemoryEmbeddedWalletStore();
  await store.insert(row(TESTER, OWNER_ADDRESS, false));
  await store.insert(row(WALKER, TEST_ADDRESS, true));
  const lines: PaidSignaturesLine[] = [];
  const paid = new MemoryPaidSignatureStore();
  const deps: PaidSignatureDeps = { store, paid, ceiling: () => ceiling, log: (l) => lines.push(l) };
  return { deps, paid, lines };
}

async function refusal(work: () => Promise<unknown>) {
  try {
    await work();
  } catch (err) {
    if (err instanceof EmbeddedWalletRefusedError) return { code: err.code, message: err.message };
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('the monthly ceiling on paid signatures', () => {
  it('the 401st prepare in a month is refused with the typed error in plain words, and the 1st of the next month passes', async () => {
    const { deps, paid, lines } = await setup(400);
    // 10 distinct testers spend their 40-signature monthly shares to reach the 400 shared ceiling.
    const testerId = (i: number) => `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`;
    const testerAddress = (i: number) => getAddress(`0x444444444444444444444444444444444444${String(i).padStart(4, '0')}`);
    const store = deps.store as MemoryEmbeddedWalletStore;
    for (let u = 1; u <= 10; u++) {
      const uid = testerId(u);
      const addr = testerAddress(u);
      await store.insert(row(uid, addr, false));
      for (let n = 1; n <= 40; n++)
        expect(await spendPaidSignature(deps, { userId: uid, address: addr, key: `order:${n}`, now: NOV })).toEqual({
          counted: true,
        });
    }
    const refused = await refusal(() => spendPaidSignature(deps, { userId: TESTER, address: OWNER_ADDRESS, key: 'order:401', now: NOV }));
    expect(refused.code).toBe('wallet.paid_signatures_spent');
    expect(refused.message).toBe(
      "This month's 400 signatures at the beta's wallet provider are used up, so nothing was prepared and nothing will be signed. Signing opens again on 2026-12-01 (UTC).",
    );
    expect(await paid.count('2026-11')).toBe(400);
    expect(lines.at(-1)).toEqual({ msg: 'protocol.paid_signatures', month: '2026-11', count: 400, ceiling: 400, at: NOV.toISOString() });
    expect(await spendPaidSignature(deps, { userId: TESTER, address: OWNER_ADDRESS, key: 'order:401', now: DEC_1 })).toEqual({
      counted: true,
    });
    expect(await paid.count('2026-12')).toBe(1);
    expect(lines.at(-1)).toMatchObject({ month: '2026-12', count: 1 });
  });

  it('the same action prepared again is counted once', async () => {
    const { deps, paid } = await setup(2);
    await spendPaidSignature(deps, { userId: TESTER, address: OWNER_ADDRESS, key: 'approve-agent:1', now: NOV });
    expect(await spendPaidSignature(deps, { userId: TESTER, address: OWNER_ADDRESS, key: 'approve-agent:1', now: NOV })).toEqual({
      counted: false,
    });
    expect(await paid.count(monthOf(NOV))).toBe(1);
  });

  it('a wallet at the TEST provider, another wallet, or a person with none costs nothing and is never refused', async () => {
    const { deps, paid } = await setup(null);
    expect(await spendPaidSignature(deps, { userId: WALKER, address: TEST_ADDRESS, key: 'k', now: NOV })).toEqual({ counted: false });
    expect(await spendPaidSignature(deps, { userId: TESTER, address: TEST_ADDRESS, key: 'k', now: NOV })).toEqual({ counted: false });
    expect(
      await spendPaidSignature(deps, { userId: '55555555-5555-4555-8555-555555555555', address: OWNER_ADDRESS, key: 'k', now: NOV }),
    ).toEqual({ counted: false });
    expect(await paid.count(monthOf(NOV))).toBe(0);
  });

  it('a blank ceiling refuses every signature at the owner’s provider; the setting is a whole number or refuses to boot', async () => {
    const { deps } = await setup(null);
    expect(
      (await refusal(() => spendPaidSignature(deps, { userId: TESTER, address: OWNER_ADDRESS.toLowerCase(), key: 'k', now: NOV }))).code,
    ).toBe('wallet.paid_signature_ceiling_unset');
    expect(paidSignatureCeilingFromSetting(undefined)).toBeNull();
    expect(paidSignatureCeilingFromSetting(' 400 ')).toBe(400);
    for (const bad of ['0', '-1', '4.5', 'many', '400 a month'])
      expect(() => paidSignatureCeilingFromSetting(bad)).toThrow(/PROTOCOL_PAID_SIGNATURES_PER_MONTH.*Refusing to boot/);
  });
});

describe('walkers stay on the TEST provider while the beta runs the owner’s', () => {
  const provider = (id: 'test' | 'turnkey') => {
    const made: string[] = [];
    const adapter: EmbeddedWalletProviderAdapter = {
      info:
        id === 'test'
          ? { id, displayName: TEST_PROVIDER_DISPLAY_NAME, test: true, capabilities: { export: true, recovery: true } }
          : OWNER_PROVIDER_INFO,
      async createWallet(input) {
        made.push(input.ownerRef);
        return { walletId: `${id}-${input.ownerRef}`, address: id === 'test' ? TEST_ADDRESS : OWNER_ADDRESS, ownerRef: input.ownerRef };
      },
    };
    return { adapter, made };
  };
  const routed = (routeOf: (forwarded: Record<string, string> | undefined) => Promise<'owner' | 'test'>) => {
    const owner = provider('turnkey');
    const test = provider('test');
    const store = new MemoryEmbeddedWalletStore();
    const deps = {
      store,
      setting: () => ({ kind: 'ready' as const, adapter: owner.adapter, testRoute: { adapter: test.adapter, route: routeOf } }),
    };
    return { deps, owner, test, store };
  };
  const forwardedFor = (who: string) => ({ 'x-intafaced-principal': who });

  it("a walker's account gets a TEST wallet and an invited account gets the owner's, each as svc-identity routes it", async () => {
    const { deps, owner, test } = routed(async (f) => (f?.['x-intafaced-principal'] === WALKER ? 'test' : 'owner'));
    const walker = await createEmbeddedWallet(deps, { userId: WALKER, passkey: PASSKEY, forwarded: forwardedFor(WALKER) }, NOV);
    expect(walker.row).toMatchObject({ provider: 'test', test: true, address: TEST_ADDRESS });
    const tester = await createEmbeddedWallet(deps, { userId: TESTER, passkey: PASSKEY, forwarded: forwardedFor(TESTER) }, NOV);
    expect(tester.row).toMatchObject({ provider: 'turnkey', test: false, address: OWNER_ADDRESS });
    expect(test.made).toEqual([WALKER]);
    expect(owner.made).toEqual([TESTER]);
  });

  it('a route that cannot be read makes no wallet anywhere, and a recorded wallet is never routed again', async () => {
    const asked: string[] = [];
    const { deps, owner, test, store } = routed(async () => {
      asked.push('route');
      throw new ProviderUnavailableError('your wallet provider', 'could not be chosen: svc-identity did not answer');
    });
    const down = await refusal(() =>
      createEmbeddedWallet(deps, { userId: TESTER, passkey: PASSKEY, forwarded: forwardedFor(TESTER) }, NOV),
    );
    expect(down.code).toBe('wallet.embedded_provider_down');
    expect(owner.made).toEqual([]);
    expect(test.made).toEqual([]);
    await store.insert(row(TESTER, OWNER_ADDRESS, false));
    expect((await createEmbeddedWallet(deps, { userId: TESTER, passkey: PASSKEY }, NOV)).created).toBe(false);
    expect(asked).toEqual(['route']);
  });
});

describe('the turnkey setting with the TEST provider beside it', () => {
  it('keeps the TEST provider for routed walkers on the test stack or the beta, and refuses to boot with it anywhere else', async () => {
    const { embeddedWalletFromSetting } = await import('./provider.js');
    const identity = 'http://127.0.0.1:4002';
    const auth = { internalSecret: 'protocol-paid-signatures-internal-secret' };
    const alone = embeddedWalletFromSetting('turnkey', undefined, 'production', fetch, undefined, identity, auth);
    expect(alone.kind === 'ready' && alone.testRoute).toBeUndefined();
    const beta = embeddedWalletFromSetting('turnkey', 'http://127.0.0.1:14561', 'staging', fetch, 'test-networks', identity, auth);
    expect(beta.kind === 'ready' && beta.testRoute?.adapter.info.test).toBe(true);
    expect(() => embeddedWalletFromSetting('turnkey', 'http://127.0.0.1:14561', 'production', fetch, undefined, identity, auth)).toThrow(
      /PROTOCOL_EMBEDDED_WALLET_TEST_URL beside turnkey.*Refusing to boot/,
    );
  });
});
