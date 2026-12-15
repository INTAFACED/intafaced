// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROTOCOL_PREDICT_ADDRESS } from '@intafaced/contracts/protocol-procedures';
import { authoredRefusal } from '../../../shared/api';
import { TestSessionProvider } from '../../session';
import { TestWalletProvider } from './WalletProvider';
import { AccountsPanel } from './AccountsPanel';

const ME = '0x1111111111111111111111111111111111111111';
const SMART = '0x2222222222222222222222222222222222222222';
const wallet = { status: 'connected' as const, address: ME as string | null, guard: { ok: true } as { ok: boolean } | null, wallets: [] };
const predictAccount = vi.fn();
const venueStatus = vi.fn();
const venueSubs = vi.fn();
type RestOptions = { query?: Record<string, string | undefined>; signal?: AbortSignal };
const rest = (path: string, _schema: unknown, options: RestOptions = {}) => {
  if (path === '/venue/status') return venueStatus(options.signal);
  if (path === '/venue/sub-accounts') return venueSubs(options.query?.owner, options.signal);
  throw new Error(`unexpected ${path}`);
};
const call = (record: { path: string }, input: { owner?: string }, options?: { signal?: AbortSignal }) => {
  if (record.path === PROTOCOL_PREDICT_ADDRESS.path) return predictAccount(input.owner, options?.signal);
  throw new Error(`unexpected ${record.path}`);
};
const session = { userId: 'u1' as string | null, api: { rest, call } };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const mount = async (node: React.ReactNode) => {
  await act(async () => {
    root.render(
      <TestSessionProvider value={session}>
        <TestWalletProvider value={wallet as never}>{node}</TestWalletProvider>
      </TestSessionProvider>,
    );
  });
};
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  wallet.status = 'connected';
  wallet.address = ME;
  wallet.guard = { ok: true };
  predictAccount.mockReset();
  session.userId = 'u1';
  venueStatus.mockReset().mockResolvedValue({ ok: true, data: { enabled: false } });
  venueSubs.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('wallet Accounts (D-portfolio-wallet-02)', () => {
  it('says it is reconnecting while the venue status read keeps failing and is retried (#13031)', async () => {
    vi.useFakeTimers();
    try {
      predictAccount.mockResolvedValue({
        ok: true,
        data: { address: SMART, chainId: 84532, factory: ME, implementation: ME, deployed: true },
      });
      venueStatus.mockResolvedValue(authoredRefusal('unreachable', { key: 'gatewayUnreachable' }, 503));
      await mount(<AccountsPanel />);
      for (let elapsed = 0; elapsed < 20_000; elapsed += 1_000) await act(async () => void vi.advanceTimersByTime(1_000));
      expect(venueStatus.mock.calls.length).toBeGreaterThan(3);
      const status = [...host.querySelectorAll('[role="status"]')].map((node) => node.textContent);
      expect(status).toContain('Reconnecting to the trading service. This opens when it answers.');
      expect(venueSubs).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
