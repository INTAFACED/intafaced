// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { askDesk, deskAskWaiting, takeDeskAsk, type DeskAsk } from '../../../../shared/desk-ask';
import { savePreferences } from '../../../../shared/preferences';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import type { DeskKeys as DeskKeyBindings } from '@intafaced/contracts/desk-settings-preferences';
import type { VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import type { RunAction } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { slippageLimit } from '../desk/venue-desk';
import { readOrder } from '../futures/asked-order';
import { ticketFigures } from '../futures/ticket-figures';
import { ticketField } from '../futures/ticket.test-util';
import { VenueFuturesDesk, type DeskParts } from '../futures/VenueFuturesDesk';
import { useAlertFormAsked, type AlertDialogState } from './alerts-open';
import { DeskAsks } from './DeskAsks';
import { useTradingKeys } from './trading-keys';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-22T00:00:00.000Z';
const OWNER = '0x1111111111111111111111111111111111111111';
const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
  closeSlippageBps: 50,
  cancelsPerAction: 20,
};
const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['cross', 'isolated'],
  maxLeverageBps: 100_000,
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
  mark: { known: true, value: '60000' },
  funding: { known: false },
  triggerSources: ['mark'],
};
let LONG: VenuePosition;
let ORDERS: VenueOrder[];
beforeAll(async () => {
  const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const long = recorded.positions.find((one) => one.side === 'long');
  const [resting] = recorded.orders;
  if (!long || !resting) throw new Error('the recording holds no long or no resting order after its fifth action');
  LONG = { ...long, symbol: 'BTC-PERP', size: '0.25', markPrice: '60000' };
  const buy = { ...resting, symbol: 'BTC-PERP', side: 'buy' as const, status: 'open' as const, remaining: '0.1', reduceOnly: false };
  ORDERS = ['58000', '57000'].map((price, at) => ({ ...buy, trigger: null, price, venueClientOrderId: `0x0${at + 1}` }));
  await import('../futures/position-asked');
});

