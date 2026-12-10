// @vitest-environment happy-dom
/**
 * Issue 14802: Home's "Add to … from your wallet" block names the network and token, offers Copy for the pay-in
 * address, states the minimum, the time to credit and what a wrong chain does, and keeps the address on one line.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '0x1111111111111111111111111111111111111111';
const ADDRESS = '0x2222222222222222222222222222222222222222';
const TOKEN = '0x3333333333333333333333333333333333333333';
const SUMMARY = {
  payIn: { label: 'TEST', chainId: 84532, token: TOKEN, tokenDecimals: 6, address: ADDRESS, asset: 'USDC', confirmations: 12 },
  partnerFee: null,
  realised: { unread: 'TEST' },
  moves: [],
  credits: [],
  rule: null,
};
const rest = vi.fn(async () => ({ ok: false, reason: 'unavailable', message: 'TEST' }));
const call = vi.fn(async () => ({ ok: true, data: {} }));
vi.mock('../../session', () => ({ useSession: () => ({ api: { rest, call }, userId: 'u1' }) }));
vi.mock('../../protocol', async (actual) => ({
  ...(await actual<typeof import('../../protocol')>()),
  useWallet: () => ({ sign: async () => ({ status: 'cancelled' }) }),
  usePolled: () => ({ data: SUMMARY, failure: null, reload: () => {} }),
}));
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { default: PayYourself } = await import('./PayYourself');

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

async function show(): Promise<HTMLElement> {
  await act(async () =>
    root.render(
      <PayYourself
        owner={OWNER}
        status={{ venue: { displayName: 'TEST venue' } } as never}
        partner={{ state: 'unread' } as never}
        venue={{ data: { asOf: '2026-12-04T00:00:00.000Z', rows: [] as never }, failure: null }}
        wallet={{ data: { ok: false } } as never}
      />,
    ),
  );
  const block = host.querySelector<HTMLElement>('[data-testid="pay-in-route"]');
  expect(block, host.innerHTML).not.toBeNull();
  return block!;
}

describe('the pay-in block on Home (issue 14802)', () => {
  it('names the network and the token by name, beside the token’s contract', async () => {
    const block = await show();
    expect(block.querySelector('[data-pay-in="network"]')?.textContent).toBe('Base Sepolia test network');
    const token = block.querySelector('[data-pay-in="token"]')!;
    expect(token.textContent).toContain('USDC on Base Sepolia test network');
    expect(token.textContent).toContain(TOKEN);
  });

  it('states the minimum, the time to credit and what a wrong chain does', async () => {
    const block = await show();
    expect(block.querySelector('[data-pay-in="minimum"]')?.textContent).toBe('0.000001 USDC');
    expect(block.querySelector('[data-pay-in="time"]')?.textContent).toContain('12 blocks on Base Sepolia test network');
    const warning = block.querySelector('[data-pay-in="wrong-chain"]')?.textContent ?? '';
    expect(warning).toContain('Send only USDC on Base Sepolia test network');
    expect(warning).toContain('is not credited');
  });

  it('copies the address with a Copy button, and keeps the address on one line', async () => {
    const block = await show();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const copy = [...block.querySelectorAll('button')].find((b) => b.textContent === 'Copy address');
    expect(copy, block.innerHTML).toBeDefined();
    await act(async () => copy!.click());
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
    expect(block.querySelector('[role="status"]')?.textContent).toBe('Address copied.');
    const address = block.querySelector('[data-pay-in="address"] .lt-mono')!;
    expect(address.textContent).toBe(ADDRESS);
    expect(address.classList.contains('lt-nowrap')).toBe(true);
  });
});
