// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountModeState } from './AccountMode';
import { TestVenueProvider } from '../venue/venue.testkit';

const OWNER = '0x1111111111111111111111111111111111111111';
const at = (second: number) => new Date(Date.UTC(2026, 11, 4, 0, 0, second)).toISOString();
const usdc = (free: number) => [{ asset: 'USDC', free: String(free), locked: '0', total: String(free) }];

const venue = { spot: 0, perps: 100, second: 0, moved: [] as string[], keys: new Set<string>() };
const read = () => ({ mode: 'standard' as const, spot: usdc(venue.spot), perps: usdc(venue.perps), actions: null });
const run = vi.fn(async (intent: { amount: string; moveKey: string }) => {
  const reused = venue.keys.has(intent.moveKey);
  if (!reused) {
    venue.keys.add(intent.moveKey);
    venue.moved.push(intent.amount);
    venue.spot += Number(intent.amount);
    venue.perps -= Number(intent.amount);
    venue.second += 1;
  }
  const outcome = { definite: true, accepted: true, venueRef: null, order: null, asOf: at(venue.second) };
  return { kind: 'outcome', outcome, reused, clientOrderId: null, nonce: '1' };
});
const accountMode = vi.fn();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { SpotShortOffer } = await import('./AccountMode');

let host: HTMLDivElement;
let root: Root;
let clockMs = Date.UTC(2026, 11, 4);
const tickClock = () => {
  clockMs += 1_000;
  vi.setSystemTime(clockMs);
};
beforeEach(() => {
  Object.assign(venue, { spot: 0, perps: 100, second: 0, moved: [], keys: new Set() });
  accountMode.mockImplementation(async () => ({ ok: true, data: { venueId: 'test', value: read(), asOf: at(venue.second) } }));
  clockMs = Date.UTC(2026, 11, 4);
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(clockMs);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const polled = (): AccountModeState => ({ state: 'known', asOf: at(venue.second), read: read() });
const show = (mode: AccountModeState, lock: string | null) =>
  act(async () =>
    root.render(
      <TestVenueProvider api={{ accountMode }} actions={{ run }}>
        <SpotShortOffer owner={OWNER} venueName="TEST venue" mode={mode} lock={lock} onLanded={() => {}} />
      </TestVenueProvider>,
    ),
  );
const offer = () => host.querySelector<HTMLElement>('[data-testid="spot-short"]');
const press = (id: string) => {
  tickClock();
  return act(async () => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click());
};

const moveNow = async () => {
  await press('spot-short-move');
  await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
  await act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('[data-testid="spot-move-review"] button')]
      .find((b) => b.textContent === 'Confirm move')!
      .click(),
  );
};

describe('a second spot buy that needs a move from perps', () => {
  it('is offered its own move, and each amount moves once', async () => {
    await show(polled(), '20');
    await moveNow();
    await show(polled(), null);
    expect(offer()?.dataset.state).toBe('landed');

    venue.spot = 0;
    venue.second += 1;
    vi.setSystemTime(Date.UTC(2026, 11, 4, 0, 0, venue.second));
    await show(polled(), '30');
    expect(offer()?.dataset.state).toBe('offer');
    expect(offer()?.dataset.needed).toBe('30');
    await moveNow();
    await show(polled(), null);
    expect(offer()?.dataset.state).toBe('landed');
    expect(venue.moved).toEqual(['20', '30']);

    await press('spot-short-again-send');
    expect(host.querySelector('[data-testid="spot-short-again"]')?.textContent).toContain('Already sent');
    expect(venue.moved).toEqual(['20', '30']);
  });

  it('is not offered from balances read before the first move landed', async () => {
    const before = polled();
    await show(before, '20');
    await moveNow();
    await show(before, '20');
    expect(offer()?.dataset.state).toBe('landed');
    expect(venue.moved).toEqual(['20']);
  });

  it('is not offered from old balances when the read after the move failed', async () => {
    accountMode.mockImplementation(async () =>
      venue.moved.length === 0 ? { ok: true, data: { venueId: 'test', value: read(), asOf: at(venue.second) } } : { ok: false },
    );
    const before = polled();
    await show(before, '20');
    await moveNow();
    expect(offer()?.dataset.state).toBe('landed');
    venue.spot = 0;
    venue.second += 1;
    vi.setSystemTime(Date.UTC(2026, 11, 4, 0, 0, venue.second));
    await show(polled(), '30');
    expect(offer()?.dataset.needed).toBe('30');
  });
});
