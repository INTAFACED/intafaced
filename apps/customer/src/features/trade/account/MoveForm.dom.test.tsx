// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestVenueProvider } from '../venue/venue.testkit';

const OWNER = '0x1111111111111111111111111111111111111111';
const usdc = (total: string) => [{ asset: 'USDC', free: total, locked: '0', total }];
let figures = { spot: '20', perps: '10' };
let pollGate: Promise<void> | null = null;
const accountMode = vi.fn(async (...args: [owner?: string, signal?: AbortSignal]) => {
  if (args[1] && pollGate) await pollGate;
  return {
    ok: true as const,
    data: {
      asOf: '2026-12-05T00:00:00.000Z',
      value: { mode: 'standard' as const, spot: usdc(figures.spot), perps: usdc(figures.perps), actions: null },
    },
  };
});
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
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { AccountModePanel } = await import('./AccountMode');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  pollGate = null;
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
      root.render(
        <TestVenueProvider api={{ accountMode }} actions={{ run }}>
          <AccountModePanel owner={OWNER} venue={{ id: 'test', name: 'TEST venue' }} balances={null} onChanged={() => {}} />
        </TestVenueProvider>,
      ),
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

describe('a second move asked while the account mode is read again after the first', () => {
  it('keeps Review off until the read lands, then reviews the move (J-derivatives-35 #10)', async () => {
    await act(async () =>
      root.render(
        <TestVenueProvider api={{ accountMode }} actions={{ run }}>
          <AccountModePanel owner={OWNER} venue={{ id: 'test', name: 'TEST venue' }} balances={null} onChanged={() => {}} />
        </TestVenueProvider>,
      ),
    );
    await settle();
    const input = () => (q<HTMLInputElement>('mode-move-amount')!.querySelector('input') ?? q<HTMLInputElement>('mode-move-amount'))!;
    const type = (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
        input().dispatchEvent(new Event('input', { bubbles: true }));
      });
    await type('1');
    await act(async () => q('mode-move-review')!.click());
    let land: () => void = () => {};
    pollGate = new Promise((resolve) => {
      land = resolve;
    });
    await act(async () => q('mode-move-sign')!.click());
    await settle();
    expect(q('mode-move-result')?.dataset.accepted).toBe('true');
    await type('1');
    const review = q<HTMLButtonElement>('mode-move-review')!;
    const button = (review.tagName === 'BUTTON' ? review : review.querySelector('button'))!;
    expect(button.disabled).toBe(true);
    await act(async () => review.click());
    expect(q('mode-move-sign')).toBeNull();
    pollGate = null;
    await act(async () => land());
    await settle();
    expect(button.disabled).toBe(false);
    await act(async () => review.click());
    expect(q('mode-move-sign')?.textContent).toBe('Sign the move');
  });
});
