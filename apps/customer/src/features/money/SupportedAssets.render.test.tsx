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

// TEST rows, not published settings.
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
});
