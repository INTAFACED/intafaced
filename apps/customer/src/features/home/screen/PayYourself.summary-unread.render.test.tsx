// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '0x1111111111111111111111111111111111111111';
const rest = vi.fn(async () => ({ ok: false, reason: 'unavailable', message: 'TEST' }));
let failureCode = 'bank.unavailable';
const call = vi.fn(async () => ({ ok: false, reason: 'unavailable', message: 'TEST' }));
vi.mock('../../session', () => ({ useSession: () => ({ api: { rest, call }, userId: 'u1' }) }));
vi.mock('../../protocol', async (actual) => ({
  ...(await actual<typeof import('../../protocol')>()),
  useWallet: () => ({ sign: async () => ({ status: 'cancelled' }) }),
  usePolled: () => ({
    data: null,
    failure: { ok: false, reason: 'unavailable', message: 'TEST', code: failureCode },
    reload: () => {},
  }),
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

const renderUnread = async () => {
  await act(async () =>
    root.render(
      <PayYourself
        owner={OWNER}
        status={{ venue: { displayName: 'TEST venue' } } as never}
        partner={{ state: 'unread' } as never}
        venue={{ data: null, failure: { reason: 'unavailable' } } as never}
        wallet={{ data: { ok: false } } as never}
      />,
    ),
  );
  return host.querySelector('[data-testid="pay-yourself-unread"]');
};

describe('Pay yourself when its summary could not be read', () => {
  // Catches: Home printing "Reference · denied.kyc_required" under Spendable now to a person who only needs to verify.
  it('a verify refusal shows its one action and no code', async () => {
    failureCode = 'denied.kyc_required';
    try {
      const unread = await renderUnread();
      expect(unread, host.innerHTML).not.toBeNull();
      expect(unread!.querySelector('[data-testid="refusal-reference"]')).toBeNull();
      expect(unread!.textContent).not.toContain('kyc');
      expect(unread!.querySelector('a')?.getAttribute('href')).toBe('/verification');
      expect(unread!.querySelector('a')?.textContent).toBe('Verify now');
    } finally {
      failureCode = 'bank.unavailable';
    }
  });

  // Catches: the panel waiting on “Reading…” for good when the summary read refuses; usePolled keeps data null on a failure, so the type allows it and only a render shows it.
  it('shows a typed error with the refusal’s reference, never “Reading…” for good (#15024)', async () => {
    await act(async () =>
      root.render(
        <PayYourself
          owner={OWNER}
          status={{ venue: { displayName: 'TEST venue' } } as never}
          partner={{ state: 'unread' } as never}
          venue={{ data: null, failure: { reason: 'unavailable' } } as never}
          wallet={{ data: { ok: false } } as never}
        />,
      ),
    );
    const pay = host.querySelector('[data-testid="pay-yourself"]');
    expect(pay, host.innerHTML).not.toBeNull();
    expect(pay!.textContent).not.toContain('Reading…');
    const unread = pay!.querySelector('[data-testid="pay-yourself-unread"]');
    expect(unread, pay!.innerHTML).not.toBeNull();
    expect(unread!.textContent).toContain('Pay yourself couldn’t be read right now, so nothing is offered.');
    expect(unread!.querySelector('[data-testid="refusal-reference"] code')?.textContent).toBe('bank.unavailable');
  });
});
