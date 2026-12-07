// @vitest-environment happy-dom
// The P&L layout's two panels, read through the desk's own reads from answers held to their contracts: the account's value
// and P&L over a range, and the journal's closed trades, in every state a person can meet.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { venueAccountHistorySchema } from '@intafaced/contracts/trade-venue-door';
import { TRADE_JOURNAL_CLOSED_TRADES, tradeJournalSchema, type JournalTrade } from '@intafaced/contracts/trade-journal-procedures';
import type { VenueFill, VenueUp } from '../../../features/trade/venue-api';
import { DeskViewProvider } from '../futures/desk-view';
import { AccountInfo } from './DeskAccount';
import { AccountPnl, ClosedTrades, type PnlView } from './DeskPnl';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const AT = '2026-12-01T12:00:00.000Z';
type Answer = { ok: true; data: unknown } | { ok: false; reason: string; code: string; message: string } | 'pending';
const DOWN: Answer = { ok: false, reason: 'refused', code: 'trade.venue.venue_down', message: 'TEST down' };

const state = vi.hoisted(() => ({
  userId: 'user-1' as string | null,
  history: {} as Record<string, unknown>,
  journal: 'pending' as unknown,
  fills: 'pending' as unknown,
  fillsSince: [] as string[],
  calls: [] as unknown[][],
}));
const answer = (a: unknown) => (a === undefined || a === 'pending' ? new Promise(() => undefined) : Promise.resolve(a));

