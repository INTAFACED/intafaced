// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../session', async (original) => ({
  ...(await original<typeof import('../session')>()),
  useSession: () => ({ userId: 'u1', api: {} }),
}));
import { SupportedAssetsView } from './SupportedAssets';
import { venueDepositRouteSchema } from '@intafaced/contracts/protocol-venue-account';
import type { SupportedAsset } from './supported-assets-reads';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
});

async function mount(node: React.ReactNode) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(node));
}
const row = (id: string) => host.querySelector(`tr[data-asset="${id}"]`)!;
const cell = (id: string, col: string) => row(id).querySelector(`[data-col="${col}"]`)!.textContent;

const asset = (over: Partial<SupportedAsset>): SupportedAsset => ({
  assetId: asAssetId('USDT'),
  kind: 'crypto',
  precision: 6,
  networks: [
    { networkId: 'ethereum', label: 'TEST Ethereum', contract: null, links: [] },
    { networkId: 'base', label: 'TEST Base', contract: null, links: [] },
  ],
  defaultNetworkId: 'ethereum',
  allowedActions: ['deposit', 'withdraw'],
  state: 'active',
  ...over,
});
const ready = (assets: SupportedAsset[]) => ({ status: 'ready', data: { assets } }) as const;

describe('supported assets and networks', () => {
  it('lists every row with its places, networks, actions and state; a retired or paused one allows nothing new and keeps its history link', async () => {
    await mount(
      <SupportedAssetsView
        resource={ready([
          asset({}),
          asset({ assetId: asAssetId('OLD'), precision: 18, networks: [], defaultNetworkId: null, allowedActions: [], state: 'retired' }),
          asset({ assetId: asAssetId('PAUSED'), precision: 2, state: 'halted' }),
        ])}
        reload={() => undefined}
      />,
    );
    expect(host.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(host.querySelector('[data-testid="supported-assets-count"]')!.textContent).toBe('Assets listed: 3. Retired: 1.');
    expect(cell('USDT', 'precision')).toBe('6');
    expect([...row('USDT').querySelectorAll('[data-col="networks"] li')].map((li) => li.textContent)).toEqual([
      'TEST Ethereum (default)',
      'TEST Base',
    ]);
    expect(cell('USDT', 'actions')).toBe('Deposit, Withdraw');
    expect(cell('USDT', 'state')).toBe('Active');
    expect(cell('OLD', 'networks')).toBe('No network');
    expect(cell('OLD', 'actions')).toBe('Nothing new');
    expect(cell('OLD', 'state')).toContain('Retired');
    expect(cell('OLD', 'state')).toContain('What you hold and your history with it stay.');
    expect(row('OLD').querySelector('a')!.getAttribute('href')).toBe('/money/balance/OLD');
    expect(cell('PAUSED', 'actions')).toBe('Nothing new');
    expect(cell('PAUSED', 'state')).toContain('Paused');
    expect(host.querySelector('a[href="/uc/recharge"]')).not.toBeNull();
    expect(host.querySelector('a[href="/uc/withdraw"]')).not.toBeNull();
  });

  it("on the launch model, a retired asset's history link asks for the records of the places that hold it, not our ledger", async () => {
    await mount(
      <SupportedAssetsView
        resource={ready([asset({ assetId: asAssetId('OLD'), networks: [], defaultNetworkId: null, allowedActions: [], state: 'retired' })])}
        reload={() => undefined}
        sourceRecords
      />,
    );
    expect(row('OLD').querySelector('a')!.getAttribute('href')).toBe('/money/balance/OLD?source=all');
  });

  it('while the venue door has not answered, no history link is offered: it could still open the wrong history (#11288)', async () => {
    const assets = ready([
      asset({ assetId: asAssetId('OLD'), networks: [], defaultNetworkId: null, allowedActions: [], state: 'retired' }),
    ]);
    await mount(<SupportedAssetsView resource={assets} reload={() => undefined} sourceRecords="checking" />);
    expect(host.querySelector('table')).toBeNull();
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    await act(async () => root!.render(<SupportedAssetsView resource={assets} reload={() => undefined} sourceRecords />));
    expect(row('OLD').querySelector('a')!.getAttribute('href')).toBe('/money/balance/OLD?source=all');
  });

  // Catches: Supported assets naming the registry's networks for USDC under a deposit block that names the venue's one
  // network, and leaving out the coins Markets trades without a word; both are free text, so no type holds them.
  it('on the launch model the venue’s deposit coin names the venue’s one network, and a coin Markets trades but nobody deposits says why (#15210)', async () => {
    const route = venueDepositRouteSchema.parse({
      chainId: 421614,
      token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
      tokenDecimals: 6,
      address: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89',
      asset: 'USDC-PERP',
      minimum: '5',
      network: 'Arbitrum Sepolia',
    });
    await mount(
      <SupportedAssetsView
        resource={ready([asset({ assetId: asAssetId('USDC') }), asset({})])}
        reload={() => undefined}
        sourceRecords
        venueRoute={route}
        tradedCoins={['BTC', 'ETH', 'PURR', 'USDC']}
      />,
    );
    expect([...row('USDC').querySelectorAll('[data-col="networks"] li')].map((li) => li.textContent)).toEqual([
      'Arbitrum Sepolia test network (default)',
    ]);
    expect(cell('USDT', 'networks')).toContain('TEST Ethereum');
    expect(host.querySelector('[data-testid="supported-assets-traded-only"]')!.textContent).toBe(
      'Traded on Markets, not deposited or withdrawn here: BTC, ETH, PURR. You fund those trades in USDC, on the network above.',
    );
  });

  it('an empty registry says nothing is published; a refusal is named with a retry; loading shows no rows', async () => {
    await mount(<SupportedAssetsView resource={ready([])} reload={() => undefined} />);
    expect(host.textContent).toContain('No asset is published');
    expect(host.querySelector('table')).toBeNull();
    const reload = vi.fn();
    const failed = { status: 'failed', failure: { ok: false, reason: 'unreachable', message: 'The service did not answer' } } as const;
    await act(async () => root!.render(<SupportedAssetsView resource={failed} reload={reload} />));
    expect(host.querySelector('table')).toBeNull();
    const retry = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Try again');
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    expect(reload).toHaveBeenCalledTimes(1);
    await act(async () => root!.render(<SupportedAssetsView resource={{ status: 'loading' }} reload={() => undefined} />));
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    expect(host.querySelector('table')).toBeNull();
  });
});
