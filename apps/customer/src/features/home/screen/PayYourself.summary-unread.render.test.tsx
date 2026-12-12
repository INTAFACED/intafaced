// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '0x1111111111111111111111111111111111111111';
const rest = vi.fn(async () => ({ ok: false, reason: 'unavailable', message: 'TEST' }));
const failure = vi.hoisted(() => ({ now: {} as { reason: string; code: string } }));
const call = vi.fn(async () => ({ ok: false, reason: 'unavailable', message: 'TEST' }));
vi.mock('../../session', () => ({ useSession: () => ({ api: { rest, call }, userId: 'u1' }) }));
vi.mock('../../protocol', async (actual) => ({
  ...(await actual<typeof import('../../protocol')>()),
  useWallet: () => ({ sign: async () => ({ status: 'cancelled' }) }),
  usePolled: () => ({
    data: null,
    failure: { ok: false, message: 'TEST', ...failure.now },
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
  failure.now = { reason: 'unavailable', code: 'bank.unavailable' };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Pay yourself when its summary could not be read', () => {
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

  // Catches: an unverified person shown "denied.kyc_required" and no way on, when the bank refuses the read. The refusal is a valid string, so types and lint miss it.
  it('asks an unverified person to verify, and shows no raw code (#15317)', async () => {
    failure.now = { reason: 'forbidden', code: 'denied.kyc_required' };
    await act(async () =>
      root.render(
        <PayYourself
          owner={OWNER}
          status={{ venue: { displayName: 'TEST venue' } } as never}
          partner={{ state: 'unread', verify: true } as never}
          venue={{ data: null, failure: { reason: 'unavailable' } } as never}
          wallet={{ data: { ok: false } } as never}
        />,
      ),
    );
    const pay = host.querySelector('[data-testid="pay-yourself"]')!;
    expect(pay.querySelector('a[href="/verification"]'), pay.innerHTML).not.toBeNull();
    expect(pay.textContent).not.toContain('denied.');
  });
});
