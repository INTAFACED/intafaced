// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestResourceProvider } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import { TestPolledProvider, TestWalletProvider } from '../../protocol';

vi.mock('../SupportedAssets', () => ({ SupportedAssets: () => <p data-testid="supported-assets-part" /> }));

import { MoveMoneySheet } from './MoveMoneySheet';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const dialogName = () => host.querySelector('[role="dialog"] h2')?.textContent;
const part = () => host.querySelector('[data-testid="supported-assets-part"]');

describe('Move money at Supported assets and networks (beta blueprint fold of /uc/assets, issue 15059)', () => {
  // Catches: /uc/assets opening Move money at its form, so the asset and network list (J-wallet-01 #5) is not on the
  // screen its address names; and the part's close leaving Move money instead of going back to it.
  it('opens at the list, and closing the list goes back to Move money', async () => {
    const venueStatus = { enabled: true, available: true, test: true, venue: { id: 'test-venue', displayName: 'TEST venue' } };
    await act(async () =>
      root.render(
        <TestResourceProvider>
          <TestPolledProvider value={() => ({ data: null, failure: null, reload: () => undefined })}>
            <TestSessionProvider
              value={{
                api: {
                  rest: async (path: string) => (path === '/venue/status' ? { ok: true, data: venueStatus } : new Promise(() => undefined)),
                },
                userId: 'TEST-user',
              }}
            >
              <TestWalletProvider
                value={{
                  status: 'disconnected',
                  address: null,
                  chainId: 421614,
                  read: async () => null,
                  sign: async () => ({ status: 'rejected' }),
                }}
              >
                <MoveMoneySheet start="deposit" at="assets" onClose={() => {}} />
              </TestWalletProvider>
            </TestSessionProvider>
          </TestPolledProvider>
        </TestResourceProvider>,
      ),
    );
    expect(dialogName()).toBe('Supported assets and networks');
    expect(part()).not.toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click());
    expect(dialogName()).toBe('Move money');
    expect(part()).toBeNull();
  });
});
