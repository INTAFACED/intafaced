// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountModeState } from './AccountMode';

// Two spot buys in a row that each need USDC moved from perps, with no reload. The venue here moves each move key
// once, as the venue door does, and answers a key it has seen with the first result.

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

const { SpotShortOffer } = await import('./AccountMode');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(venue, { spot: 0, perps: 100, second: 0, moved: [], keys: new Set() });
  accountMode.mockImplementation(async () => ({ ok: true, data: { venueId: 'test', value: read(), asOf: at(venue.second) } }));
  let now = Date.UTC(2026, 11, 4);
  vi.spyOn(Date, 'now').mockImplementation(() => (now += 1));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const polled = (): AccountModeState => ({ state: 'known', asOf: at(venue.second), read: read() });
const show = (mode: AccountModeState, lock: string | null) =>
  act(async () => root.render(<SpotShortOffer owner={OWNER} venueName="TEST venue" mode={mode} lock={lock} onLanded={() => {}} />));
const offer = () => host.querySelector<HTMLElement>('[data-testid="spot-short"]');
const press = (id: string) => act(async () => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click());

describe('a second spot buy that needs a move from perps', () => {
  it('is offered its own move, and each amount moves once', async () => {
    await show(polled(), '20');
    await press('spot-short-move');
    await show(polled(), null);
    expect(offer()?.dataset.state).toBe('landed');

    // The first buy spent spot's 20; the next one locks 30.
    venue.spot = 0;
    venue.second += 1;
    await show(polled(), '30');
    expect(offer()?.dataset.state).toBe('offer');
    expect(offer()?.dataset.needed).toBe('30');
    await press('spot-short-move');
    await show(polled(), null);
    expect(offer()?.dataset.state).toBe('landed');
    expect(venue.moved).toEqual(['20', '30']);

    // Sending the landed move again is that move: nothing more moves.
    await press('spot-short-again-send');
    expect(host.querySelector('[data-testid="spot-short-again"]')?.textContent).toContain('Already sent');
    expect(venue.moved).toEqual(['20', '30']);
  });

  it('is not offered from balances read before the first move landed', async () => {
    const before = polled();
    await show(before, '20');
    await press('spot-short-move');
    await show(before, '20');
    expect(offer()?.dataset.state).toBe('landed');
    expect(venue.moved).toEqual(['20']);
  });

  it('is not offered from old balances when the read after the move failed', async () => {
    accountMode.mockResolvedValue({ ok: false });
    const before = polled();
    await show(before, '20');
    await press('spot-short-move');
    expect(offer()?.dataset.state).toBe('landed');
    venue.spot = 0;
    venue.second += 1;
    await show(polled(), '30');
    expect(offer()?.dataset.needed).toBe('30');
  });
});
