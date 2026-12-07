// @vitest-environment happy-dom
/**
 * #14348: when a source of Spendable now can't be read there is no total, and Home says so in the kit's empty state
 * (`lit-empty`, a title and why), never as a bare line of text in the figure's place.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '0x1111111111111111111111111111111111111111';
const SUMMARY = {
  payIn: { unset: true },
  partnerFee: null,
  realised: { since: '2026-12-01T00:00:00.000Z', asOf: '2026-12-04T00:00:00.000Z', amount: '10', owner: OWNER },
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

describe('Spendable now with a source that could not be read', () => {
  it('shows the kit’s empty state with its reason, not a bare line where the figure goes', async () => {
    await act(async () =>
      root.render(
        <PayYourself
          owner={OWNER}
          status={{ venue: { displayName: 'TEST venue' } } as never}
          partner={{ state: 'unread' } as never}
          venue={{
            data: {
              asOf: '2026-12-04T00:00:00.000Z',
              rows: [{ asset: 'USDC', free: '100', locked: '0', total: '100', withdrawable: '100' }] as never,
            },
            failure: null,
          }}
          wallet={{ data: { ok: false } } as never}
        />,
      ),
    );
    const spendable = host.querySelector('[data-testid="spendable-now"]');
    expect(spendable, host.innerHTML).not.toBeNull();
    expect(spendable!.querySelector('[data-testid="spendable-total"]')).toBeNull();
    const empty = spendable!.querySelector('.lit-empty');
    expect(empty, spendable!.innerHTML).not.toBeNull();
    expect(empty!.querySelector('[data-part="title"]')?.textContent).toBe('No total');
    expect(empty!.textContent).toContain('A source below couldn’t be read, so nothing is added up.');
  });
});
