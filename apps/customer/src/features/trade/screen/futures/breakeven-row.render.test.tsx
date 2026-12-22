// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeldKey } from '../../../protocol';
import type { VenueUp } from '../../venue-api';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { DEVICE_SESSION_KEY_PREFIX, forgetDeviceSessionKeys, tabKeyStore } from '../../../../shared/device-session-key';
import { exitSignatures } from './unanswered-exits';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-01T00:00:00Z';
const mockState: {
  markets: unknown[];
  positions: unknown[];
  openOrders: unknown[];
} = { markets: [], positions: [], openOrders: [] };
const breakeven = vi.fn();
const sentStops = vi.fn();
const answered = (value: unknown) => Promise.resolve({ ok: true, data: { asOf: ASOF, value } });
const api = {
  breakeven,
  submit: sentStops,
  positions: () => answered(mockState.positions),
  openOrders: () => answered(mockState.openOrders),
  orderByClientId: () => answered(null),
};
const EMPTY_LIST = { data: { asOf: ASOF, value: [] as unknown[] }, failure: null, reload: vi.fn() };
const EMPTY_SNAP = { status: 'empty' as const };
const testPoller = Object.assign({} as Poller, {
  source: () => ({ subscribe: () => () => undefined, getSnapshot: () => EMPTY_SNAP }),
  refresh: () => undefined,
  invalidate: () => undefined,
  recordExternalRequest: () => undefined,
  dispose: () => undefined,
});

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
  closeSlippageBps: 50,
};

let host: HTMLDivElement;
let root: Root | null = null;
const COSTS = { openingFees: '1', closeFeeBps: '3', entryPrice: '3000', triggerPrice: '3002.1', replaces: [] };
const MARK_PAST_BREAKEVEN = { long: '3050', short: '2950' };
let worked = { ...COSTS, side: 'sell', quantity: '' };
let first = '';
let second = '';

beforeEach(async () => {
  setDefaultPoller(testPoller);
  forgetDeviceSessionKeys();
  exitSignatures.clear();
  host = document.createElement('div');
  document.body.append(host);
  const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const position = recorded.positions[0]!;
  const held = { ...position, markPrice: MARK_PAST_BREAKEVEN[position.side] };
  first = held.symbol;
  worked = { ...worked, side: held.side === 'long' ? 'sell' : 'buy', quantity: held.size };
  second = recorded.markets.find((m) => m.kind === 'perpetual' && m.symbol !== first)!.symbol;
  mockState.markets = recorded.markets;
  mockState.positions = [held, { ...held, symbol: second }];
  mockState.openOrders = [];
  breakeven.mockReset();
  sentStops.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  forgetDeviceSessionKeys();
  setDefaultPoller(null);
});

const row = (symbol: string) => host.querySelector<HTMLElement>(`[data-testid="venue-positions"] tr[data-symbol="${symbol}"]`)!;
const notes = () => [...host.querySelectorAll<HTMLElement>('[data-testid="breakeven-note"]')];
async function pressBreakeven(symbol: string) {
  await act(async () => row(symbol).querySelector<HTMLButtonElement>(`button[aria-label="Stop to entry ${symbol}"]`)!.click());
}
const review = () => document.querySelector<HTMLElement>('[data-testid="breakeven-review"]');
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function confirmBreakeven() {
  await pass(700);
  await act(async () => [...review()!.querySelectorAll('button')].find((b) => b.textContent === 'Confirm stop to entry')!.click());
  await pass(10);
}

const desk = (openOrders: typeof EMPTY_LIST = EMPTY_LIST, wallet: Record<string, unknown> = {}) => (
  <TestVenueProvider
    owner="0x1111111111111111111111111111111111111111"
    wallet={wallet}
    risk
    resource
    actions={{ run: vi.fn(), resend: vi.fn() }}
    api={api}
    account={{
      balances: EMPTY_LIST,
      positions: { data: { asOf: ASOF, value: mockState.positions }, failure: null, reload: vi.fn() },
      openOrders,
      fills: EMPTY_LIST,
    }}
    read={(_fn: unknown, key: string) => {
      if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
      if (key === 'venue-gated-list')
        return {
          data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
          failure: null,
          reload: vi.fn(),
        };
      return { data: null, failure: null, reload: vi.fn() };
    }}
  >
    <TestSessionProvider value={{ api: {}, userId: null }}>
      <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol={first} frame={flatFrame} />
    </TestSessionProvider>
  </TestVenueProvider>
);

