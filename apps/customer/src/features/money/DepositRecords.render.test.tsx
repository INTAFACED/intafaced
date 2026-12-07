// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { DepositPendingView } from './DepositRecords';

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
});
async function mount(node: React.ReactNode) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(node));
}

// TEST figures, not published settings.
const failed = (code: string) => ({ status: 'failed', failure: { ok: false, reason: 'error', message: 'x', code } }) as never;
const noop = () => undefined;

describe('pending deposits', () => {
  it('shows each row with its confirmation counter, and a blank target without inventing one', async () => {
    await mount(
      <DepositPendingView
        resource={{
          status: 'ready',
          data: {
            items: [
              { id: 'a', assetId: asAssetId('USDT'), networkId: 'ethereum', amount: '25', confirmations: 3, confirmationsRequired: 12 },
              { id: 'b', assetId: asAssetId('BTC'), networkId: 'bitcoin', amount: '0.5', confirmations: 1, confirmationsRequired: null },
            ],
          },
        }}
        reload={noop}
      />,
    );
    expect(host.textContent).toContain('3 of 12 confirmations');
    expect(host.textContent).toContain('1 confirmations so far');
    expect(host.textContent).not.toContain('of 0');
  });

  it('says nothing is on its way only when custody answered an empty list; custody off is named, not empty', async () => {
    await mount(<DepositPendingView resource={{ status: 'ready', data: { items: [] } }} reload={noop} />);
    expect(host.textContent).toContain('Nothing is on its way');
    act(() => root?.unmount());
    root = null;
    await mount(<DepositPendingView resource={failed('bank.deposit_custody_unset')} reload={noop} />);
    expect(host.textContent).toContain('crypto custody isn’t connected');
    expect(host.textContent).not.toContain('Nothing is on its way');
  });
});
