// @vitest-environment happy-dom
import { act, createRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDefaultPoller } from '../../../../data/poll';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import { DeskSigningContext, type VenueAccount } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { venueStatusSchema, type SpotConditionalRequest, type VenueMarket } from '../../venue-api';
import { NO_STANDING, type StandingOrder } from '../perps/ticket-defaults';
import { SpotTicket, type SpotTicketState } from './SpotTicket';
import type { AtOnce, TicketHandle, TicketPick } from './VenueSideForm';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const AS_OF = '2026-12-04T00:00:00.000Z';
const STATUS = venueStatusSchema.parse({
  enabled: true,
  available: true,
  venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'partner-sandbox' },
  test: true,
  chainId: 421614,
  deposit: null,
  builder: null,
  cancelsPerAction: 1,
  tradesSignedBy: 'owner_wallet',
});
if (!STATUS.enabled || !STATUS.available) throw new Error('the TEST status is an enabled venue');
const status = STATUS;
const LEG = {
  role: 'take_profit',
  side: 'sell',
  liquidity: 'maker',
  price: '6',
  quantity: '3',
  venueFeeBps: '4',
  builderFeeBps: '0',
  estimatedFee: '0.01',
  feeAsset: 'USDC',
};

const preview = vi.fn();
const reviewSpotOrder = vi.fn();
const createSpotOrder = vi.fn();
const submit = vi.fn();
const sign = vi.fn();
const run = vi.fn();
const handles = { buy: createRef<TicketHandle>(), sell: createRef<TicketHandle>() };

const none = { data: null, failure: null, reload: () => undefined } as const;
const nothingRead: VenueAccount = {
  balances: none,
  openOrders: none,
  fills: none,
  positions: none,
  approval: none,
  reload: () => undefined,
};

let account = nothingRead;
let market: VenueMarket;
beforeAll(async () => {
  const recorded = await recordedVenueAccount('J-cex-spot-01-hl-venue');
  const cash = recorded.balances.find((row) => row.asset === 'USDC')!;
  const value = [
    { ...cash, free: '100' },
    { ...cash, asset: 'PURR', free: '10.7' },
  ];
  account = { ...nothingRead, balances: { ...none, data: { venueId: 'test-hl', asOf: AS_OF, value } } };
  market = {
    ...recorded.markets.find((m) => m.symbol === 'PURR-USDC')!,
    lotSize: '1',
    tickSize: '0.01',
    minOrderNotional: '10',
    orderTypes: ['limit', 'market'],
    timeInForce: ['GTC', 'IOC', 'ALO'],
  };
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setDefaultPoller(null);
  sessionStorage.clear();
  for (const call of [preview, reviewSpotOrder, createSpotOrder, submit, sign, run]) call.mockReset();
  preview.mockImplementation(async (_owner: string, intent: { symbol: string }) => ({
    ok: true,
    data: {
      asOf: AS_OF,
      value: {
        symbol: intent.symbol,
        kind: 'spot',
        lock: { amount: '15', asset: 'USDC' },
        role: 'taker',
        venueFee: { known: false },
        builderFee: { known: false },
        builderFeeBps: null,
      },
    },
  }));
  reviewSpotOrder.mockResolvedValue({ ok: true, data: { legs: [LEG] } });
  createSpotOrder.mockResolvedValue({
    ok: true,
    data: {
      restsOn: 'engine',
      reused: false,
      conditional: { id: 'TEST-1' },
      entry: {
        actionKey: 'spot-cond:k:entry',
        prepared: {
          digest: `0x${'cd'.repeat(32)}`,
          typedData: { domain: {}, types: {}, primaryType: 'Agent', message: {} },
          signer: { role: 'owner', address: OWNER },
          venueClientOrderId: '0x01',
          nonce: 1,
        },
      },
    },
  });
  sign.mockResolvedValue({ status: 'signed', signature: '0xsig' });
  submit.mockResolvedValue({ ok: true, data: { outcome: { definite: true, accepted: true, order: { status: 'open' } } } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

interface Shown {
  bid?: string | null;
  ask?: string | null;
  worst?: string;
  tif?: 'GTC' | 'GTD';
  reads?: VenueAccount;
  standing?: StandingOrder;
}

function Ticket({ bid = '4.99', ask = '5', worst = '5.05', tif = 'GTC', reads = account, standing = NO_STANDING }: Shown) {
  const [state, setState] = useState<SpotTicketState>({ side: 'buy', type: 'limit', conditional: null });
  return (
    <SpotTicket
      desktop
      market={market}
      status={status}
      owner={OWNER}
      state={state}
      onState={(change) => setState((now) => ({ ...now, ...change }))}
      offered={['limit', 'market']}
      marketOff={null}
      free={{ buy: '100', sell: '10.7' }}
      defaults={{ tif, setTif: () => undefined, sizeUnit: 'base' }}
      standing={standing}
      onTyped={() => undefined}
      worstOf={() => worst}
      handles={handles}
      maintenance={null}
      facts={{
        protectionBps: '100',
        access: 'verified',
        account: reads,
        bid,
        ask,
        capSet: true,
        run,
        onPlaced: () => undefined,
        waiting: false,
        settledKeys: [],
        rates: null,
      }}
    />
  );
}

const show = (over: Shown = {}) =>
  act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: null, api: {} }}>
        <TestVenueProvider
          owner={OWNER}
          api={{ preview, reviewSpotOrder, createSpotOrder, submit }}
          read={() => none}
          wallet={{ status: 'connected', address: OWNER, guard: null, wallets: [], sign }}
        >
          <DeskSigningContext.Provider value={{ tradesSignedBy: 'owner_wallet', live: null }}>
            <Ticket {...over} />
          </DeskSigningContext.Provider>
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );

const input = (id: string) => host.querySelector<HTMLInputElement>(`input[data-testid="${id}"]`)!;
const buttons = (within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>('button')];
const button = (name: string, within?: ParentNode) => buttons(within).find((b) => b.textContent?.trim() === name)!;
const press = (key: HTMLButtonElement) => act(async () => key.click());
const type = (id: string, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(id), text);
    input(id).dispatchEvent(new Event('input', { bubbles: true }));
  });
