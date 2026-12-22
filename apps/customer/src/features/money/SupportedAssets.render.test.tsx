// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { TestSessionProvider } from '../session';
import { SupportedAssetsView } from './SupportedAssets';
import { useSupportedAssets } from './supported-assets-reads';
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

async function mount(node: React.ReactNode, api: object = {}) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<TestSessionProvider value={{ userId: 'u1', api }}>{node}</TestSessionProvider>));
}
const row = (id: string) => host.querySelector(`tr[data-asset="${id}"]`)!;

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

function ListedIds() {
  const { resource } = useSupportedAssets();
  return <p data-testid="ids">{resource.status === 'ready' ? resource.data.assets.map((a) => a.assetId).join(',') : resource.status}</p>;
}

describe('supported assets and networks', () => {
  // Catches: the list naming a retired coin to someone with no history in it, as the beta named its retired TEST coin
  // to every tester; the registry keeps a retired row for good, and no type or schema says whose history a row needs.
  it('lists a retired asset only to someone with history in it, and keeps one whose history could not be read', async () => {
    const asked: string[] = [];
    const call = async (record: { path: string }, input: unknown) => {
      if (record.path === 'assets.list')
        return {
          ok: true,
          data: {
            assets: [
              asset({ assetId: asAssetId('OLD'), allowedActions: [], state: 'retired' }),
              asset({}),
              asset({ assetId: asAssetId('GONE'), allowedActions: [], state: 'retired' }),
              asset({ assetId: asAssetId('DOWN'), allowedActions: [], state: 'retired' }),
            ],
          },
        };
      const assetId = typeof input === 'object' && input !== null && 'assetId' in input ? String(input.assetId) : '';
      asked.push(`${record.path}:${assetId}`);
      if (assetId === 'DOWN') return { ok: false, reason: 'unreachable', message: 'down' };
      const items = assetId === 'OLD' ? [{ id: 'l1', kind: 'deposit', direction: 'in', asset: 'OLD', amount: '5' }] : [];
      return { ok: true, data: { items, nextCursor: null } };
    };
    await mount(<ListedIds />, { call });
    await vi.waitFor(() => expect(host.querySelector('[data-testid="ids"]')!.textContent).not.toBe('loading'));
    expect(host.querySelector('[data-testid="ids"]')!.textContent).toBe('OLD,USDT,DOWN');
    expect(asked.sort()).toEqual(['activity.list:DOWN', 'activity.list:GONE', 'activity.list:OLD']);
  });

  it('while the venue door has not answered, no history link is offered: it could still open the wrong history (#11288)', async () => {
    const assets = ready([
      asset({ assetId: asAssetId('OLD'), networks: [], defaultNetworkId: null, allowedActions: [], state: 'retired' }),
    ]);
    await mount(<SupportedAssetsView resource={assets} reload={() => undefined} sourceRecords="checking" />);
    expect(host.querySelector('table')).toBeNull();
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    await act(async () =>
      root!.render(
        <TestSessionProvider value={{ userId: 'u1', api: {} }}>
          <SupportedAssetsView resource={assets} reload={() => undefined} sourceRecords />
        </TestSessionProvider>,
      ),
    );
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
    expect(row('USDT').querySelector('[data-col="networks"]')!.textContent).toContain('TEST Ethereum');
    expect(host.querySelector('[data-testid="supported-assets-traded-only"]')!.textContent).toBe(
      'Traded on Markets, not deposited or withdrawn here: BTC, ETH, PURR. You fund those trades in USDC, on the network above.',
    );
  });
});