const venue = { market: BTC, positions: [] as VenuePosition[], orders: [] as VenueOrder[], status: STATUS };
const listed = <T,>(value: T) => ({ asOf: ASOF, value });
const preview = vi.fn();
const createProtection = vi.fn();
const submit = vi.fn();
const sign = vi.fn();
const run = vi.fn<RunAction>();
const alertForm = vi.fn<(state: AlertDialogState) => void>();
const quote = { symbol: 'BTC-PERP', bid: '59990', ask: '60000' };
const api = {
  preview,
  createProtection,
  submit,
  bestPrices: async () => ({
    ok: true,
    data: { asOf: ASOF, value: quote, slippageCapBps: { known: true, value: '50' } },
  }),
  markets: async () => ({ ok: true, data: listed([venue.market]) }),
  positions: async () => ({ ok: true, data: listed(venue.positions) }),
  openOrders: async () => ({ ok: true, data: listed(venue.orders) }),
  orderByClientId: async () => ({ ok: true, data: listed(null) }),
  protections: async () => ({ ok: true, data: { protections: [] } }),
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(ASOF) });
  sessionStorage.clear();
  Object.assign(venue, { market: BTC, positions: [LONG], orders: ORDERS, status: STATUS });
  for (const sent of [run, submit, createProtection, sign, alertForm]) sent.mockReset();
  preview.mockReset().mockResolvedValue({
    ok: true,
    data: listed({
      symbol: 'BTC-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: '600' },
      role: 'taker',
      venueFee: { known: true, value: { asset: 'USDC', amount: '1.8' } },
      builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
      perpetual: {
        leverageBps: 100_000,
        marginMode: 'cross',
        initialMargin: { known: true, value: '600' },
        liquidationPrice: { known: false },
      },
    }),
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  desk();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const held = <T,>(value: T) => ({ data: value, failure: null, reload: () => undefined });
function AlertForm() {
  useAlertFormAsked(alertForm);
  return null;
}
const plain = (code: string) => ({ code, shift: false, alt: false });
const BOUND: DeskKeyBindings = { bound: { closePosition: plain('KeyX'), cancelOrders: plain('KeyC') } };
function Keys({ parts, bound }: { parts: DeskParts; bound: DeskKeyBindings | undefined }) {
  useTradingKeys(parts.keys, bound);
  return null;
}
function desk(bound?: DeskKeyBindings, owner: string | null = OWNER) {
  act(() =>
    root.render(
      <TestVenueProvider
        owner={owner}
        wallet={{ sign }}
        risk
        resource
        api={api}
        actions={{ run, resend: vi.fn() }}
        account={{
          balances: held(listed([])),
          positions: held(listed(venue.positions)),
          openOrders: held(listed(venue.orders)),
          fills: held(listed([])),
        }}
        read={(_load: unknown, key: string) => {
          if (key === 'venue-markets') return held(listed([venue.market]));
          if (key === 'venue-gated-list')
            return held(listed([{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }]));
          if (key.startsWith('best:')) return held({ ...listed(quote), slippageCapBps: { known: true, value: '50' } });
          if (key.startsWith('protection-agent:')) return held({ owner: OWNER, agentAddress: null, approved: true, validUntil: null });
          if (key.startsWith('protections:')) return held({ protections: [] });
          return held(null);
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: owner === null ? 'u1' : null }}>
          <AlertForm />
          <VenueFuturesDesk
            mode={{ mode: 'on', status: venue.status, reload: vi.fn() }}
            symbol="BTC-PERP"
            frame={(parts) => (
              <>
                <DeskAsks parts={parts} />
                <Keys parts={parts} bound={bound} />
                {parts.ticket}
              </>
            )}
          />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

// Catches: a price or size typed after ⌘K filled the ticket put back to what was asked once the wallet connects, or its review opened twice.
it('fills the ticket once from an order asked for before the wallet connects, and a close waits for it', () => {
  const filled = vi.fn();
  const reviewTicket = vi.fn();
  const parts = (owner: string | null) =>
    ({ owner, perps: [BTC], market: BTC, status: STATUS, toTicketOn: () => filled, reviewTicket }) as Partial<DeskParts> as DeskParts;
  const show = (owner: string | null) =>
    act(() =>
      root.render(
        <TestVenueProvider owner={owner} api={api} actions={{ run, resend: vi.fn() }} read={() => held(null)}>
          <DeskAsks parts={parts(owner)} />
        </TestVenueProvider>,
      ),
    );
  show(null);
  act(() => void askDesk({ kind: 'order', symbol: 'BTC-PERP', side: 'buy', size: '0.1', price: '58000' }));
  expect(filled).toHaveBeenCalledTimes(1);
  expect(reviewTicket).not.toHaveBeenCalled();
  show(OWNER);
  show(OWNER);
  expect(filled).toHaveBeenCalledTimes(1);
  expect(reviewTicket).toHaveBeenCalledTimes(1);
  show(null);
  act(() => void askDesk(CLOSE));
  expect(deskAskWaiting()).toEqual(CLOSE);
  act(() => void takeDeskAsk());
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function ask(asked: DeskAsk) {
  await act(async () => void askDesk(asked));
  await act(async () => vi.dynamicImportSettled());
  await pass(10);
}
const open = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const line = (testId: string, name: string) =>
  open(testId)?.querySelector<HTMLElement>(`[data-line="${name}"]`)?.getAttribute('data-value') ?? null;
const changed = () => open('send-review-changed') !== null;
const key = (testId: string, name: string) =>
  [...open(testId)!.closest('dialog')!.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
async function press(testId: string, name: string) {
  await pass(700);
  await act(async () => key(testId, name).click());
  await pass(10);
}
const sent = () => [run, submit, createProtection, sign].map((one) => one.mock.calls.length);
const NOTHING = [0, 0, 0, 0];

const CLOSE: DeskAsk = { kind: 'close', symbol: 'BTC-PERP', side: 'long', percent: 100 };
const HALF: DeskAsk = { ...CLOSE, percent: 50 };
const STOP: DeskAsk = { kind: 'stop', symbol: 'BTC-PERP', side: 'long', price: '55000' };
const CANCEL: DeskAsk = { kind: 'cancel', name: 'BTC', ids: ['0x01', '0x02'] };

describe('what ⌘K hands to the desk opens the desk’s own review, filled in', () => {
  // Catches: a sentence that reaches the venue, or signs anything, before the person confirms the review it opened.
  it.each<[string, DeskAsk, string]>([
    ['a buy at a price', { kind: 'order', symbol: 'BTC-PERP', side: 'buy', size: '0.1', price: '58000' }, 'venue-review'],
    ['a sale at market', { kind: 'order', symbol: 'BTC-PERP', side: 'sell', size: '0.1' }, 'venue-review'],
    ['a buy in dollars', { kind: 'order', symbol: 'BTC-PERP', side: 'buy', value: '6000' }, 'venue-review'],
    ['a close', CLOSE, 'venue-close-review'],
    ['a close of half', HALF, 'venue-close-review'],
    ['a stop', STOP, 'protect-arm-review'],
    ['a cancel', CANCEL, 'venue-cancel-ask'],
  ])('%s waits in its review, and nothing is sent or signed however long it stays open', async (_name, asked, review) => {
    await ask(asked);
    expect(open(review)).not.toBeNull();
    await pass(5_000);
    expect(open(review)).not.toBeNull();
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: a field left from an earlier order, such as reduce-only or a stop, riding along with the one that was typed in ⌘K.
  it('fills the whole ticket from the sentence and keeps nothing typed before it', async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      set.call(ticketField('Stop loss (optional)'), '50000');
      ticketField('Stop loss (optional)').dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => open('venue-ticket')!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await ask({ kind: 'order', symbol: 'BTC-PERP', side: 'buy', size: '0.1', price: '58000' });
    expect(preview.mock.calls.at(-1)![1]).toMatchObject({ side: 'buy', type: 'limit', amount: '0.1', price: '58000', reduceOnly: false });
    expect(open('venue-review')!.querySelector('[data-line="stop_loss"]')).toBeNull();
    expect(ticketField('Stop loss (optional)').value).toBe('');
  });

  // Catches: an order asked for before the wallet connects that never opens its review, or opens it without the price typed since; the hand-over runs through three parts that each pass alone.
  it.each<[string, DeskAsk, object]>([
    ['coins', { kind: 'order', symbol: 'BTC-PERP', side: 'buy', size: '0.1', price: '58000' }, { amount: '0.1' }],
    ['dollars', { kind: 'order', symbol: 'BTC-PERP', side: 'buy', value: '5900', price: '58000' }, { amount: '0.1' }],
  ])('an order in %s asked for before the wallet connects opens one review, with the price typed since', async (_name, asked, size) => {
    desk(undefined, null);
    await ask(asked);
    expect(open('venue-review')).toBeNull();
    const price = document.querySelector<HTMLInputElement>('[data-testid="venue-ticket-preview"] input[aria-label="Price"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(price, '59000');
      price.dispatchEvent(new Event('input', { bubbles: true }));
    });
    desk();
    await pass(10);
    expect(open('venue-review')).not.toBeNull();
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'buy', type: 'limit', price: '59000', ...size });
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: the box promising one size, stop or target and the ticket sending another, or an exit lost on the way; both are valid orders.
  it.each([
    ['with the wallet connected', OWNER],
    ['before the wallet connects', null],
  ])('a whole order opens one review with the size, stop and target the box showed, %s', async (_name, owner) => {
    venue.status = { ...STATUS, builder: { address: '0x7e57000000000000000000000000000000000b1d', feeBps: '1' } };
    venue.positions = [];
    desk(undefined, owner);
    const bound = (side: 'buy' | 'sell') => slippageLimit(side, quote, '50', BTC.tickSize);
    const read = readOrder(
      {
        side: 'buy',
        amount: null,
        limit: null,
        risk: { in: 'dollars', amount: '200' },
        stop: { in: 'price', price: '59000' },
        target: { in: 'r', times: '2' },
      },
      {
        market: BTC,
        quotes: quote,
        bound: { buy: bound('buy'), sell: bound('sell') },
        equity: null,
        leverage: null,
        leverageNow: null,
        connected: true,
        stops: { held: 'none', reads: { orders: [], protections: [] } },
        figures: ticketFigures({
          market: BTC,
          quotes: quote,
          builderFeeBps: '1',
          feeUnread: false,
          held: undefined,
          inUse: undefined,
          crossAvailable: null,
          free: null,
          reduceOnly: false,
        }),
      },
    );
    if (!read.ok) throw new Error(read.refused.why);
    await ask(read.order.ask);
    if (owner === null) {
      expect(open('venue-review')).toBeNull();
      desk();
      await pass(10);
    }
    const shown = open('venue-review')!.closest('dialog')!;
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'buy', type: 'market', amount: read.order.size, reduceOnly: false });
    expect(shown.querySelector('[data-line="stop_loss"]')?.getAttribute('data-price')).toBe('59000');
    expect(shown.querySelector('[data-line="take_profit"]')?.getAttribute('data-price')).toBe(read.order.target?.price);
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: half of a position worked out by the search box from an old reading instead of by the close review.
  it('closes the share asked for, and can only shrink the position', async () => {
    await ask(HALF);
    expect(line('venue-close-review', 'close-size')).toBe('0.125');
    expect(preview.mock.calls.at(-1)![1]).toMatchObject({ side: 'sell', amount: '0.125', reduceOnly: true });
  });

  // Catches: a stop from ⌘K ending in “not offered here” on a venue that holds no stops itself, though our engine can keep it.
  it.each<[string, 'venue' | 'engine', ('mark' | 'last')[]]>([
    ['the venue', 'venue', ['mark']],
    ['our engine', 'engine', []],
  ])('a stop that %s keeps opens its review for the whole position', async (_name, rests, triggerSources) => {
    venue.market = { ...BTC, triggerSources };
    desk();
    await ask(STOP);
    expect(line('protect-arm-review', 'trigger')).toBe('55000');
    expect(line('protect-arm-review', 'order')).toBe('0.25');
    expect(line('protect-arm-review', 'rests')).toBe(rests);
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: an alert set from a sentence without its form, or its price and direction lost on the way there.
  it('opens the alert form with the price and the way it has to cross, and sets no alert', async () => {
    await ask({ kind: 'alert', symbol: 'BTC-PERP', price: '65000', crosses: 'above' });
    expect(alertForm).toHaveBeenCalledExactlyOnceWith({
      mode: 'create',
      symbol: 'BTC-PERP',
      price: '65000',
      condition: 'greater_than',
    });
    expect(sent()).toEqual(NOTHING);
  });
});

describe('what changed while a review from ⌘K was open is caught before anything is sent', () => {
  // Catches: a market order confirmed on a price that was read long ago.
  it('a market order whose price is too old sends nothing', async () => {
    await ask({ kind: 'order', symbol: 'BTC-PERP', side: 'buy', size: '0.1' });
    await pass(14_000);
    expect(key('venue-review', 'Add to long').disabled).toBe(false);
    await pass(2_000);
    expect(open('venue-review')!.closest('dialog')!.textContent).toContain('The price is out of date');
    expect(key('venue-review', 'Add to long').disabled).toBe(true);
    await press('venue-review', 'Add to long');
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: a close confirmed for more than is still held, after part of the position was sold elsewhere.
  it.each([
    ['a close', CLOSE, '0.1'],
    ['a close of half', HALF, '0.05'],
  ])('%s is shown again with the new size when the position shrank', async (_name, asked, size) => {
    await ask(asked);
    venue.positions = [{ ...LONG, size: '0.1' }];
    await press('venue-close-review', 'Confirm close');
    expect(sent()).toEqual(NOTHING);
    expect(changed()).toBe(true);
    expect(line('venue-close-review', 'close-size')).toBe(size);
  });

  // Catches: a close sent for a position that a stop or another device already closed.
  it('a close of a position that is gone says so', async () => {
    await ask(CLOSE);
    venue.positions = [];
    await press('venue-close-review', 'Confirm close');
    expect(sent()).toEqual(NOTHING);
    expect(open('send-review-problem')?.textContent).toBeTruthy();
  });

  // Catches: a stop placed for the size held when the sentence was typed, larger than what is held now.
  it('a stop is shown again when the position it protects changed', async () => {
    await ask(STOP);
    expect(line('protect-arm-review', 'trigger')).toBe('55000');
    venue.positions = [{ ...LONG, size: '0.1' }];
    await press('protect-arm-review', 'Confirm stop loss');
    expect(sent()).toEqual(NOTHING);
    expect(changed()).toBe(true);
    expect(line('protect-arm-review', 'position')).toBe('0.1');
  });

  // Catches: an order cancelled at a price or size other than the one the review named.
  it.each([
    ['price', { price: '58500' }, 'at 58,500'],
    ['size', { remaining: '0.04' }, '0.04 BTC'],
  ])('a cancel is shown again when the %s of an order changed', async (_name, moved, shown) => {
    await ask(CANCEL);
    venue.orders = [{ ...venue.orders[0]!, ...moved }, venue.orders[1]!];
    await press('venue-cancel-ask', 'Cancel 2 orders');
    expect(sent()).toEqual(NOTHING);
    expect(changed()).toBe(true);
    expect(open('venue-cancel-asked')?.textContent).toContain(shown);
  });
});

describe('a key set to close the position or cancel the market’s orders opens the one review, and sends nothing', () => {
  const pressed = async (code: string) => {
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true })));
    await act(async () => vi.dynamicImportSettled());
    await pass(10);
  };
  afterEach(() => savePreferences({ deskKeys: true }));

  // Catches: a close key that sends, or closes less than all; the key's action is a plain callback, so types accept either.
  it('closes the whole position held, in its close review', async () => {
    desk(BOUND);
    await pressed('KeyX');
    expect(line('venue-close-review', 'close-size')).toBe('0.25');
    expect(preview.mock.calls.at(-1)![1]).toMatchObject({ symbol: 'BTC-PERP', side: 'sell', amount: '0.25', reduceOnly: true });
    await pass(5_000);
    expect(open('venue-close-review')).not.toBeNull();
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: the cancel key taking another market's order along, or hiding which orders go; an order's market is only a string.
  it('names every order on that market and no other', async () => {
    venue.orders = [...ORDERS, { ...ORDERS[0]!, symbol: 'ETH-PERP', price: '2500', venueClientOrderId: '0x09' }];
    desk(BOUND);
    await pressed('KeyC');
    expect(open('venue-cancel-ask')).not.toBeNull();
    const named = [...open('venue-cancel-asked')!.querySelectorAll('li')].map((one) => one.textContent);
    expect(named).toHaveLength(2);
    expect(named.join()).toContain('58,000');
    expect(named.join()).toContain('57,000');
    expect(key('venue-cancel-ask', 'Cancel 2 orders').disabled).toBe(true);
    await pass(5_000);
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: a close key on a market with no position opening an empty review or doing nothing with no word why.
  it('says there is nothing to close when no position is open', async () => {
    venue.positions = [];
    desk(BOUND);
    await pressed('KeyX');
    expect(open('venue-close-review')).toBeNull();
    expect(open('venue-position-asked')?.textContent).toContain('You have no open position on');
    expect(sent()).toEqual(NOTHING);
  });

  // Catches: the two new keys answering before anyone set them, or while the desk keys are switched off.
  it.each<[string, DeskKeyBindings | undefined, boolean]>([
    ['unset', undefined, true],
    ['set, with the desk keys off', BOUND, false],
  ])('does nothing while %s', async (_name, bound, deskKeys) => {
    savePreferences({ deskKeys });
    desk(bound);
    for (const code of ['KeyX', 'KeyC']) await pressed(code);
    expect(document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]')).toBeNull();
    expect(sent()).toEqual(NOTHING);
  });
});