describe('Breakeven is answered on the row it was pressed on (#13408)', () => {
  it('pressed on the second of two positions, its refusal and then its acceptance show in that row only', async () => {
    root = createRoot(host);
    act(() => root!.render(desk()));
    breakeven.mockResolvedValueOnce({ ok: false, code: 'trade.protection_wrong_side', message: 'TEST the mark has not passed it' });
    await pressBreakeven(second);
    expect(breakeven.mock.calls[0]![0]).toMatchObject({ symbol: second });
    expect(notes()).toHaveLength(1);
    expect(row(second).contains(notes()[0]!)).toBe(true);
    expect(notes()[0]!.dataset).toMatchObject({ tone: 'bad', code: 'trade.protection_wrong_side' });
    expect(notes()[0]!.textContent).toBe('The stop can’t go to entry. TEST the mark has not passed it');

    breakeven.mockResolvedValueOnce({
      ok: true,
      data: { steps: [], next: 'done', triggerPrice: '3002.1', entryPrice: '3000', closeFeeBps: '3' },
    });
    await pressBreakeven(second);
    expect(notes()).toHaveLength(1);
    expect(row(second).contains(notes()[0]!)).toBe(true);
    expect(notes()[0]!.dataset.tone).toBe('good');
    expect(notes()[0]!.textContent).toContain('Your stop rests at your entry, fees included, 3,002.1');
  });

  // Catches: a breakeven that placed its stop and gave up on the old one while saying only why, and "your stop rests at breakeven" staying after that stop is gone.
  it('a breakeven left halfway asks again, then says both stops rest; once done, its note goes when the stop does', async () => {
    const [recorded] = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 })).orders.filter(
      (o) => o.trigger?.role === 'stop_loss',
    );
    const resting = (...prices: string[]) => ({
      ...EMPTY_LIST,
      data: { asOf: ASOF, value: prices.map((price) => ({ ...recorded!, trigger: { ...recorded!.trigger!, price } })) },
    });
    const took = (does: 'place_stop' | 'cancel_stop', next: 'call_again' | 'done') => ({
      ok: true,
      data: {
        steps: [
          { does, actionKey: does, prepared: { venueClientOrderId: null }, signed: true, lastOutcome: { definite: true, accepted: true } },
        ],
        next,
        ...worked,
      },
    });
    const spent = { ok: false, code: 'venue_down', message: 'TEST the venue takes no reads for 10 s more' };
    vi.useFakeTimers();
    try {
      root = createRoot(host);
      act(() => root!.render(desk(resting('2900'))));
      const place = took('place_stop', 'call_again');
      breakeven.mockResolvedValueOnce(place).mockResolvedValueOnce(place).mockResolvedValue(spent);
      await pressBreakeven(recorded!.symbol);
      expect(notes()).toEqual([]);
      await confirmBreakeven();
      await pass(15_000);
      expect(breakeven).toHaveBeenCalledTimes(5);
      expect(new Set(breakeven.mock.calls.map(([asked]) => asked.clientOrderId)).size).toBe(1);
      expect(notes()[0]!.dataset.tone).toBe('bad');
      expect(notes()[0]!.textContent).toContain('Both rest now');
      expect(notes()[0]!.textContent).toContain(spent.message);

      breakeven.mockReset().mockResolvedValue(took('cancel_stop', 'done'));
      await pressBreakeven(recorded!.symbol);
      await confirmBreakeven();
      act(() => root!.render(desk(resting('3002.1'))));
      expect(notes()[0]!.textContent).toContain('Your stop rests at your entry, fees included, 3,002.1');
      act(() => root!.render(desk(resting())));
      expect(notes()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Breakeven is reviewed before anything is signed, and an unanswered stop is asked for once', () => {
  const OWNER_KEY = '0x1111111111111111111111111111111111111111';
  const prepared = {
    digest: '0xTEST',
    nonce: '1',
    venueClientOrderId: '0xbe',
    signer: { role: 'owner', address: OWNER_KEY },
    typedData: { domain: {}, types: {}, primaryType: 'Order', message: {} },
  };
  const place = (triggerPrice = worked.triggerPrice) => ({
    ok: true,
    data: { steps: [{ does: 'place_stop', actionKey: 'be:place', prepared }], next: 'done', ...worked, triggerPrice },
  });
  const sign = vi.fn(() => Promise.resolve({ status: 'signed', signature: '0xTEST' }));
  const wallet = { status: 'connected', address: OWNER_KEY, guard: null, wallets: [], sign };
  const open = async () => {
    root = createRoot(host);
    act(() => root!.render(desk(EMPTY_LIST, wallet)));
    await pressBreakeven(first);
    await pass(10);
  };
  beforeEach(() => {
    vi.useFakeTimers();
    sign.mockClear();
  });
  afterEach(() => void vi.useRealTimers());

  // Catches: Breakeven placing a stop on the press itself, before anything says which price and what it replaces.
  it('one press shows the new stop and signs nothing; Confirm sends it once', async () => {
    breakeven.mockResolvedValue(place());
    sentStops.mockResolvedValue({
      ok: true,
      data: { outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF } },
    });
    await open();
    await pass(5_000);
    expect(sign).not.toHaveBeenCalled();
    expect(review()!.querySelector('[data-line="to"]')?.getAttribute('data-value')).toBe(worked.triggerPrice);
    expect(review()!.querySelector('[data-line="stop-now"]')?.textContent).toBe('None rests now');
    await confirmBreakeven();
    expect(sentStops).toHaveBeenCalledTimes(1);
    expect(review()).toBeNull();
    expect(notes()[0]!.textContent).toContain('Your stop rests at your entry, fees included, 3,002.1');
  });

  // Catches: a breakeven worked out again at another price being signed although the review showed the first one.
  it('a breakeven that comes back different from the one reviewed is not signed', async () => {
    breakeven.mockResolvedValueOnce(place()).mockResolvedValue(place('3010'));
    await open();
    await confirmBreakeven();
    expect(sign).not.toHaveBeenCalled();
    expect(notes()[0]!.textContent).toContain('differs from the one you reviewed, so nothing was sent');
  });

  // Catches: a breakeven stop signed for the size and entry of a position that has changed since the review opened.
  it('a position that changed since the review is shown again before anything is signed', async () => {
    breakeven.mockResolvedValue(place());
    await open();
    mockState.positions = (mockState.positions as { symbol: string; size: string }[]).map((p) => ({ ...p, size: '0.0001' }));
    await confirmBreakeven();
    expect(sign).not.toHaveBeenCalled();
    expect(review()?.querySelector('[data-testid="send-review-changed"]')).not.toBeNull();
  });

  // Catches: pressing Breakeven again after no answer asking for a second stop under a new id, and "unknown" staying once the venue shows the stop.
  it('no answer is said to be unknown, a repeat asks for the same stop, and the note turns once the venue holds it', async () => {
    breakeven.mockResolvedValue(place());
    sentStops.mockResolvedValue({ ok: false, reason: 'uncertain', message: 'TEST no answer' });
    await open();
    await confirmBreakeven();
    expect(notes()[0]!.textContent).toContain('has not said whether your stop moved to entry at 3,002.1');
    await pressBreakeven(first);
    await pass(10);
    await confirmBreakeven();
    expect(new Set(breakeven.mock.calls.map(([asked]) => asked.clientOrderId)).size).toBe(1);
    expect(sign).toHaveBeenCalledTimes(1);

    const [stop] = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 })).orders.filter(
      (o) => o.trigger?.role === 'stop_loss',
    );
    const resting = { ...stop!, trigger: { ...stop!.trigger!, price: '3002.1' } };
    act(() => root!.render(desk({ ...EMPTY_LIST, data: { asOf: ASOF, value: [resting] } }, wallet)));
    expect(notes()[0]!.dataset.tone).toBe('good');
    expect(notes()[0]!.textContent).toContain('Your stop rests at your entry, fees included, 3,002.1');
  });
});