const go = () => host.querySelector<HTMLButtonElement>('[data-lit-order-side]')!;
const goIsOff = () => go().disabled || go().getAttribute('aria-disabled') === 'true';
const review = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const previewed = () => preview.mock.calls.at(-1)?.[1] as { side: string; type: string; price: string; amount: string };

describe('the spot ticket on the desk', () => {
  // Catches: a type the venue refuses drawn crossed out again, or perpetual words in a ticket that has no margin.
  it('is one form with a side switch: only what the venue takes is drawn, with no leverage and no liquidation price', async () => {
    await show();
    expect(host.querySelectorAll('form')).toHaveLength(1);
    expect(host.querySelectorAll('[data-not-offered]')).toHaveLength(0);
    expect(host.textContent).not.toMatch(/not offered|leverage|liquidation|reduce only/i);
    const kinds = host.querySelector('[data-testid="venue-order-types"]')!;
    expect([...kinds.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(['Limit', 'Market']);
    await press(button('Sell', host.querySelector('[data-lit-part="sides"]')!));
    expect(host.querySelectorAll('form')).toHaveLength(1);
    expect(go().textContent).toBe('Sell PURR');
  });

  // Catches: a dead Buy key, or a press that says nothing when no size is typed yet.
  it('Buy takes a press with no size: it asks for one beside the box, puts the cursor there and opens nothing', async () => {
    await show();
    expect([go().textContent, go().disabled, goIsOff()]).toEqual(['Buy PURR', false, true]);
    await press(go());
    const asks = host.querySelector('[data-testid="spot-ticket-needs-amount"]')!;
    expect(asks.textContent).toBe('Enter an amount.');
    expect(document.activeElement).toBe(input('perps-ticket-size'));
    expect([review(), preview.mock.calls.length, run.mock.calls.length]).toEqual([null, 0, 0]);
    await type('perps-ticket-size', '3');
    expect(host.querySelector('[data-testid="spot-ticket-needs-amount"]')).toBeNull();
  });

  // Catches: a share of the dollars used to size a sell, or of the coins to size a buy; both are plain decimals.
  it('a share key takes the dollars on a buy and the coins on a sell, in whole steps', async () => {
    await show();
    await press(button('50%'));
    expect(input('perps-ticket-size').value).toBe('10');
    await vi.waitFor(() => expect(previewed()).toMatchObject({ side: 'buy', amount: '10' }));
    await press(button('Sell', host.querySelector('[data-lit-part="sides"]')!));
    expect(input('perps-ticket-size').value).toBe('5');
    await vi.waitFor(() => expect(previewed()).toMatchObject({ side: 'sell', amount: '5' }));
  });

  // Catches: the limit price moving with the book between typing a size and pressing Buy.
  it('the limit price follows the book until a size is typed, and holds from then until the ticket is cleared', async () => {
    await show({ ask: '5' });
    expect(input('spot-ticket-price').value).toBe('5');
    await show({ ask: '5.02' });
    expect(input('spot-ticket-price').value).toBe('5.02');
    await type('perps-ticket-size', '3');
    await show({ ask: '5.4' });
    expect(input('spot-ticket-price').value).toBe('5.02');
    await press(button('Clear'));
    expect(input('spot-ticket-price').value).toBe('5.4');
    expect(input('perps-ticket-size').value).toBe('');
  });

  // Catches: the book's price landing in the empty box a person is typing in, so 80 is sent as 8080.
  it('a price box entered while it was empty stays the person’s own; left empty, it follows the book again', async () => {
    await show({ bid: null, ask: null });
    expect(input('spot-ticket-price').value).toBe('');
    await act(async () => input('spot-ticket-price').focus());
    await show({ ask: '80' });
    expect(input('spot-ticket-price').value).toBe('');
    await act(async () => input('spot-ticket-price').blur());
    expect(input('spot-ticket-price').value).toBe('80');
  });

  // Catches: a default bigger than what is free cut down to fit, or checked with the venue before anyone pressed Buy.
  it('a default size sends nothing by itself, and one bigger than what is free is said and never made smaller', async () => {
    const dollars = (amount: string): Shown => ({ standing: { ...NO_STANDING, size: { unit: 'quote', amount } } });
    await show(dollars('50'));
    expect(input('perps-ticket-size').value).toBe('50');
    expect(host.querySelector('.pdt-size-says')!.textContent).toMatch(/^Your default/);
    expect(goIsOff()).toBe(false);
    expect(preview).not.toHaveBeenCalled();
    await press(go());
    await vi.waitFor(() => expect(review()).not.toBeNull());
    expect(previewed()).toMatchObject({ side: 'buy', amount: '10' });
    await press(button('Cancel', review()!));
    await show(dollars('500'));
    expect([input('perps-ticket-size').value, goIsOff()]).toEqual(['500', true]);
    expect(host.textContent).toContain('Not enough');
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a buy with exits sent as a plain order, or placed on the first press before its exits were shown.
  it('a buy with both exits opens one review naming them, and Confirm places all three as one', async () => {
    await show();
    await type('perps-ticket-size', '3');
    await type('venue-ticket-take_profit', '6');
    await type('venue-ticket-stop_loss', '4');
    await vi.waitFor(() => expect(goIsOff()).toBe(false));
    await press(go());
    await vi.waitFor(() => expect(review()).not.toBeNull());
    const exits = review()!.querySelector('[data-testid="venue-review-exits"]')!;
    expect([exits.getAttribute('data-take-profit'), exits.getAttribute('data-stop-loss')]).toEqual(['6', '4']);
    expect(createSpotOrder).not.toHaveBeenCalled();
    await press(button('Confirm buy', review()!));
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(createSpotOrder).toHaveBeenCalledTimes(1);
    const placed = createSpotOrder.mock.calls[0]![0] as SpotConditionalRequest;
    expect([placed.kind, placed.side, placed.quantity]).toEqual(['bracket', 'buy', '3']);
    expect([placed.entryPrice, placed.takeProfitPrice, placed.triggerPrice]).toEqual(['5', '6', '4']);
    expect(run).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="venue-ticket-outcome"]')?.getAttribute('data-outcome')).toBe('exits-waiting');
  });

  // Catches: Shift+B opening a review of the plain buy, so the exits a person typed are lost on the way to Confirm.
  it('a trading key keeps the exits already typed', async () => {
    await show();
    await type('perps-ticket-size', '3');
    await type('venue-ticket-take_profit', '6');
    await act(async () => handles.buy.current!.key('limit', '5', null));
    await vi.waitFor(() => expect(review()).not.toBeNull());
    expect(review()!.querySelector('[data-testid="venue-review-exits"]')?.getAttribute('data-take-profit')).toBe('6');
    expect(reviewSpotOrder.mock.calls.at(-1)![0]).toMatchObject({ kind: 'oto', closePrice: '6' });
  });

  // Catches: Buy left on while the stop a person typed cannot be placed, so they buy without it.
  it('a stop loss that cannot be placed is said, and holds the Buy key', async () => {
    await show();
    await type('perps-ticket-size', '3');
    await vi.waitFor(() => expect(goIsOff()).toBe(false));
    await type('venue-ticket-stop_loss', '4');
    expect(host.querySelector('[data-testid="spot-exit-problem-stop_loss"]')?.getAttribute('data-why')).toBe('needs_take_profit');
    expect(goIsOff()).toBe(true);
    await act(async () => handles.buy.current!.key('limit', '5', null));
    expect(review()).toBeNull();
  });
});

describe('a one-click pick in the spot ticket', () => {
  const click = (over: Partial<TicketPick> = {}, atOnce: Partial<AtOnce> = {}) =>
    act(
      async () =>
        void handles.buy.current!.pick({
          type: 'limit',
          price: '5',
          amount: '3',
          worst: null,
          atOnce: { oldPrice: false, stillOn: () => true, ...atOnce },
          ...over,
        }),
    );
  const checkSays = (over: object) =>
    preview.mockImplementation(async (_owner: string, intent: { symbol: string }) => ({
      ok: true,
      data: {
        asOf: AS_OF,
        value: {
          symbol: intent.symbol,
          kind: 'spot',
          lock: { amount: '15', asset: 'USDC' },
          role: 'taker',
          venueFee: { known: false },
          builderFee: { known: false },
          builderFeeBps: null,
          ...over,
        },
      },
    }));
  const placed = () => run.mock.calls.map(([order]) => (order as { clientOrderKey: string }).clientOrderKey);
  const onlyReviewed = async () => {
    await vi.waitFor(() => expect(review()).not.toBeNull());
    expect(run).not.toHaveBeenCalled();
  };

  // Catches: a take profit a person typed dropped by a click that sends the plain buy.
  it('a buy with exits opens the review that names them', async () => {
    await show();
    await type('perps-ticket-size', '3');
    await type('venue-ticket-take_profit', '6');
    await click();
    await onlyReviewed();
    expect(review()!.querySelector('[data-testid="venue-review-exits"]')?.getAttribute('data-take-profit')).toBe('6');
  });

  // Catches: a good-till-date order sent as one that never expires.
  it('a good-till-date order opens the review, and one with no date yet goes nowhere', async () => {
    await show({ tif: 'GTD' });
    await click();
    expect(review()).toBeNull();
    const when = host.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(when, '2099-01-01T00:00');
      when.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click();
    await onlyReviewed();
  });

  // Catches: a price that can move, or a fee nobody approved, going out with no review.
  it('a market order, and an order whose builder fee isn’t approved, open the review', async () => {
    await show();
    await click({ type: 'market', price: '', worst: '5.05' });
    await onlyReviewed();
    await press(button('Cancel', review()!));
    checkSays({ builderFeeBps: '5' });
    await click();
    await onlyReviewed();
  });

  // Catches: an order sent while the money behind it is short, or isn't known at all.
  it('a short balance is said and sends nothing; an unread one opens the review', async () => {
    checkSays({ lock: { amount: '1000', asset: 'USDC' } });
    await show();
    await click();
    expect(host.querySelector('[id="dk-reason-buy"]')?.textContent).toMatch(/1,?000/);
    expect(review()).toBeNull();
    expect(run).not.toHaveBeenCalled();
    checkSays({});
    await show({ reads: nothingRead });
    await click();
    await onlyReviewed();
  });

  // Catches: an order over the one-click cap lost, or sent again as a second order when the person confirms it.
  it('an order the server holds back from one-click opens the review, and Confirm sends that same order as a reviewed one', async () => {
    for (const code of ['trade.instant_over_cap', 'trade.instant_cap_unset', 'trade.instant_cap_invalid']) {
      run.mockReset();
      run.mockResolvedValueOnce({ kind: 'refused', code, message: 'TEST', beforeWallet: true });
      run.mockResolvedValue({ kind: 'rejected' });
      await show();
      await click();
      await vi.waitFor(() => expect(review()?.querySelector('[data-testid="venue-review-held-back"]')).toBeTruthy());
      expect(run.mock.calls[0]![1]).toEqual({ instant: true });
      await press(button('Confirm buy', review()!));
      await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
      expect(run.mock.calls[1]![1]).toEqual({ reviewedAt: AS_OF });
      expect(new Set(placed()).size).toBe(1);
    }
  });

  // Catches: a repeat after the wallet said no carrying a new order id, so both could reach the venue.
  it('the same click after the wallet said no carries the same order id; after an answer it is a new order', async () => {
    run.mockResolvedValueOnce({ kind: 'rejected' });
    run.mockResolvedValue({
      kind: 'outcome',
      outcome: { definite: true, accepted: true, order: null },
      reused: false,
      clientOrderId: null,
    });
    await show();
    await click();
    await click();
    await click();
    expect(run).toHaveBeenCalledTimes(3);
    const [first, second, third] = placed();
    expect(second).toBe(first);
    expect(third).not.toBe(second);
  });

  // Catches: the venue's own refusal skipped, or an order sent after one-click was switched off mid-check.
  it('sends nothing when the venue refuses the check, or when one-click went off during it', async () => {
    preview.mockResolvedValue({ ok: false, reason: 'invalid', message: 'TEST refusal' });
    await show();
    await click();
    expect(host.querySelector('[id="dk-reason-buy"]')?.textContent).toContain('TEST refusal');
    expect(review()).toBeNull();
    checkSays({});
    await click({}, { stillOn: () => false });
    await onlyReviewed();
  });
});
