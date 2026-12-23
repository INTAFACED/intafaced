// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  PROTOCOL_PQ_ACCOUNT_STATUS,
  PROTOCOL_PQ_WITHDRAW_SEND,
  PROTOCOL_PQ_WITHDRAWAL_ADDRESSES,
} from '@intafaced/contracts/protocol-pq-account-procedures';
import { PostQuantumRoom } from './PostQuantumRoom';
import { TestSessionProvider } from '../../session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hex = (c: string, n: number) => `0x${c.repeat(n)}`;
const ACCOUNT = { address: hex('b', 40), mainKey: hex('1', 64), backupKey: hex('2', 64), chainId: 998 };
const WAITED = hex('c', 40);
const WAITING = hex('d', 40);
const state = { read: 'off' as 'off' | 'on' | 'failed', limit: 'ok' as 'ok' | 'failed', left: '30', sent: Promise.resolve() };
const failed = { ok: false as const, reason: 'error' as const, code: 'TEST.down' };
let held: Promise<void> | null = null;

const sessionApi = {
  call: async (record: { path: string }) => {
    if (record.path === PROTOCOL_PQ_ACCOUNT_STATUS.path)
      return state.read === 'failed' ? failed : { ok: true, data: { available: true, account: state.read === 'on' ? ACCOUNT : null } };
    if (record.path === PROTOCOL_PQ_WITHDRAWAL_ADDRESSES.path)
      return state.limit === 'failed'
        ? failed
        : {
            ok: true,
            data: {
              delaySeconds: '60',
              dayLimit: '50',
              leftToday: state.left,
              evmBalance: '0',
              addresses: [
                { address: WAITED, usableAt: '1000' },
                { address: WAITING, usableAt: '99999999999' },
              ],
            },
          };
    if (record.path === PROTOCOL_PQ_WITHDRAW_SEND.path) {
      await state.sent;
      state.left = '25';
      return {
        ok: true,
        data: {
          account: ACCOUNT.address,
          from: 'evm',
          to: WAITED,
          amount: '5',
          nonce: '1',
          txHash: hex('e', 64),
          sentAt: '1000',
        },
      };
    }
    return { ok: true, data: { value: [] } };
  },
  rest: async (path: string) => {
    if (path === '/venue/status') return { ok: true, data: { enabled: true, available: true, test: true, venue: { id: 'TEST-venue' } } };
    if (path === '/venue/agents') return { ok: true, data: { value: [] } };
    if (path === '/venue/departures' && held) await held;
    if (path === '/venue/departures')
      return {
        ok: true,
        data: { value: [{ departureId: 'd1', destination: WAITED, amount: '20', accountFee: '1', leftAt: '2026-12-01T10:00:00.000Z' }] },
      };
    if (path === '/venue/balances')
      return { ok: true, data: { asOf: '2026-12-01T10:00:00.000Z', value: [{ asset: 'USDC', total: '78' }] } };
    if (path === '/venue/arrivals')
      return {
        ok: true,
        data: { value: [{ arrivalId: 'a1', kind: 'transfer_in', amount: '99', accountFee: '1', arrivedAt: '2026-11-30T10:00:00.000Z' }] },
      };
    return { ok: true, data: { value: [] } };
  },
};

const browser = (): { setURL: (url: string) => void } => Reflect.get(window, 'happyDOM');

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

const words = (selector: string) => host.querySelector(selector)?.textContent;

describe('Post-quantum account (/uc/safe/post-quantum)', () => {
  // Catches: a withdrawal from the HyperEVM side leaving the page's "Out today" and "left" figures stale until a reload; the sheet must tell the page, not only re-read its own limit.
  it('a HyperEVM-side withdrawal brought back signed updates the page’s Out today and left figures without a reload (J-wallet-27 #9)', async () => {
    const visit = 'a'.repeat(32);
    sessionStorage.setItem(
      'intafaced.pq-evm-trip',
      JSON.stringify({
        kind: 'withdraw',
        visit,
        userId: 'u-15109',
        account: ACCOUNT.address,
        to: WAITED,
        amount: '5',
        deadline: '9999999999',
      }),
    );
    const served = window.location.href;
    browser().setURL(`http://localhost:3000/uc/safe/post-quantum#${visit}.signed.main.${'ab'.repeat(7856)}`);
    try {
      let send = () => {};
      Object.assign(state, { read: 'on', limit: 'ok', left: '30', sent: new Promise<void>((done) => (send = done)) });
      await act(async () =>
        root.render(
          <TestSessionProvider value={{ userId: 'u-15109', api: sessionApi }}>
            <PostQuantumRoom />
          </TestSessionProvider>,
        ),
      );
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(words('[data-pq-rule-left]')).toBe('30.00 left');
        expect(words('[data-pq-out-today]')).toMatch(/^20\.00 of 50$/);
      });
      await act(async () => send());
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(host.querySelector('[data-pq-evm-withdrawal="done"]')).not.toBeNull();
        expect(words('[data-pq-evm-left-today]')).toBe('25 USDC');
      });
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(words('[data-pq-rule-left]')).toBe('25.00 left');
        expect(words('[data-pq-out-today]')).toMatch(/^25\.00 of 50$/);
      });
    } finally {
      browser().setURL(served);
      sessionStorage.clear();
    }
  });
});
