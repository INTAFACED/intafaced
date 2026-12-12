// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const wallet = vi.hoisted(() => ({
  current: { status: 'disconnected', address: null, chainId: null, guard: null, wallets: [], problem: null } as Record<string, unknown>,
}));
const session = vi.hoisted(() => ({ userId: 'u-test', api: { rest: () => new Promise(() => {}) } }));
vi.mock('../../../session/session', () => ({ useSession: () => session }));
vi.mock('../../../protocol', async (original) => ({ ...(await original<object>()), useWallet: () => wallet.current }));

const { WalletBar } = await import('../../venue/WalletBar');
const { VenueConvertRoom } = await import('./VenueConvert');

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

describe('the venue parts Convert and Activity draw inside the app system', () => {
  it('the connected wallet bar labels its address and network with the app label part', () => {
    wallet.current = { ...wallet.current, status: 'connected', address: '0x00000000000000000000000000000000000000AA', chainId: 421614 };
    act(() => root.render(<WalletBar />));
    const rows = [...host.querySelectorAll('[data-testid="venue-wallet"] dl > div')];
    expect(rows.map((row) => [row.querySelector('dt')?.textContent, row.querySelector('dd')?.textContent])).toEqual([
      ['Connected address', '0x00000000000000000000000000000000000000aa'],
      ['Network', '421614'],
    ]);
    for (const cell of host.querySelectorAll('[data-testid="venue-wallet"] :is(dt, dd)'))
      expect(cell.classList.contains('app-label')).toBe(true);
  });

  it('Convert with no wallet connected says so with the app label part, never the old hint', () => {
    wallet.current = { ...wallet.current, status: 'disconnected', address: null, chainId: null };
    const mode = { mode: 'on', status: { enabled: true, available: true, test: true }, reload: () => {} } as never;
    act(() => root.render(<VenueConvertRoom mode={mode} asked={{ from: null, to: null }} />));
    const hint = [...host.querySelectorAll('[data-testid="cvt-card"] p')].find(
      (p) => p.textContent === 'Connect your wallet to convert from your trading account.',
    );
    expect(hint?.className).toBe('app-label app-t2');
    expect(host.querySelector('[data-testid="cvt-card"] .lt-hint')).toBeNull();
  });
});