describe('Breakeven signs with the trading session when one is on (J-derivatives-32 #5, #13873)', () => {
  it("asks the door for the session key's actions, never the wallet's", async () => {
    const live = '0x2222222222222222222222222222222222222222';
    const owner = '0x1111111111111111111111111111111111111111';
    const held: HeldKey = { address: live, privateKey: `0x${'3'.repeat(64)}`, nextTicket: 1, pendingOrder: null };
    tabKeyStore().setItem(`${DEVICE_SESSION_KEY_PREFIX}u-1`, JSON.stringify(held));
    const sessionStatus: VenueUp = { ...STATUS, tradesSignedBy: 'session_key' };
    const sessionApi = {
      rest: (path: string) =>
        path === '/venue/session'
          ? Promise.resolve({
              ok: true,
              data: {
                venueId: 'hyperliquid',
                owner,
                current: {
                  state: 'live',
                  agentAddress: live,
                  actionKey: 'session-key:1',
                  expiresAt: '2099-01-01T00:00:00.000Z',
                },
                asOf: ASOF,
              },
            })
          : new Promise(() => undefined),
    };
    root = createRoot(host);
    await act(async () =>
      root!.render(
        <TestVenueProvider
          owner={owner}
          wallet={{}}
          risk
          resource
          actions={{ run: vi.fn(), resend: vi.fn() }}
          api={api}
          account={{
            balances: EMPTY_LIST,
            positions: { data: { asOf: ASOF, value: mockState.positions }, failure: null, reload: vi.fn() },
            openOrders: EMPTY_LIST,
            fills: EMPTY_LIST,
          }}
          read={(_fn: unknown, key: string) => {
            if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
            if (key === 'venue-gated-list')
              return {
                data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
                failure: null,
                reload: vi.fn(),
              };
            return { data: null, failure: null, reload: vi.fn() };
          }}
        >
          <TestSessionProvider value={{ api: sessionApi, userId: 'u-1' }}>
            <VenueFuturesDesk mode={{ mode: 'on', status: sessionStatus, reload: vi.fn() }} symbol={first} frame={flatFrame} />
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    breakeven.mockResolvedValueOnce({
      ok: true,
      data: { steps: [], next: 'done', triggerPrice: '3002.1', entryPrice: '3000', closeFeeBps: '3' },
    });
    await pressBreakeven(first);
    expect(breakeven).toHaveBeenCalledTimes(1);
    expect(breakeven.mock.calls[0]![0]).toMatchObject({ symbol: first, signer: { role: 'agent', address: live } });
    expect(notes()[0]!.dataset.tone).toBe('good');
  });
});
