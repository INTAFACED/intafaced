// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { venueSubAccountAssetSchema } from '@intafaced/contracts/trade-venue-door';
import type { VenuePosition, VenueUp } from '../venue-api';
import { VENUE_POLL_MS } from '../venue/poll';
import { TestVenueProvider } from '../venue/venue.testkit';
import { SubAccounts, useVenuePositions } from './AllVenuesPositions';
import { positionsRead } from './risk-math';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-22T00:00:00.000Z';
const OWNER = '0x1111111111111111111111111111111111111111';
const MARGIN = venueSubAccountAssetSchema.parse('USDC');
const status = (state: 'up' | 'down') =>
  ({
    enabled: true,
    venue: { id: 'venue-a', displayName: 'TEST venue A' },
    venues: [{ venueId: 'venue-a', displayName: 'TEST venue A', health: { state }, marginAsset: MARGIN }],
  }) as unknown as VenueUp;
const world = { quiet: false };
const answer = async (value: unknown) =>
  world.quiet
    ? { ok: false as const, reason: 'unreachable', code: 'TEST', message: 'timeout' }
    : { ok: true as const, data: { asOf: ASOF, value } };
const api = {
  positions: () => answer([{ symbol: 'BTC-PERP', side: 'long', size: '0.01' } as VenuePosition]),
  fills: () => answer([]),
  markets: () => answer([]),
  subAccounts: async () => ({ ok: true as const, data: { asOf: ASOF, value: [] } }),
  balances: () => answer([]),
};

let host: HTMLDivElement;
let root: Root;
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

function Held({ now }: { now: VenueUp }) {
  const { rows, reads } = useVenuePositions(OWNER, now);
  return (
    <p>
      {rows.length} {positionsRead(reads)} {reads?.[0]?.positions?.asOf}
    </p>
  );
}
const draw = (now: VenueUp) =>
  act(async () =>
    root.render(
      <TestVenueProvider api={api}>
        <Held now={now} />
      </TestVenueProvider>,
    ),
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(ASOF) });
  world.quiet = false;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('a venue that stops answering', () => {
  // Catches: open positions gone from the list, or "no open positions", because a read timed out or the venue is marked down; both are valid lists, so no type tells them apart.
  it('keeps the positions of its last answer, with their time, and never counts as read', async () => {
    await draw(status('up'));
    await pass(10);
    expect(host.textContent).toBe(`1 known ${ASOF}`);
    world.quiet = true;
    await pass(VENUE_POLL_MS * 3);
    expect(host.textContent).toBe(`1 unread ${ASOF}`);
    await draw(status('down'));
    await pass(VENUE_POLL_MS * 3);
    expect(host.textContent).toBe(`1 unread ${ASOF}`);
  });

  // Catches: an account whose balance was never read shown as empty. An asset nobody holds is missing from a good answer too, so both look alike to the types.
  it.each([
    [true, 'not known'],
    [false, '0'],
  ])('says the free margin is not known unless the balances were read (quiet: %s)', async (quiet, shown) => {
    world.quiet = quiet;
    const venue = { id: 'venue-a', name: 'TEST venue A', down: null, modes: [], moves: false, marginAsset: MARGIN };
    await act(async () =>
      root.render(
        <TestVenueProvider api={api}>
          <SubAccounts owner={OWNER} venue={venue} mainRows={[]} marketOf={() => null} run={vi.fn()} onDone={() => undefined} />
        </TestVenueProvider>,
      ),
    );
    await pass(10);
    expect(host.querySelector('[data-value="main-free"]')?.textContent).toBe(shown);
  });
});
