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
let release = () => {};
const hold = () => {
  held = new Promise((done) => (release = () => ((held = null), done())));
};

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

async function open(read: typeof state.read, limit: typeof state.limit = 'ok') {
  Object.assign(state, { read, limit, left: '30' });
  act(() => root.unmount());
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-15109', api: sessionApi }}>
        <PostQuantumRoom />
      </TestSessionProvider>,
    ),
  );
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(host.querySelector('[aria-busy="true"]')).toBeNull();
  });
  const scope = host.querySelector('[data-system="app"]');
  return { scope, panels: [...(scope?.querySelectorAll('section.app-panel h2') ?? [])].map((h) => h.textContent) };
}
const words = (selector: string) => host.querySelector(selector)?.textContent;

describe('Post-quantum account (/uc/safe/post-quantum)', () => {
  // Catches: the room falling back to the old kit's flow template, or a read that failed leaving a blank or endless panel.
  it('is drawn in the app system off, on and unread, its journey words whole and every failed read named with Try again', async () => {
    const off = await open('off');
    expect(off.scope?.querySelector('h1')?.textContent).toBe('Post-quantum account');
    expect(off.panels).toEqual(['Post-quantum account', 'What it protects, and what it does not', 'Your passkeys', 'How it works']);
    expect(words('[data-pq-status="off"]')).toBe('Status: Off');
    expect(host.querySelectorAll('[data-pq-about] li')).toHaveLength(4);
    expect(words('button')).toBe('Turn it on with my passkey');

    const on = await open('on');
    expect(on.panels).toEqual([
      'Post-quantum account',
      'Activity',
      'Since it opened',
      'Money out today',
      'Can approve',
      'Withdrawal addresses',
      'Rules on money out',
    ]);
    expect(words('[data-pq-total-in]')).toBe('+99.00 USDC');
    expect(words('[data-pq-total-fees]')).toBe('−1.00 USDC');
    expect(words('[data-pq-total-net]')).toBe('+78.00 USDC');
    expect(words('[data-pq-out-left]')).toBe('30.00 USDC');
    expect(words('[data-pq-balance]')).toBe('78 USDC');
    expect(host.querySelector('[data-pq-address]')?.getAttribute('data-pq-address')).toBe(ACCOUNT.address);
    expect(words('[data-pq-address]')).toBe(`${ACCOUNT.address.slice(0, 6)}…${ACCOUNT.address.slice(-4)}`);
    expect(words('[data-pq-out-today]')).toMatch(/^20\.00 of 50$/);
    expect(words('[data-pq-arrival="transfer_in"] [data-pq-arrived]')).toBe('99 USDC');
    expect(words('[data-pq-account-fee]')).toBe('1 USDC');
    expect(words(`[data-pq-departure="${WAITED}"] [data-pq-sent]`)).toBe('20 USDC');
    expect(words(`[data-pq-departure="${WAITED}"] [data-pq-send-fee]`)).toBe('1 USDC');
    expect(words('[data-pq-rule-left]')).toBe('30.00 left');
    expect(host.querySelector('[data-pq-money] .app-figs')?.textContent).toContain('No trading key yet');
    expect(words(`[data-pq-withdrawal-address="${WAITING}"] button`)).toBe('Cancel');
    expect(host.querySelector('[role="dialog"]')).toBeNull();

    await press('Withdraw');
    expect(words(`[data-pq-withdraw-to="${WAITED}"] button`)).toBe('Withdraw to this address');
    expect(host.querySelector(`[data-pq-withdraw-to="${WAITING}"]`)).toBeNull();
    await press('HyperEVM side');
    expect(host.querySelector('[data-pq-evm] [role="dialog"] h2')?.textContent).toBe('HyperEVM side');
    expect(host.querySelector('[data-pq-withdraw]')).toBeNull();

    await open('on', 'failed');
    expect(words('[data-pq-rules] .app-fail button')).toBe('Try again');
    expect(words('[data-pq-addresses] .app-fail button')).toBe('Try again');
    await press('Withdraw');
    expect(words('[data-pq-withdraw] .app-fail button')).toBe('Try again');
    await press('HyperEVM side');
    expect(words('[data-pq-evm] .app-fail button')).toBe('Try again');

    const served = window.location.href;
    browser().setURL('http://127.0.0.1:47300/uc/safe/post-quantum');
    const fromIp = await open('off').catch(() => null);
    browser().setURL(served);
    expect(fromIp?.panels[0], 'the off page opens on an app served from an IP address').toBe('Post-quantum account');
    expect(host.textContent).toContain('Opens our signing page, sign.127.0.0.1:47300');

    const unread = await open('failed');
    expect(words('[data-refusal="unreachable"] h3')).toBe('Your post-quantum account could not be read');
    expect(unread.panels).toEqual([]);
  });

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

  // Catches: a withdraw or move key pressed while the venue's list of what left the account is still loading refusing with
  // "could not be read" though nothing failed; types and the live journey miss it because it needs the read to land after the click.
  it('waits for the list of what left the account before Withdraw or Move can be pressed, never calling a loading read unreadable', async () => {
    await open('on');
    hold();
    const opened = async (name: string, scope: string) => {
      const key = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === name);
      await act(async () => key?.click());
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(host.querySelector(`${scope} [role="dialog"]`)).not.toBeNull();
      });
    };
    const unreadWords = 'could not be read, so nothing was prepared';

    await opened('Withdraw', '[data-pq-withdraw]');
    await type('Amount to withdraw', '5');
    await type('Another address', WAITING);
    for (const name of ['Withdraw to this address', 'Withdraw to another address']) {
      const key = [...host.querySelectorAll<HTMLButtonElement>('[data-pq-withdraw] button')].find((b) => b.textContent === name);
      await act(async () => key?.click());
      expect(host.textContent, `${name} pressed while the list loads`).not.toContain(unreadWords);
      expect(key?.getAttribute('aria-disabled'), `${name} waits while the list loads`).toBe('true');
    }
    await act(async () => release());
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector(`[data-pq-withdraw-to="${WAITED}"] button`)?.getAttribute('aria-disabled')).toBeNull();
    });

    await open('on');
    hold();
    await opened('Withdraw', '[data-pq-withdraw]');
    await opened('HyperEVM side', '[data-pq-evm]');
    await type('Amount to move', '5');
    const move = host.querySelector<HTMLButtonElement>('[data-pq-evm-move] button');
    await act(async () => move?.click());
    expect(host.textContent, 'Move pressed while the list loads').not.toContain(unreadWords);
    expect(move?.getAttribute('aria-disabled'), 'Move waits while the list loads').toBe('true');
    await act(async () => release());
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-pq-evm-move] button')?.getAttribute('aria-disabled')).toBeNull();
    });
  });
});

async function type(label: string, value: string) {
  const named = [...host.querySelectorAll<HTMLLabelElement>('label[for]')].find((l) => l.textContent?.includes(label));
  const field = named ? (document.getElementById(named.htmlFor) as HTMLInputElement | null) : null;
  if (!field) throw new Error(`no ${label} field`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function press(name: string) {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === name);
  if (!button) throw new Error(`no ${name} button`);
  await act(async () => button.click());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(host.querySelector('[role="dialog"] [aria-busy="true"], [role="dialog"] .app-skel')).toBeNull();
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  });
}
