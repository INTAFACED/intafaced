// @vitest-environment happy-dom
// The P&L layout's two panels, read through the desk's own reads from answers held to their contracts: the account's value
// and P&L over a range, and the journal's closed trades, in every state a person can meet.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { venueAccountHistorySchema } from '@intafaced/contracts/trade-venue-door';
import type { VenueUp } from '../../venue-api';
import { DeskViewProvider } from '../futures/desk-view';
import { AccountPnl, type PnlView } from './DeskPnl';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const AT = '2026-12-01T12:00:00.000Z';

const state = vi.hoisted(() => ({
  userId: 'user-1' as string | null,
  history: {} as Record<string, unknown>,
  journal: 'pending' as unknown,
  fills: 'pending' as unknown,
  fillsSince: [] as string[],
  calls: [] as unknown[][],
}));
const answer = (a: unknown) => (a === undefined || a === 'pending' ? new Promise(() => undefined) : Promise.resolve(a));

vi.mock('../../../session', () => ({
  useSession: () => ({ userId: state.userId }),
  useApi: () => ({ call: (...args: unknown[]) => (state.calls.push(args), answer(state.journal)) }),
}));
vi.mock('../../venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../venue/VenueKit')>()),
  useVenueApi: () => ({
    accountSummary: () => answer({ ok: true, data: { asOf: AT, value: { asset: 'USDC-PERP', equity: '1769.417' } } }),
    accountHistory: (_owner: string, range: string) => answer(state.history[range]),
    fills: (_owner: string, since: string) => (state.fillsSince.push(since), answer(state.fills)),
  }),
}));

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'test-venue', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  state.userId = 'user-1';
  state.history = {};
  state.journal = 'pending';
  state.calls = [];
  state.fills = 'pending';
  state.fillsSince = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const render = (node: React.ReactElement, hideBalances = false) =>
  act(async () => root.render(<DeskViewProvider value={{ hideBalances }}>{node}</DeskViewProvider>));
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const pnl = (owner: string | null = OWNER, view: PnlView = 'lines', showView: (next: PnlView) => void = () => undefined) => (
  <AccountPnl status={STATUS} owner={owner} asset="USDC" view={view} showView={showView} />
);

describe("the account's value and P&L", () => {
  it("the day's P&L is since 00:00 UTC, not the venue's rolling day: 0 yesterday, 50 at the start of today, 60 now is +10 (#12971)", async () => {
    const pnl24 = [
      { at: '2026-11-30T10:00:00Z', value: '0' },
      { at: '2026-12-01T00:00:00Z', value: '50' },
      { at: AT, value: '60' },
    ];
    state.history.day = {
      ok: true,
      data: {
        asOf: AT,
        value: venueAccountHistorySchema.parse({
          range: 'day',
          asset: 'USDC',
          accountValue: { known: false },
          pnl: { known: true, value: pnl24 },
        }),
      },
    };
    await render(pnl());
    expect(byId('perps-pnl-change')?.textContent).toBe('+10 USDC');
    expect(byId('perps-pnl-change')?.dataset.direction).toBe('up');
  });
});
