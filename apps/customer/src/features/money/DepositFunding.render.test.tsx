// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
const address = vi.fn();
const readFundingNotices = vi.hoisted(() => vi.fn());
vi.mock('../session', async (original) => ({
  ...(await original<typeof import('../session')>()),
  useSession: () => ({ userId: 'u1', api: {} }),
}));
// The funding notice banner reads on its own; FundingNotices.render.test.tsx covers it.
vi.mock('./funding-notices-reads', async (original) => ({
  ...(await original<typeof import('./funding-notices-reads')>()),
  readFundingNotices,
}));
vi.mock('./deposit-reads', async (original) => ({
  ...(await original<typeof import('./deposit-reads')>()),
  // The address list under an issued address loads on its own; DepositAddresses.render.test.tsx covers it.
  createDepositReads: () => ({ address, addresses: () => new Promise(() => undefined) }),
}));
import { DepositNetworkPicker } from './DepositFunding';
import type { DepositCatalogue } from './deposit-reads';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  address.mockReset();
  readFundingNotices.mockReset().mockReturnValue(new Promise(() => undefined));
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
});

// TEST figures, not published settings.
const catalogue: DepositCatalogue = {
  assets: [
    {
      assetId: asAssetId('USDT'),
      networks: [
        { id: 'ethereum', label: 'Ethereum', minimumDeposit: '10', confirmationsRequired: 12, estimatedArrivalMinutes: 5 },
        { id: 'tron', label: 'Tron', minimumDeposit: '5.5', confirmationsRequired: 20, estimatedArrivalMinutes: 3 },
      ],
    },
  ],
};

async function mount(node: React.ReactNode) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(node));
}

describe('deposit network picker', () => {
  it('marks each switched-off network option data-halted, and no open one (J-wallet-01-custodial reads the mark)', async () => {
    const withOff = {
      status: 'ready',
      data: {
        assets: catalogue.assets,
        halted: [{ assetId: 'USDT', networkId: 'base', label: 'Base', haltNote: null, blockedBy: 'registry', assetState: 'halted' }],
      },
    };
    await mount(
      <DepositNetworkPicker asset="USDT" catalogue={withOff as never} networkId="" onNetwork={() => undefined} reload={() => undefined} />,
    );
    const options = [...host.querySelector('select')!.options];
    expect(options.filter((o) => o.dataset.halted === 'true').map((o) => o.value)).toEqual(['base']);
    expect(options.filter((o) => o.value && o.dataset.halted === undefined).map((o) => o.value)).toEqual(['ethereum', 'tron']);
  });
});
