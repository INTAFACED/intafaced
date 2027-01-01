// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { sweep } from '../../../next/live/left-behind';
import { announcedWallet } from './announced-wallet';
import { onWalletLeaving } from './leaving';
import type { EmbeddedWalletClient } from './provider-client';

const partial = <T>(x: Partial<T>): T => x as T;
const forgets = vi.fn();
onWalletLeaving(forgets);
const wallet = {
  address: `0x${'11'.repeat(20)}`,
  providerWalletId: 'sub/wallet',
  provider: 'turnkey' as const,
  idempotencyKey: 'k',
  createdAt: '2026-12-31T00:00:00.000Z',
  test: false,
  holdsKey: false as const,
};
const provider = { id: 'turnkey' as const, displayName: 'yours', test: false, capabilities: { export: false, recovery: false } };
const offered = () =>
  announcedWallet(provider, wallet, 'INTAFACED wallet', () => partial<EmbeddedWalletClient>({ read: async () => null }))!;
const kept = () => [...Object.keys(sessionStorage), ...Object.keys(localStorage)].filter((key) => key.startsWith('if.embedded-wallet.'));

beforeEach(() => {
  sweep(null);
  forgets.mockClear();
});

// Catches: the wallet of one person, and what they signed, in the hands of whoever sits here next.
it('goes with whoever signs out, and with whoever is followed by somebody else', async () => {
  for (const next of [null, 'bob']) {
    sweep('alice');
    // As older versions of this page left it.
    localStorage.setItem('if.embedded-wallet.sent.sub/wallet:11155111', '{}');
    const hers = offered();
    await hers.provider.request({ method: 'eth_requestAccounts' });
    await hers.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0xaa36a7' }] });
    expect(kept()).toHaveLength(4);
    forgets.mockClear();
    sweep('alice');
    expect(offered().provider, 'while she is here nothing goes').toBe(hers.provider);
    expect(kept()).toHaveLength(4);
    expect(forgets).not.toHaveBeenCalled();
    sweep(next);
    expect(kept()).toEqual(next ? ['if.embedded-wallet.whose'] : []);
    expect(forgets).toHaveBeenCalledTimes(1);
    const after = offered();
    expect(after.provider).not.toBe(hers.provider);
    expect(await after.provider.request({ method: 'eth_accounts' })).toEqual([]);
  }
});

it('stays for the same person when the page loads again', async () => {
  sweep('alice');
  await offered().provider.request({ method: 'eth_requestAccounts' });
  vi.resetModules();
  const fresh = await import('../../../next/live/left-behind');
  fresh.sweep('alice');
  expect(kept()).toContain('if.embedded-wallet.connected.sub/wallet');
  vi.resetModules();
  (await import('../../../next/live/left-behind')).sweep('bob');
  expect(kept()).toEqual(['if.embedded-wallet.whose']);
});
