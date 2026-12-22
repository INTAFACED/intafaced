// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { venueAccountHistorySchema } from '@intafaced/contracts/trade-venue-door';
import type { VenueUp } from '../../venue-api';
import { DeskViewProvider } from '../futures/desk-view';
import { AccountPnl, ClosedTrades, type PnlView } from './DeskPnl';
import { TestSessionProvider } from '../../../session';
import { JournalView } from '../../journal/Journal';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { UnverifiedContext } from '../../venue/public-reads';
import { TestWalletProvider } from '../../../protocol';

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
  act(async () =>
    root.render(
      <TestVenueProvider
        api={{
          accountSummary: () => answer({ ok: true, data: { asOf: AT, value: { asset: 'USDC-PERP', equity: '1769.417' } } }),
          accountHistory: (_owner: string, range: string) => answer(state.history[range]),
          fills: (_owner: string, since: string) => (state.fillsSince.push(since), answer(state.fills)),
        }}
      >
        <TestSessionProvider
          value={{
            userId: state.userId,
            api: { call: (...args: unknown[]) => (state.calls.push(args), answer(state.journal)) },
          }}
        >
          <DeskViewProvider value={{ hideBalances }}>{node}</DeskViewProvider>
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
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

  // Catches: the P&L figure reading "—" while the chart under it draws a line, because the day's figure needs a point near 00:00 UTC and the venue's history began later that day.
  it('with no point near 00:00 UTC the figure counts from the day’s first point and says since when, never "—" over a drawn line (#16141)', async () => {
    state.history.day = {
      ok: true,
      data: {
        asOf: AT,
        value: venueAccountHistorySchema.parse({
          range: 'day',
          asset: 'USDC',
          accountValue: { known: false },
          pnl: {
            known: true,
            value: [
              { at: '2026-12-01T06:28:00Z', value: '40' },
              { at: '2026-12-01T09:00:00Z', value: '35' },
              { at: AT, value: '32.5' },
            ],
          },
        }),
      },
    };
    await render(pnl());
    expect(byId('perps-pnl-change')?.textContent).toBe('-7.5 USDC');
    expect(byId('perps-pnl-change')?.dataset.direction).toBe('down');
    expect(byId('perps-pnl-since')?.textContent).toMatch(/^since \d\d:\d\d/);
  });
});

describe('without an account to show', () => {
  // Catches: a signed-out visitor, or one with no wallet connected, reading "Connect the wallet you trade with" over a widget with nothing to press.
  const signedOut = (node: React.ReactElement) => <UnverifiedContext.Provider value="sign-in">{node}</UnverifiedContext.Provider>;
  const noWallet = (node: React.ReactElement) => <TestWalletProvider>{node}</TestWalletProvider>;

  it.each([
    ['value and P&L', () => pnl(null), 'Sign in to see your account value and P&L.'],
    ['closed trades', () => <ClosedTrades status={STATUS} owner={null} />, 'Sign in to see your closed trades.'],
  ])('%s asks a signed-out visitor to sign in, and the key does it', async (_name, node, words) => {
    state.userId = null;
    await render(signedOut(node()));
    expect(host.querySelector('p')?.textContent).toBe(words);
    const key = host.querySelector('a');
    expect(key?.textContent).toBe('Sign in');
    expect(key?.getAttribute('href')).toMatch(/^\/login/);
  });

  // Catches: a signed-in trader with no wallet told to connect one, over a widget with nothing to press; another branch than signing in.
  it.each([
    ['value and P&L', () => pnl(null)],
    ['closed trades', () => <ClosedTrades status={STATUS} owner={null} />],
  ])('%s gives a signed-in trader with no wallet the key that gets one', async (_name, node) => {
    await render(noWallet(node()));
    expect(host.querySelector('p')?.textContent).toContain('Connect the wallet you trade with');
    expect(byId('perps-pnl-wallet')).not.toBeNull();
  });
});

describe('closed trades', () => {
  // Catches: the desk showing the journal's wallet_not_own refusal as a red "Couldn't read the venue" error to an account that has not traded; types and schemas allow any refusal code to reach ReadProblem, and no other test renders this panel.
  it('an account whose wallet has not signed on the desk yet sees a plain empty state, not a red venue error (#16074)', async () => {
    state.journal = {
      ok: false,
      reason: 'forbidden',
      code: 'trade.journal_wallet_not_own',
      message:
        'The journal reads only a venue account your own wallet has signed for here; sign one action with that wallet on the desk first',
    };
    await render(<ClosedTrades status={STATUS} owner={OWNER} />);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).not.toContain("Couldn't read");
    expect(host.textContent).not.toContain('signed for here');
    expect(byId('perps-closed-trades-none')?.textContent).toBe(
      'No closed trades here. They show after you trade from this wallet on the desk.',
    );
  });

  // Catches: the /trade/journal page showing the same refusal as "The journal couldn't be read" to an account that has not traded; the journal page reads the same procedure separately from the desk panel.
  it('the journal page shows the same plain empty state to that account, with no refusal (#16074)', async () => {
    state.journal = {
      ok: false,
      reason: 'forbidden',
      code: 'trade.journal_wallet_not_own',
      message:
        'The journal reads only a venue account your own wallet has signed for here; sign one action with that wallet on the desk first',
    };
    await render(<JournalView owner={OWNER} path="/trade/journal" />);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(byId('journal-refused')).toBeNull();
    expect(byId('journal-none')?.textContent).toBe(
      'No closed futures trades here. They show after you trade from this wallet on the desk.',
    );
  });
});
