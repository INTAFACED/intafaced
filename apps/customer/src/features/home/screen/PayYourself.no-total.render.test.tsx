// @vitest-environment happy-dom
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

const render = (partner: unknown, venue: unknown) =>
  act(async () =>
    root.render(
      <PayYourself
        owner={OWNER}
        status={{ venue: { displayName: 'TEST venue' } } as never}
        partner={partner as never}
        venue={venue as never}
        wallet={{ data: { ok: false } } as never}
      />,
    ),
  );

describe('Spendable now with a source that could not be read', () => {
  it('J-bank-31 #1: shows the partner figure, with the unread wallet named beside it as not counted (#14895)', async () => {
    await render(
      { state: 'read', label: 'TEST partner', asOf: '2026-12-04T00:00:00.000Z', rows: [{ asset: 'USDC', amount: '1000' }] },
      { data: { asOf: '2026-12-04T00:00:00.000Z', rows: [] }, failure: null },
    );
    const spendable = host.querySelector('[data-testid="spendable-now"]');
    expect(spendable, host.innerHTML).not.toBeNull();
    expect(spendable!.querySelector('[data-testid="spendable-total"]')?.textContent).toMatch(/^1,000(\.00)? USD$/);
    expect(spendable!.querySelector('[data-testid="spendable-no-total"]')).toBeNull();
    expect(spendable!.querySelector('[data-testid="spendable-not-counted"]')?.textContent).toBe(
      'Not counted, because it couldn’t be read: Stablecoins in your wallet.',
    );
    expect(spendable!.querySelector('[data-spendable="wallet"]')?.textContent).toContain('Couldn’t be read right now, so not counted.');
  });

  // Catches: the unnamed partner fallback carrying its own "At", so the part reads "At At your partner account".
  it('names an unread partner "At your partner account" once, never "At At" (#15132)', async () => {
    await render({ state: 'unread' }, { data: { asOf: '2026-12-04T00:00:00.000Z', rows: [] }, failure: null });
    const spendable = host.querySelector('[data-testid="spendable-now"]');
    expect(spendable, host.innerHTML).not.toBeNull();
    expect(spendable!.querySelector('[data-spendable="partner"] [data-part-name]')?.textContent).toBe('At your partner account');
    expect(spendable!.querySelector('[data-testid="spendable-not-counted"]')?.textContent).toBe(
      'Not counted, because it couldn’t be read: At your partner account, Stablecoins in your wallet.',
    );
  });

  it('shows the kit’s empty state with its reason when no source could be read', async () => {
    await render({ state: 'unread' }, { data: null, failure: { reason: 'unavailable' } });
    const spendable = host.querySelector('[data-testid="spendable-now"]');
    expect(spendable, host.innerHTML).not.toBeNull();
    expect(spendable!.querySelector('[data-testid="spendable-total"]')).toBeNull();
    const empty = spendable!.querySelector('.lit-empty');
    expect(empty, spendable!.innerHTML).not.toBeNull();
    expect(empty!.querySelector('[data-part="title"]')?.textContent).toBe('No total');
    expect(empty!.textContent).toContain('No source below could be read, so there is nothing to add up.');
  });
});
