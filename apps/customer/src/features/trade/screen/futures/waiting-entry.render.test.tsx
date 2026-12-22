// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseType, chosenType, ticketField } from './ticket.test-util';
import { venueClientOrderId } from '@intafaced/venue-contracts';
import type { OrderIntent, VenueMarket, VenueUp } from '../../venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { TicketDefaultsProvider, withTicketDefaults } from '../perps/ticket-defaults';
import { blankDraft, writeDraft } from './ticket-draft';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { ASOF, desk, preview, run, routePreview } = vi.hoisted(() => ({
  ASOF: '2026-11-25T00:00:00Z',
  desk: { mark: '90000', fresh: '90000' },
  preview: vi.fn(),
  run: vi.fn(),
  routePreview: vi.fn(),
}));

const emptyRead = { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };
const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: true,
  entersOnTrigger: true,
};
const market = (mark: string): VenueMarket => ({
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC', 'ALO'],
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
  mark: { known: true, value: mark },
  funding: { known: false },
  triggerSources: ['mark'],
});
const best = (symbol: string) => ({
  asOf: ASOF,
  value: { symbol, bid: '89990', ask: '90000' },
  slippageCapBps: { known: true, value: '50' },
});

let host: HTMLDivElement;
let root: Root;
let defaults = {};
let total = '0';
const OWNER = '0x1111111111111111111111111111111111111111';

