// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { TestSessionProvider } from '../session';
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
  await act(async () => mounted.render(<TestSessionProvider value={{ userId: 'u1', api: {} }}>{node}</TestSessionProvider>));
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

describe('supported assets and networks', () => {
  // Catches: every person reading a retired asset they never held, such as the stack's own TESTRETIRED on the public beta,
  // or a holder losing the row that leads to their history. Which rows show is data, so no type holds it.
  it('a retired asset shows to someone who holds it, and to everyone while their holdings are unknown (intafaced#16309)', async () => {
    const assets = ready([
      asset({}),
      asset({ assetId: asAssetId('OLD'), networks: [], defaultNetworkId: null, allowedActions: [], state: 'retired' }),
    ]);
    const view = (heldAssets: ReadonlySet<string> | null) => (
      <TestSessionProvider value={{ userId: 'u1', api: {} }}>
        <SupportedAssetsView resource={assets} reload={() => undefined} sourceRecords heldAssets={heldAssets} />
      </TestSessionProvider>
    );
    await mount(<SupportedAssetsView resource={assets} reload={() => undefined} sourceRecords heldAssets={new Set(['USDT'])} />);
    expect(host.querySelector('tr[data-asset="OLD"]')).toBeNull();
    expect(row('USDT')).not.toBeNull();
    await act(async () => root!.render(view(new Set(['USDT', 'OLD']))));
    expect(row('OLD')).not.toBeNull();
    await act(async () => root!.render(view(null)));
    expect(row('OLD')).not.toBeNull();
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
