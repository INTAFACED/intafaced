// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A move between spot and perps the venue accepted: once the venue accepts, the form shows spot and perps before and after, and no longer offers to sign it.

const OWNER = '0x1111111111111111111111111111111111111111';
const usdc = (total: string) => [{ asset: 'USDC', free: total, locked: '0', total }];
let figures = { spot: '20', perps: '10' };
const accountMode = vi.fn(async () => ({
  ok: true as const,
  data: {
    asOf: '2026-12-05T00:00:00.000Z',
    value: { mode: 'standard' as const, spot: usdc(figures.spot), perps: usdc(figures.perps), actions: null },
  },
}));
const run = vi.fn(async () => {
  figures = { spot: '19', perps: '11' };
  return {
    kind: 'outcome' as const,
    outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: '2026-12-05T00:00:01.000Z' },
    reused: false,
    clientOrderId: null,
    nonce: '1',
  };
});
vi.mock('../venue/VenueKit', async (actual) => ({
  ...(await actual<typeof import('../venue/VenueKit')>()),
  useVenueApi: () => ({ accountMode }),
  useVenueActions: () => ({ run }),
}));
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { AccountModePanel } = await import('./AccountMode');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  figures = { spot: '20', perps: '10' };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const q = <E extends HTMLElement>(id: string) => host.querySelector<E>(`[data-testid="${id}"]`);
const settle = () =>
  act(async () => {
    for (let i = 0; i < 50; i += 1) await Promise.resolve();
  });

describe('a move between spot and perps the venue accepts', () => {
  it('shows spot and perps before and after, and no longer offers to sign it', async () => {
    await act(async () =>
      root.render(<AccountModePanel owner={OWNER} venue={{ id: 'test', name: 'TEST venue' }} balances={null} onChanged={() => {}} />),
    );
    await settle();
    const select = q<HTMLSelectElement>('mode-move-direction')!.querySelector('select') ?? q<HTMLSelectElement>('mode-move-direction')!;
    await act(async () => {
      select.value = 'spot_to_perps';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const input = (q<HTMLInputElement>('mode-move-amount')!.querySelector('input') ?? q<HTMLInputElement>('mode-move-amount'))!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(input, '1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => q('mode-move-review')!.click());
    expect(q('mode-move-sign')?.textContent).toBe('Sign the move');
    await act(async () => q('mode-move-sign')!.click());
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
    expect(q('mode-move-sign')).toBeNull();
    const result = q('mode-move-result');
    expect(result?.dataset.accepted).toBe('true');
    expect(result?.textContent).toContain('20');
    expect(result?.textContent).toContain('19');
  });
});