beforeEach(() => {
  vi.setSystemTime(new Date(ASOF));
  sessionStorage.clear();
  desk.mark = desk.fresh = '90000';
  defaults = {};
  total = '0';
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  routePreview.mockReset();
  preview.mockReset().mockResolvedValue({
    ok: true,
    data: {
      asOf: ASOF,
      value: {
        symbol: 'BTC-PERP',
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '7338.35' },
        role: 'taker',
        venueFee: { known: true, value: { asset: 'USDC', amount: '21.95' } },
        builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
        atTrigger: { holds: { known: false } },
        perpetual: {
          leverageBps: 100000,
          marginMode: 'isolated',
          initialMargin: { known: true, value: '7316.4' },
          liquidationPrice: { known: true, value: '82800' },
        },
      },
    },
  });
  run.mockReset().mockImplementation(async (intent: OrderIntent) => ({
    kind: 'outcome',
    clientOrderId: venueClientOrderId(STATUS.venue.id, intent.clientOrderKey),
    outcome: {
      definite: true,
      accepted: true,
      order: { status: 'open', filled: '0', reduceOnly: false, origin: 'user', trigger: { ...intent.trigger, state: 'waiting' } },
    },
  }));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

function render(status: VenueUp = STATUS) {
  act(() =>
    root.render(
      <TestVenueProvider
        owner={OWNER}
        risk
        resource
        wallet={{ sign: vi.fn() }}
        account={{
          balances: { ...emptyRead, data: { asOf: ASOF, value: [{ asset: 'USDC-PERP', total, free: total, locked: '0' }] } },
          positions: emptyRead,
          openOrders: emptyRead,
          fills: emptyRead,
        }}
        actions={{ run, resend: vi.fn() }}
        api={{
          preview,
          routePreview,
          bestPrices: async (symbol: string) => ({ ok: true, data: best(symbol) }),
          markets: async () => ({ ok: true, data: { asOf: ASOF, value: [market(desk.fresh)] } }),
        }}
        read={(_fn: unknown, key: string) => {
          const data =
            key === 'venue-markets'
              ? { asOf: ASOF, value: [market(desk.mark)] }
              : key === 'venue-gated-list'
                ? { asOf: ASOF, value: [{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }] }
                : key.startsWith('best:')
                  ? best(key.slice('best:'.length))
                  : null;
          return { data, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <TicketDefaultsProvider value={{ record: { status: 'signed-out', value: defaults }, change: vi.fn() }}>
            <VenueFuturesDesk mode={{ mode: 'on', status, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
          </TicketDefaultsProvider>
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

const shown = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const line = (name: string) => document.querySelector(`[data-line="${name}"]`)?.textContent;
const key = (scope: HTMLElement, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
const press = (button: HTMLButtonElement) => act(async () => button.click());

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function ask(kind: 'Breakout entry' | 'Touch entry', trigger: string) {
  render();
  await chooseType(kind);
  type(ticketField('Size (BTC)'), '0.8');
  type(ticketField('Trigger price'), trigger);
}

describe('the ticket enters on a breakout or a touch', () => {
  // Catches: a breakout that leaves as an order for now, or without the worst price the trader read; every part has the right type,
  // and only pressing the ticket through shows what one Confirm signs.
  it('one review says when and what, and one Confirm signs that one order and nothing with it', async () => {
    await ask('Breakout entry', '91000');
    expect(ticketField('Stop loss (optional)')).toBeNull();
    await press(key(shown('venue-ticket')!, 'Review long'));
    expect(line('entry-when')).toBe('The mark price rises to 91,000 USDC');
    expect(line('entry-then')).toBe('Buys 0.8 BTC at market, at most at 91,455 USDC');
    expect(line('entry-until')).toBe('Waits on the venue until you cancel it. The venue doesn’t say if it sets margin aside before then');
    expect(line('entry-estimates')).toContain('assume a fill at 91,455 USDC');
    expect(run).not.toHaveBeenCalled();
    expect(routePreview).not.toHaveBeenCalled();
    await press(key(shown('venue-review')!, 'Open long'));
    expect(run.mock.calls.map(([intent]) => intent)).toEqual([
      expect.objectContaining({
        kind: 'place_order',
        side: 'buy',
        type: 'market',
        amount: '0.8',
        price: '91455',
        timeInForce: 'IOC',
        reduceOnly: false,
        trigger: { price: '91000', source: 'mark', role: 'stop_loss' },
      }),
    ]);
    expect(shown('venue-review')!.textContent).toContain(
      'Breakout entry waiting on the venue. It opens nothing until the mark price reaches 91,000.',
    );
  });

  // Catches: a saved default size going out with a breakout, or with an order that only closes, without standing in the size box first; the order is valid either way, so neither the types nor the venue refuse it.
  it('a default size is read in the ticket before a breakout’s review, and never fills an order that only closes', async () => {
    total = '20000';
    defaults = withTicketDefaults({}, 'perpetual', { on: '', type: 'market', size: { unit: 'base', amount: '0.8' } });
    render();
    await chooseType('Breakout entry');
    type(ticketField('Trigger price'), '91000');
    expect([chosenType(), ticketField('Size (BTC)').value]).toEqual(['breakout', '0.8']);
    expect(shown('perps-ticket-size-says')!.textContent).toMatch(/^Your default/);
    await press(key(shown('venue-ticket')!, 'Review long'));
    expect(line('entry-then')).toBe('Buys 0.8 BTC at market, at most at 91,455 USDC');
    expect(run).not.toHaveBeenCalled();
    act(() => root.unmount());
    root = createRoot(host);
    writeDraft(OWNER, 'hyperliquid:BTC-PERP', { ...blankDraft('limit', 'USDC'), reduceOnly: true });
    render();
    expect(ticketField('Size (BTC)').value).toBe('');
  });

  // Catches: an entry on the wrong side of the price reaching a review, where one Confirm would buy at once; the fresh mark can differ
  // from the one on screen, so each is checked.
  it('the wrong side is refused before any review, with the right kind one press away', async () => {
    await ask('Breakout entry', '89000');
    expect(shown('venue-ticket-fault-trigger')!.textContent).toBe(
      'The mark price is 90,000, already at or above 89,000, so this would buy at once. A breakout buy waits above the price.',
    );
    await press(key(shown('venue-ticket')!, 'Review long'));
    expect([shown('venue-review'), preview.mock.calls.length]).toEqual([null, 0]);
    await press(key(shown('venue-ticket')!, 'Use a touch entry'));
    expect(chosenType()).toBe('touch');
    expect(shown('venue-ticket-fault-trigger')).toBeNull();
    desk.fresh = '88990';
    await press(key(shown('venue-ticket')!, 'Review long'));
    expect(shown('venue-ticket')!.textContent).toContain('The mark price is 88,990, already at or below 89,000');
    expect(shown('venue-review')).toBeNull();
    desk.fresh = '90000';
    await press(key(shown('venue-waiting-entry')!, 'Limit'));
    await press(key(shown('venue-ticket')!, 'Review long'));
    expect(preview.mock.calls[0]![1]).toMatchObject({
      type: 'limit',
      price: '89000',
      timeInForce: 'GTC',
      trigger: { price: '89000', source: 'mark', role: 'take_profit' },
    });
  });

  // Catches: Confirm sending an order the price has already passed while the review was open: it would fill at once, not wait.
  it('Confirm stops when the price reaches the trigger during the review', async () => {
    await ask('Breakout entry', '91000');
    await press(key(shown('venue-ticket')!, 'Review long'));
    desk.mark = '91000';
    render();
    const confirm = key(shown('venue-review')!, 'Open long');
    expect(confirm.disabled).toBe(true);
    expect(shown('venue-review')!.textContent).toContain('The mark price is 91,000, already at or above 91,000');
  });

  // Catches: a new app offering what an older service, or a venue without it, would refuse after the trader signed; the field is simply missing there.
  it('a venue that can’t hold one says so, and the ticket stays as it was', async () => {
    const { entersOnTrigger: _none, ...older } = STATUS;
    render(older);
    const before = chosenType();
    await act(async () => shown('venue-order-types')!.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.startsWith('Breakout entry'))!;
    expect(option.getAttribute('aria-description')).toBe('Breakout entry: not offered by this venue');
    await act(async () => option.click());
    expect(shown('venue-ticket')!.textContent).toContain('Breakout entry: not offered by this venue (TEST Venue).');
    expect([chosenType(), shown('venue-waiting-entry')]).toEqual([before, null]);
  });
});