vi.mock('../../../features/session', () => ({
  useSession: () => ({ userId: state.userId }),
  useApi: () => ({ call: (...args: unknown[]) => (state.calls.push(args), answer(state.journal)) }),
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/VenueKit')>()),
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
const series = (values: string[] | null) =>
  values ? { known: true, value: values.map((value, i) => ({ at: `2026-12-01T0${i}:00:00Z`, value })) } : { known: false };
const history = (range: string, value: string[] | null, pnl: string[] | null): Answer => ({
  ok: true,
  data: { asOf: AT, value: venueAccountHistorySchema.parse({ range, asset: 'USDC-PERP', accountValue: series(value), pnl: series(pnl) }) },
});
function trade(tradeId: string, netPnl: string | null): JournalTrade {
  const fill = {
    filledAt: AT,
    side: 'buy',
    price: '60000',
    amount: '0.5',
    venueFee: '1',
    builderFee: '0',
    feeAsset: 'USDC',
    opening: true,
    split: false,
  };
  return {
    tradeId,
    symbol: 'BTC-PERP',
    side: 'long',
    openedAt: AT,
    closedAt: AT,
    entryPrice: '60000',
    exitPrice: '60100',
    size: '0.5',
    fills: [
      { ...fill, fillId: 'a' },
      { ...fill, fillId: 'b', side: 'sell', opening: false },
    ],
    feeAsset: 'USDC',
    realisedPnl: netPnl,
    venueFees: '2',
    builderFees: '0',
    funding: '0',
    fundingPayments: 0,
    netPnl,
    plannedStop: null,
    plannedTarget: null,
    risk: null,
    rMultiple: null,
    rMissing: 'no_stop_when_opened',
    excursion: { interval: '1m', complete: false, mae: null, mfe: null },
    disciplined: { exit: 'no_plan', exitPrice: null, netPnl: null },
    rules: { verdict: 'no_stop', netPnl, oneR: null, widenedStop: null, dailyLoss: null },
    fillIds: ['a', 'b'],
    storedAt: AT,
    source: 'venue',
  } as JournalTrade;
}
const journal = (trades: JournalTrade[]): Answer => ({
  ok: true,
  data: tradeJournalSchema.parse({
    venue: { id: 'test-venue', name: 'TEST Venue', test: true },
    owner: OWNER,
    subAccount: null,
    since: AT,
    asOf: AT,
    trades,
    totals: {
      count: trades.length,
      netPnl: '0',
      netUnknown: 0,
      disciplinedCount: 0,
      actualNetPnlOfDisciplined: '0',
      disciplinedNetPnl: '0',
      rulesNetPnl: '0',
    },
  }),
});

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
const press = (name: string) =>
  act(async () => [...host.querySelectorAll<HTMLElement>('button')].find((b) => b.getAttribute('aria-label') === name)!.click());
const pnl = (owner: string | null = OWNER, view: PnlView = 'lines', showView: (next: PnlView) => void = () => undefined) => (
  <AccountPnl status={STATUS} owner={owner} asset="USDC" view={view} showView={showView} />
);
const trades = (owner: string | null = OWNER) => <ClosedTrades status={STATUS} owner={owner} />;

describe("the account's value and P&L", () => {
  it('no wallet: says what would show, and reads nothing', async () => {
    await render(pnl(null));
    expect(host.textContent).toBe('Connect the wallet your venue account belongs to, and its value and P&L show here.');
  });

  it('reading: both lines say so, and the P&L is missing, not zero', async () => {
    await render(pnl());
    expect([...host.querySelectorAll('figure')].map((f) => f.textContent)).toEqual(Array(2).fill('Reading your account from the venue.'));
    expect(byId('perps-pnl-change')?.textContent).toBe('—');
  });

  it('refused: the refusal in its own words, and no figure made up', async () => {
    state.history.day = DOWN;
    await render(pnl());
    expect(byId('venue-read-problem')?.textContent).toContain('TEST down');
    expect([...host.querySelectorAll('figure')].map((f) => f.textContent)).toEqual(['Not read.', 'Not read.']);
    expect(byId('perps-pnl-change')?.textContent).toBe('—');
  });

  it('a series the venue publishes none of reads as missing, not as a problem', async () => {
    state.history.day = history('day', ['1700', '1769.417'], null);
    await render(pnl());
    expect(byId('perps-pnl-value-line')).not.toBeNull();
    expect(byId('perps-pnl-change')?.textContent).toBe('—');
    expect(host.querySelector('figure[data-empty]')?.textContent).toBe('The venue publishes no P&L for this range.');
    expect(byId('venue-read-problem')).toBeNull();
  });

  it("a profit over the day, equal to the account panel's; a loss over the week, from the venue's own series", async () => {
    state.history.day = history('day', ['1700', '1769.417'], ['-13240.583', '-13171.166']);
    state.history.week = history('week', ['1900', '1769.417'], ['10', '-120.583']);
    await render(
      <>
        {pnl()}
        <AccountInfo status={STATUS} owner={OWNER} />
      </>,
    );
    expect(byId('perps-pnl-value')?.textContent).toBe('1,769.417 USDC');
    expect(byId('perps-pnl-change')?.textContent).toBe('+69.417 USDC');
    expect(byId('perps-pnl-change')?.dataset.direction).toBe('up');
    // The same amount as the P&L panel's, with the account panel's day % (69.417 / 1700) beside it.
    expect(byId('perps-account-today')?.textContent).toBe(`${byId('perps-pnl-change')?.textContent} (+4.08%) Today`);
    await press('One week');
    expect(byId('perps-pnl-change')?.textContent).toBe('-130.583 USDC');
    expect(byId('perps-pnl-change')?.dataset.direction).toBe('down');
  });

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

  it('privacy mode masks every figure and the readout, and the colour says nothing', async () => {
    state.history.day = history('day', ['1700', '1769.417'], ['0', '69.417']);
    await render(pnl(), true);
    for (const plot of host.querySelectorAll('.lt-timeline-plot'))
      await act(async () => plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    expect(byId('perps-pnl-value')?.textContent).toBe(`${HIDDEN_MASK} USDC`);
    expect(byId('perps-pnl-change')?.textContent).toBe(`${HIDDEN_MASK} USDC`);
    expect(byId('perps-pnl-change')?.dataset.direction).toBe('flat');
    expect(host.textContent).not.toMatch(/769|69\.417/);
  });
});

describe('the calendar of daily results', () => {
  const day = (date: string) => host.querySelector<HTMLElement>(`[data-day="${date}"]`)!;
  const fill = (filledAt: string, realisedPnl: string | null, venueFee: string) =>
    ({ symbol: 'BTC-PERP', price: '60000', venueFee, builderFee: '0', feeAsset: 'USDC', realisedPnl, filledAt }) as VenueFill;
  const fills = (value: VenueFill[]): Answer => ({ ok: true, data: { asOf: AT, value } });
  beforeEach(() => void vi.useFakeTimers({ now: Date.parse(AT), toFake: ['Date'] }));
  afterEach(() => void vi.useRealTimers());

  it('the lines read no fills; the calendar key asks for the calendar', async () => {
    const showView = vi.fn();
    await render(pnl(OWNER, 'lines', showView));
    expect(state.fillsSince).toEqual([]);
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Calendar')!.click());
    expect(showView).toHaveBeenCalledWith('calendar');
  });

  it('reads the month, then the one before once; a result, no trades and a day to come each read as what they are', async () => {
    state.fills = fills([fill('2026-12-01T01:00:00.000Z', '-10.5', '0.251')]);
    await render(pnl(OWNER, 'calendar'));
    expect(state.fillsSince).toEqual(['2026-12-01T00:00:00.000Z']);
    expect(day('2026-12-01').title).toContain(': -10.751 USDC');
    expect(day('2026-12-01').querySelector<HTMLElement>('.lt-signed')?.textContent).toBe('-10.75');
    expect(day('2026-12-02').dataset.state).toBe('ahead');
    state.fills = fills([fill('2026-11-30T23:00:00.000Z', '4', '0')]);
    await press('The month before');
    expect(state.fillsSince).toEqual(['2026-12-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z']);
    expect(day('2026-11-29').dataset.state).toBe('none');
    expect(day('2026-11-30').querySelector('.lt-signed')?.textContent).toBe('+4.00');
    await press('The month after');
    await press('The month before');
    expect(state.fillsSince.filter((since) => since.startsWith('2026-11'))).toHaveLength(1);
  });

  it("a refused read leaves every day not known, under the venue's words", async () => {
    state.fills = DOWN;
    await render(pnl(OWNER, 'calendar'));
    expect(byId('venue-read-problem')?.textContent).toContain('TEST down');
    expect([...host.querySelectorAll<HTMLElement>('[data-day]')].every((one) => one.dataset.state === 'unknown')).toBe(true);
    expect(host.querySelector('.lt-signed')).toBeNull();
  });

  it('privacy mode masks each result, its name and its colour', async () => {
    state.fills = fills([fill('2026-12-01T01:00:00.000Z', '-10.5', '0')]);
    await render(pnl(OWNER, 'calendar'), true);
    expect(day('2026-12-01').querySelector<HTMLElement>('.lt-signed')?.dataset.direction).toBe('flat');
    expect(day('2026-12-01').outerHTML).not.toContain('10.5');
    expect(day('2026-12-01').outerHTML).toContain(HIDDEN_MASK);
  });
});

describe('the closed trades', () => {
  it('no wallet, then signed out: says what is needed, and the journal is not asked', async () => {
    await render(trades(null));
    expect(host.textContent).toBe('Connect the wallet your venue account belongs to, and its closed trades show here.');
    state.userId = null;
    window.history.replaceState(null, '', '/trade/futures?symbol=ETH-PERP');
    await render(trades());
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/login?redirect=%2Ftrade%2Ffutures%3Fsymbol%3DETH-PERP');
    window.history.replaceState(null, '', '/');
    expect(state.calls).toEqual([]);
  });

  it('reading, then refused in its own words', async () => {
    await render(trades());
    expect(host.textContent).toBe('Reading your closed trades.');
    act(() => root.unmount());
    root = createRoot(host);
    state.journal = DOWN;
    await render(trades());
    expect(byId('venue-read-problem')?.textContent).toContain('TEST down');
    expect(host.querySelector('table')).toBeNull();
  });

  it('asks the journal for as much as it returns, and says so with no trades', async () => {
    state.journal = journal([]);
    await render(trades());
    const [record, input] = state.calls[0]!;
    expect(record).toBe(TRADE_JOURNAL_CLOSED_TRADES);
    expect(input).toMatchObject({ owner: OWNER, limit: 100 });
    expect(TRADE_JOURNAL_CLOSED_TRADES.input.safeParse(input).success).toBe(true);
    expect(host.textContent).toContain('Up to 100 trades closed in the last 90 days.');
    expect(host.textContent).toContain('No closed trades in this time.');
  });

  it('a profit, a loss and a result the venue did not report, each opening in the journal; masked in privacy mode', async () => {
    state.journal = journal([trade('t1', '48.5'), trade('t2', '-1250.25'), trade('t3', null)]);
    await render(trades());
    const net = () => [...host.querySelectorAll('[data-cell="net"]')].map((el) => el.textContent);
    expect(net()).toEqual(['+48.50 USDC', '-1,250.25 USDC', 'Not reported']);
    expect([...host.querySelectorAll<HTMLElement>('.lt-signed')].map((el) => el.dataset.direction)).toEqual(['up', 'down']);
    expect(host.querySelector('[data-trade="t2"] a')?.getAttribute('href')).toBe('/trade/journal?trade=t2');
    await render(trades(), true);
    expect(net()).toEqual([`${HIDDEN_MASK} USDC`, `${HIDDEN_MASK} USDC`, 'Not reported']);
  });
});
