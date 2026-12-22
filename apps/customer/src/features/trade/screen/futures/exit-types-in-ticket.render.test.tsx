// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chosenType } from './ticket.test-util';
import type { VenueMarket, VenuePosition, VenueUp } from '../../venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, mockState, preview, bestPrices, run, createProtection } = vi.hoisted(() => ({
  ASOF: '2026-11-25T00:00:00Z',
  mockState: { markets: [], best: { bid: '89990', ask: '90000' }, unpolled: [], positions: [] } as {
    markets: VenueMarket[];
    positions: unknown[];
    best: { bid: string | null; ask: string | null };
    unpolled: string[];
  },
  preview: vi.fn(),
  bestPrices: vi.fn(),
  run: vi.fn(),
  createProtection: vi.fn(),
}));

const bestOf = (symbol: string) => (symbol === 'ETH-PERP' ? { bid: '2999', ask: '3000' } : mockState.best);
const emptyRead = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'simulator', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
  entersOnTrigger: true,
};

const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '1',
  lotSize: '0.001',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '90000' },
  funding: { known: false },
};

const MARK_TRIGGERS: VenueMarket = { ...BTC, triggerSources: ['mark'] };

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  mockState.markets = [MARK_TRIGGERS];
  mockState.best = { bid: '89990', ask: '90000' };
  mockState.unpolled = [];
  mockState.positions = [];
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({
    ok: true,
    data: { asOf: ASOF, value: { symbol, ...bestOf(symbol) }, slippageCapBps: { known: true, value: '50' } },
  }));
  preview.mockReset();
  preview.mockResolvedValue({
    ok: true,
    data: {
      asOf: ASOF,
      value: {
        symbol: 'BTC-PERP',
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '9.045' },
        role: 'taker',
        venueFee: { known: true, value: { asset: 'USDC', amount: '0.027' } },
        builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
        perpetual: {
          leverageBps: 100000,
          marginMode: 'isolated',
          initialMargin: { known: true, value: '9.045' },
          liquidationPrice: { known: false },
        },
      },
    },
  });
  run.mockReset();
  run.mockResolvedValue({
    kind: 'outcome',
    reused: false,
    clientOrderId: 'TEST-1',
    nonce: 1,
    outcome: { definite: true, accepted: true, order: { venueClientOrderId: 'TEST-1', status: 'filled', filled: '0.001' } },
  });
  createProtection.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render() {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner="0x1111111111111111111111111111111111111111"
        risk
        resource
        wallet={{}}
        account={{
          balances: emptyRead,
          positions: { data: { asOf: ASOF, value: mockState.positions }, failure: null, reload: vi.fn() },
          openOrders: emptyRead,
          fills: emptyRead,
        }}
        actions={{ run, resend: vi.fn() }}
        api={{
          preview,
          bestPrices,
          createProtection,
          positions: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.positions } }),
          openOrders: async () => ({ ok: true, data: { asOf: ASOF, value: [] } }),
          protections: async () => ({ ok: true, data: { protections: [] } }),
          markets: async () => ({ ok: true, data: { asOf: ASOF, value: mockState.markets } }),
        }}
        read={(_fn: unknown, key: string) => {
          if (key === 'venue-markets') return { data: { asOf: ASOF, value: mockState.markets }, failure: null, reload: vi.fn() };
          if (key === 'venue-gated-list')
            return {
              data: { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] },
              failure: null,
              reload: vi.fn(),
            };
          if (key.startsWith('best:') && !mockState.unpolled.includes(key.slice('best:'.length)))
            return {
              data: {
                asOf: ASOF,
                value: { symbol: key.slice('best:'.length), ...bestOf(key.slice('best:'.length)) },
                slippageCapBps: { known: true, value: '50' },
              },
              failure: null,
              reload: vi.fn(),
            };
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

let LONG: VenuePosition;

beforeAll(async () => {
  const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const long = venue.positions.find((p) => p.side === 'long');
  if (!long) throw new Error('the recording holds no long after its fifth action');
  LONG = { ...long, symbol: BTC.symbol, size: '0.01' };
});

const types = () => host.querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;
const options = () => [...types().querySelectorAll<HTMLElement>('[role="option"]')];
const EXIT_NAMES = ['Stop market', 'Stop limit', 'Take profit', 'Take profit limit', 'Trailing stop'];

async function openTypes() {
  await act(async () => types().querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
}
async function pick(name: string) {
  await openTypes();
  await act(async () =>
    options()
      .find((o) => o.textContent === name)!
      .click(),
  );
}
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const dialog = () => document.querySelector<HTMLElement>('[data-testid="protect-dialog"]');
const button = (scope: ParentNode, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;

describe("#16156 J-derivatives-03 #5: the ticket's order types offer the stops and targets the venue rests, never 'not offered by this venue'", () => {
  // Catches: the ticket listing a stop or target the venue rests as disabled and "not offered by this venue"; the list is built from the venue's plain order types, which types and lint accept either way.
  it('lists stop market, stop limit, take profit, take profit limit and trailing stop as choices, each saying with no position that it closes one and none is held, none disabled or called not offered', async () => {
    render();
    await openTypes();
    const names = options().map((o) => o.textContent);
    for (const name of EXIT_NAMES) expect(names).toContain(name);
    const says = (o: Element) => document.getElementById(o.getAttribute('aria-describedby') ?? '')?.textContent;
    for (const o of options().filter((one) => EXIT_NAMES.includes(one.textContent ?? ''))) expect(says(o)).toBe('No BTC-PERP position');
    for (const o of options()) {
      expect(o.getAttribute('aria-disabled')).not.toBe('true');
      expect(o.textContent).not.toMatch(/not offered/i);
    }
  });

  // Catches: a stop chosen with no position opening an empty dialog, sending a request or switching the ticket's type; only a rendered ticket shows what the choice does.
  it('with no position on the market, a stop says what it closes and that there is none yet; the ticket keeps its type and nothing is sent', async () => {
    render();
    await pick('Stop market');
    const line = host.querySelector('[data-testid="venue-exit-type-needs-position"]');
    expect(line?.textContent).toBe(
      'Stop market closes a position you hold on BTC-PERP, and you hold none. Open one with Market or Limit, then choose Stop market again.',
    );
    expect(dialog()).toBeNull();
    expect(chosenType()).toBe('limit');
    expect(createProtection).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a ticket exit choice arming the wrong kind, side or prices for the held position (a limit dropped, a buy for a long); the request is assembled across the ticket and dialog, which no type ties to the choice.
  it("with a long held, a take profit limit opens the position's exit orders on that kind and arms it as a reduce-only sell at the typed trigger and limit", async () => {
    mockState.positions = [LONG];
    createProtection.mockResolvedValue({ ok: false, message: 'TEST: refused after the request was read', code: 'trade.venue.refused' });
    render();
    await pick('Take profit limit');
    const opened = dialog()!;
    expect(opened).not.toBeNull();
    expect(button(opened, 'Take profit limit').getAttribute('aria-pressed')).toBe('true');
    type(opened.querySelector<HTMLInputElement>('input[aria-label="Trigger price"]')!, '95000');
    type(opened.querySelector<HTMLInputElement>('input[aria-label="Limit price"]')!, '94900');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await act(async () => button(opened, 'Arm exit order').click());
    await pass(10);
    expect(createProtection).not.toHaveBeenCalled();
    await pass(700);
    await act(async () => button(document, 'Confirm take profit limit').click());
    await pass(10);
    expect(createProtection).toHaveBeenCalledTimes(1);
    expect(createProtection.mock.calls[0]![0]).toMatchObject({
      symbol: 'BTC-PERP',
      kind: 'take_profit_limit',
      side: 'sell',
      quantity: '0.01',
      triggerPrice: '95000',
      limitPrice: '94900',
      triggerSource: 'mark',
    });
  });

  // Catches: a trailing stop from the ticket shown as resting on the venue, which judges none; where it runs is worked out at render from the market's trigger sources.
  it('with a long held, a trailing stop opens on that kind and says it runs on our engine, not the venue', async () => {
    mockState.positions = [LONG];
    render();
    await pick('Trailing stop');
    expect(button(dialog()!, 'Trailing stop').getAttribute('aria-pressed')).toBe('true');
    expect(dialog()!.querySelector('[data-testid="protection-where"]')?.getAttribute('data-where')).toBe('engine');
  });
});
