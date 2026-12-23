// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { recordedVenueAccount, type RecordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { DeskViewProvider } from './desk-view';
import { VenueFuturesDesk, type DeskParts } from './VenueFuturesDesk';
import { TicketDefaultsProvider, withTicketDefaults } from '../perps/ticket-defaults';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-11-25T00:00:00Z';
const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
  walletReads: { baseUrl: 'https://api.hyperliquid-testnet.xyz', perpDexs: ['xyz'] },
};

const perp = (base: string, mark: string, lotSize: string): VenueMarket => ({
  symbol: `${base}-PERP`,
  kind: 'perpetual',
  baseAsset: base,
  quoteAsset: 'USDC',
  marginBalance: 'USDC-PERP',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC', 'ALO'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '1',
  lotSize,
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
const NVDA: VenueMarket = {
  ...perp('xyz:NVDA', '180', '0.001'),
  listedBy: { known: true, value: { kind: 'hip3', name: 'XYZ' } },
  marginAccount: { known: true, value: { name: 'XYZ margin', collateralAsset: 'USDC', marginMode: 'isolated' } },
};
const MARKETS = [perp('BTC', '90000', '0.001'), perp('ETH', '3000', '0.01'), { ...perp('SOL', '100', '0.1'), marginBalance: null }, NVDA];

const books: Record<string, { bid: string; ask: string }> = {};
let held: unknown[] = [];
let resting: unknown[] = [];
let defaults = {};
/** What the exchange says each market may open. A market that isn't here has no answer yet. */
let rooms: Record<string, { margin: string; size: string }> = {};
let equity: string | null = null;
let status: VenueUp = STATUS;
let desk: DeskParts;
const preview = vi.fn();
const bestPrices = vi.fn();
const run = vi.fn();
const read = (value: unknown) => ({ data: { asOf: ASOF, value }, failure: null, reload: vi.fn() });
const bookRead = (symbol: string) => ({
  asOf: ASOF,
  value: { symbol, ...books[symbol]! },
  slippageCapBps: { known: true, value: '50' },
});

let recorded: RecordedVenueAccount;
beforeAll(async () => {
  vi.setSystemTime(new Date(ASOF));
  recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
});

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  sessionStorage.clear();
  vi.setSystemTime(new Date(ASOF));
  host = document.createElement('div');
  document.body.append(host);
  held = [];
  resting = [];
  defaults = {};
  rooms = {};
  books['xyz:NVDA-PERP'] = { bid: '179', ask: '180' };
  equity = null;
  status = STATUS;
  books['BTC-PERP'] = { bid: '89990', ask: '90000' };
  books['ETH-PERP'] = { bid: '2999', ask: '3000' };
  books['SOL-PERP'] = { bid: '99', ask: '100' };
  bestPrices.mockReset();
  bestPrices.mockImplementation(async (symbol: string) => ({ ok: true, data: bookRead(symbol) }));
  run.mockReset();
  preview.mockReset();
  preview.mockImplementation(async (_owner: string, intent: { symbol: string }) => ({
    ok: true,
    data: {
      asOf: ASOF,
      value: {
        symbol: intent.symbol,
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '9' },
        role: 'taker',
        venueFee: { known: true, value: { asset: 'USDC', amount: '0.027' } },
        builderFee: { known: true, value: { asset: 'USDC', amount: '0' } },
        perpetual: {
          leverageBps: 100000,
          marginMode: 'isolated',
          initialMargin: { known: true, value: '9' },
          liquidationPrice: { known: false },
        },
      },
    },
  }));
});

function leave() {
  const mounted = root;
  root = null;
  if (mounted) act(() => mounted.unmount());
}

afterEach(() => {
  vi.useRealTimers();
  leave();
  host.remove();
});

function show(symbol = 'BTC-PERP') {
  const mounted = (root ??= createRoot(host));
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner="0x1111111111111111111111111111111111111111"
        risk
        resource
        wallet={{}}
        account={{
          balances: read([{ ...recorded.balances[0]!, asset: 'USDC-PERP', free: '1000' }]),
          positions: read(held),
          openOrders: read(resting),
          fills: read([]),
        }}
        actions={{ run, resend: vi.fn() }}
        api={{
          preview,
          bestPrices,
          markets: async () => ({ ok: true, data: { asOf: ASOF, value: MARKETS } }),
          positions: async () => ({ ok: true, data: { asOf: ASOF, value: held } }),
          openOrders: async () => ({ ok: true, data: { asOf: ASOF, value: resting } }),
          protections: async () => ({ ok: true, data: { protections: [] } }),
        }}
        read={(_fn: unknown, key: string) => {
          if (key === 'venue-markets') return read(MARKETS);
          if (key === 'venue-gated-list')
            return read(MARKETS.map(({ symbol }) => ({ symbol, open: true, code: null, message: null, blockers: [] })));
          if (key.startsWith('best:')) return { data: bookRead(key.slice('best:'.length)), failure: null, reload: vi.fn() };
          const room = key.startsWith('room:') ? rooms[key.slice(key.indexOf(':', 'room:'.length) + 1)] : undefined;
          if (room) return read({ symbol, leverageBps: 100000, markPrice: '180', buy: room, sell: room });
          if (key.startsWith('perps-account-summary:0x') && equity) return read({ asset: 'USDC-PERP', equity, free: '1000' });
          if (key.startsWith('lev:')) return read({ symbol: key.split(':')[2], leverageBps: 100000, marginMode: 'isolated' });
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <DeskViewProvider value={{ hideBalances: false, orders: {} }}>
            <TicketDefaultsProvider value={{ record: { status: 'signed-out', value: defaults }, change: vi.fn() }}>
              <VenueFuturesDesk
                mode={{ mode: 'on', status, reload: vi.fn() }}
                symbol={symbol}
                frame={(parts: DeskParts) => {
                  desk = parts;
                  return parts.ticket;
                }}
              />
            </TicketDefaultsProvider>
          </DeskViewProvider>
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
}

const at = <T extends HTMLElement = HTMLElement>(testId: string) => host.querySelector<T>(`[data-testid="${testId}"]`);
const size = () => at<HTMLInputElement>('perps-ticket-size')!;
const price = () => at<HTMLInputElement>('perps-ticket-price')!;
const exit = (kind: 'take_profit' | 'stop_loss') => at<HTMLInputElement>(`venue-ticket-${kind}`)!;
const sizedAs = () => host.querySelector<HTMLElement>('.pdt-size-says')!.dataset.size;
const review = () => document.querySelector<HTMLElement>('[data-testid="venue-review"]');
const line = (name: string) => review()!.querySelector<HTMLElement>(`[data-line="${name}"]`)!;
const explained = (box: HTMLElement) => {
  const fault = (box.getAttribute('aria-describedby') ?? '').split(' ').find((id) => id.includes('-fault-'));
  return fault === undefined ? null : (document.getElementById(fault)?.textContent ?? null);
};
const sideOn = () => host.querySelector('[data-lit-part="sides"] [aria-pressed="true"]')?.textContent;

async function type(box: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(name: string, within: ParentNode = at('venue-ticket')!) {
  const key = [...within.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === name);
  await act(async () => key!.click());
}
async function chooseMarketType() {
  const types = at('venue-order-types')!;
  await act(async () => types.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  await act(async () => [...types.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === 'Market')!.click());
}
async function enterIn(box: HTMLElement) {
  await act(async () => void box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
}
async function sizeIn(unit: 'base' | 'quote' | 'share') {
  const list = at<HTMLSelectElement>('perps-ticket-unit')!;
  await act(async () => {
    list.value = unit;
    list.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const exitsIn = (name: string) => press(name, host.querySelector('.pdt-exit-unit')!);

describe('the size, in coins, dollars or a share of what is available', () => {
  // Catches: a unit change that wipes the size, or shows one that no longer matches the order; only the drawn ticket joins the box, its unit list and the order sent.
  it('is one order in all three units: a unit change converts what was typed and leaves the order alone', async () => {
    show();
    await type(price(), '90000');
    await type(size(), '0.055');
    await sizeIn('quote');
    expect([size().value, sizedAs()]).toEqual(['4950', '0.055']);
    await sizeIn('share');
    expect([size().value, sizedAs()]).toEqual(['50', '0.055']);
    await sizeIn('base');
    expect([size().value, sizedAs()]).toEqual(['0.055', '0.055']);
    await sizeIn('quote');
    await type(size(), '900');
    expect(sizedAs()).toBe('0.01');
    await sizeIn('base');
    expect(size().value).toBe('0.01');
  });

  // Catches: Max sized on the book as last polled, so an order at a market that moved costs more than is free and the venue refuses it.
  it('a share is worked out again on the book read at the press, so Max never costs more than is available', async () => {
    show();
    await chooseMarketType();
    await press('Max');
    expect(sizedAs()).toBe('0.11');
    bestPrices.mockResolvedValue({
      ok: true,
      data: { ...bookRead('BTC-PERP'), value: { symbol: 'BTC-PERP', bid: '100000', ask: '100010' } },
    });
    await press('Review long');
    expect(preview.mock.calls[0]![1]).toMatchObject({ type: 'market', amount: '0.099', price: '100510' });
  });
});

describe('a market we took off our list', () => {
  const listed = MARKETS[0]!;
  afterEach(() => void (MARKETS[0] = listed));

  // Catches: a ticket that offers an opening order the service refuses, or that also blocks the one that closes (#16909); the listing is optional in the type, so a ticket that never reads it compiles.
  it('says so without a press and reviews only an order that closes', async () => {
    MARKETS[0] = { ...listed, status: 'trading', listing: { routing: 'show', delisted: true } };
    held = [{ symbol: 'BTC-PERP', side: 'long', size: '0.05', marginMode: 'isolated' }];
    show();
    const key = (name: string) => [...at('venue-ticket')!.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
    await type(size(), '0.02');
    expect(at('venue-ticket-stopped')!.textContent).toBe(
      'BTC-PERP was delisted on INTAFACED. It takes only closing orders. To close a position, turn on Reduce-only.',
    );
    expect(key('Review long').disabled).toBe(true);
    await enterIn(size());
    await press('Short');
    expect(key('Review short').disabled).toBe(true);
    expect(preview).not.toHaveBeenCalled();
    await act(async () => at('venue-ticket')!.querySelector<HTMLElement>('[role="checkbox"], input[type="checkbox"]')!.click());
    expect(key('Review short').disabled).toBe(false);
    await press('Review short');
    expect(preview.mock.calls[0]![1]).toMatchObject({ side: 'sell', reduceOnly: true, amount: '0.02' });
  });
});

describe('an order that adds to a position with a stop', () => {
  const says = (within: ParentNode) => within.querySelector('[data-testid="stops-cover-after"]')?.textContent ?? null;
  const stopFor = (remaining: string) => ({
    ...recorded.orders.find((order) => order.trigger?.role === 'stop_loss')!,
    symbol: 'BTC-PERP',
    side: 'sell',
    type: 'market',
    amount: remaining,
    remaining,
    venueClientOrderId: '0xstop',
    trigger: { role: 'stop_loss', price: '80000', source: 'mark', state: 'waiting', triggeredAt: null, failure: null },
  });
  const long = { symbol: 'BTC-PERP', side: 'long', size: '0.01', marginMode: 'isolated', liquidationPrice: { known: false } };

  // Catches: a stop that keeps its size while the position grows, with nothing said before the yes; the row says it only afterwards.
  it('says in the ticket and in its review what the stops then cover, and nothing where all of it is covered', async () => {
    held = [long];
    resting = [stopFor('0.01')];
    show();
    expect(says(host)).toBeNull();
    await type(size(), '0.01');
    expect(says(at('venue-ticket')!)).toBe('The stops cover 0.01 of 0.02. The rest has no stop.');
    await press('Review long');
    expect(says(review()!)).toBe('The stops cover 0.01 of 0.02. The rest has no stop.');
    await press('Back', review()!);

    await type(exit('stop_loss'), '80000');
    expect(says(host)).toBeNull();
    await press('Review long');
    expect([review() !== null, says(review()!)]).toEqual([true, null]);
    await press('Back', review()!);
    await type(exit('stop_loss'), '');
    expect(says(host)).not.toBeNull();
    await press('Short');
    expect(says(host)).toBeNull();
    await press('Long');
    resting = [stopFor('0.02')];
    show();
    expect(says(host)).toBeNull();
  });
});

describe('the share keys and the margin line', () => {
  const shareKeys = () => [...host.querySelectorAll<HTMLButtonElement>('.pdt-shares button')];

  // Catches: share keys that look ready while there is no largest size to take a share of, and a venue blamed for not answering when it did; both are only words and an attribute.
  it('wait for a largest size, and say when the venue names no balance for the market', async () => {
    show('SOL-PERP');
    expect(shareKeys().map((key) => key.disabled)).toEqual([true, true, true, true, true]);
    expect(at('perps-ticket-available')!.textContent).toBe('Margin available: the venue names no balance for this market');
    leave();
    show('BTC-PERP');
    await type(price(), '90000');
    expect(shareKeys().map((key) => key.disabled)).toEqual([false, false, false, false, false]);
    expect(at('perps-ticket-available')!.textContent).toBe('Margin available 1,000 USDC');
  });
});

describe('a market with a margin account of its own, NVDA (#16788)', () => {
  const available = () => at('perps-ticket-available')!;
  const short = () => at('venue-margin-short');
  const reviewKey = () => [...at('venue-ticket')!.querySelectorAll('button')].find((b) => b.textContent === 'Review long')!;
  const asksFor = async (amount: string) => {
    show('xyz:NVDA-PERP');
    await chooseMarketType();
    await type(size(), amount);
  };

  // Catches: the main account's 1,000 shown as this market's margin while the exchange hasn't answered, so an order goes to the
  // wallet that the exchange then refuses. Closing needs no margin, so it never waits; a market on the main account keeps its figure.
  it('until the exchange answers, names no figure and lets no order open', async () => {
    await asksFor('0.05');
    expect(available().textContent).toBe('Margin available: the venue has not answered. You can review once it does.');
    expect([reviewKey().disabled, reviewKey().getAttribute('aria-describedby')]).toEqual([true, available().id]);
    await enterIn(size());
    expect(preview).not.toHaveBeenCalled();
    held = [{ ...recorded.positions[0]!, symbol: 'xyz:NVDA-PERP', side: 'short', size: '0.05', markPrice: '180', leverageBps: 100000 }];
    show('xyz:NVDA-PERP');
    expect(reviewKey().disabled).toBe(false);
    await type(size(), '0.06');
    expect(reviewKey().disabled).toBe(true);
    held = [];
    rooms['xyz:NVDA-PERP'] = { margin: '5', size: '0.277' };
    show('xyz:NVDA-PERP');
    expect([available().textContent, reviewKey().disabled]).toEqual(['Margin available 5 USDC', false]);
    show('BTC-PERP');
    await type(size(), '0.01');
    expect([available().textContent, reviewKey().disabled]).toEqual(['Margin available 1,000 USDC', false]);
  });

  // Catches: "Add money", which fills the main account and leaves this market's own at nothing.
  it('with nothing in it, says to move money there from the main account, and leads to where that is done', async () => {
    rooms['xyz:NVDA-PERP'] = { margin: '0', size: '0' };
    await asksFor('0.05');
    expect(available().textContent).toBe('Margin available 0 USDC');
    expect(short()!.textContent).toBe(
      'Not enough margin for this order: it needs 0.90 USDC more. Money in your main account doesn’t count here: move it to this market’s own margin account first. Go to margin account',
    );
    expect(reviewKey().disabled).toBe(true);
    await press('Go to margin account');
    expect(document.activeElement).toBe(at('venue-market-margin'));
    await type(size(), '100');
    expect(short()!.textContent).toMatch(/needs 1,800\.00 USDC more\. Add money$/);
  });

  // Catches: the same order by a price picked on the book, a key or ⌘K, which open the review without the ticket's own button.
  it('a review opened without the button waits too, and says why', async () => {
    show('xyz:NVDA-PERP');
    await act(async () => void desk.toTicketOn(desk.market)('buy', { price: '180', size: '0.05' }));
    const confirm = () => [...review()!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Open long')!;
    expect([confirm().disabled, review()!.textContent!.includes('Margin available: the venue has not answered')]).toEqual([true, true]);
    rooms['xyz:NVDA-PERP'] = { margin: '0', size: '0' };
    show('xyz:NVDA-PERP');
    expect([confirm().disabled, review()!.textContent!.includes('it needs 0.90 USDC more')]).toEqual([true, true]);
    rooms['xyz:NVDA-PERP'] = { margin: '5', size: '0.277' };
    show('xyz:NVDA-PERP');
    expect(confirm().disabled).toBe(false);
  });
});

describe('the draft', () => {
  // Catches: a half-typed order lost to a market change, a layout change or a reload, or carried onto the next market with its side; nothing else mounts the ticket twice.
  it('stays with its market: gone from the next one, back with the first, and there after a remount', async () => {
    show();
    await press('Short');
    await type(price(), '91000');
    await type(size(), '0.02');
    await type(exit('stop_loss'), '93000');
    const kept = () => [sideOn(), price().value, size().value, exit('stop_loss').value];
    show('ETH-PERP');
    expect(kept()).toEqual(['Long', '3000', '', '']);
    await type(size(), '1.5');
    show('BTC-PERP');
    expect(kept()).toEqual(['Short', '91000', '0.02', '93000']);
    leave();
    show('ETH-PERP');
    expect(kept()).toEqual(['Long', '3000', '1.5', '']);
    show('BTC-PERP');
    expect(kept()).toEqual(['Short', '91000', '0.02', '93000']);
  });

  // Catches: a sent order still filled in, at once or after a reload, one press from being sent twice, or a refused one lost; only the drawn ticket joins the answer to what is kept.
  it.each([
    [
      'accepted',
      { kind: 'outcome', outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF }, clientOrderId: null },
      ['', ''],
      ['', ''],
    ],
    ['not known yet', { kind: 'unknown', clientOrderId: null, nonce: null }, ['0.02', '80000'], ['', '']],
    ['turned down in the wallet', { kind: 'rejected' }, ['0.02', '80000'], ['0.02', '80000']],
  ])('is kept only while its order is not sent: %s', async (_says, answer, atOnce, afterReload) => {
    const typed = () => [size().value, exit('stop_loss').value];
    run.mockResolvedValue(answer);
    show();
    await type(size(), '0.02');
    await type(exit('stop_loss'), '80000');
    await press('Review long');
    await press('Open long', review()!);
    expect(run).toHaveBeenCalledTimes(1);
    expect(typed()).toEqual(atOnce);
    books['BTC-PERP'] = { bid: '90090', ask: '90100' };
    await act(async () => price().focus());
    await act(async () => price().blur());
    leave();
    show();
    expect(typed()).toEqual(afterReload);
  });

  // Catches: a default that a trader's own size falls behind, that is lost after an order, or that sends one; all three type-check.
  it('a default size stands in a blank ticket, gives way to a typed one, and is back once that order is accepted', async () => {
    const dollars = withTicketDefaults({}, 'perpetual', { on: '', size: { unit: 'quote', amount: '900' } });
    defaults = withTicketDefaults(dollars, 'perpetual', { on: 'ETH-PERP', size: { unit: 'base', amount: '2' } });
    const stands = () => [size().value, sizedAs(), host.querySelector('.pdt-size-says')!.textContent!.startsWith('Your default')];
    run.mockResolvedValue({ kind: 'outcome', clientOrderId: '0x1', nonce: 1, outcome: { definite: true, accepted: true, order: null } });
    show();
    expect(stands()).toEqual(['900', '0.01', true]);
    await type(size(), '1800');
    expect(stands()).toEqual(['1800', '0.02', false]);
    expect([preview.mock.calls.length, run.mock.calls.length]).toEqual([0, 0]);
    await press('Review long');
    expect(line('order-size').dataset.size).toBe('0.02');
    await press('Open long', review()!);
    expect(run).toHaveBeenCalledTimes(1);
    expect(stands()).toEqual(['900', '0.01', true]);
    show('ETH-PERP');
    expect(stands()).toEqual(['2', '2', true]);
  });

  // Catches: Tab through the price freezing it at the book of that moment, so the order goes at a price nobody chose.
  it('a price only tabbed through goes on following the book, and never moves while the caret is in it', async () => {
    show();
    await act(async () => price().focus());
    books['BTC-PERP'] = { bid: '90090', ask: '90100' };
    show();
    expect(price().value).toBe('90000');
    await act(async () => price().blur());
    expect(price().value).toBe('90100');
  });
});

describe('from the keyboard', () => {
  // Catches: Enter doing nothing in the ticket's boxes, or placing an order without its review.
  it('Enter in a box opens the review of what is typed, and sends nothing', async () => {
    show();
    await type(price(), '90000');
    await type(size(), '0.01');
    await enterIn(size());
    expect(preview).toHaveBeenCalledTimes(1);
    expect(line('order-size').dataset.size).toBe('0.01');
    expect(line('limit-price').dataset.price).toBe('90000');
  });

  // Catches: Enter in the leverage box opening an order's review; that box has its own key to sign.
  it('Enter in the leverage box opens no review', async () => {
    show();
    await type(price(), '90000');
    await type(size(), '0.01');
    const leverage = host.querySelector<HTMLInputElement>('input[aria-label="Leverage (times)"]')!;
    await enterIn(leverage);
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
  });
});

describe('take profit and stop loss as a price, a percentage or money', () => {
  // Catches: a percentage or an amount reviewed as if it were a price, or a stop whose loss, fees counted, is more than was typed.
  it('a 10% take profit and a 100 USDC stop reach the review as prices, each said beside its box first', async () => {
    show();
    await type(price(), '90000');
    await type(size(), '0.055');
    await exitsIn('%');
    await type(exit('take_profit'), '10');
    await exitsIn('USDC');
    await type(exit('stop_loss'), '100');
    const wins = at('venue-ticket-take_profit-result')!;
    const loses = at('venue-ticket-stop_loss-result')!;
    expect([wins.dataset.price, wins.dataset.side, wins.dataset.money]).toEqual(['99000', 'gain', '491.8815']);
    expect(wins.textContent).toContain('wins about 491.88 USDC, after fees');
    expect([loses.dataset.price, loses.dataset.side]).toEqual(['88236', 'loss']);
    expect(loses.textContent).toMatch(/loses about 99\.9\d USDC, after fees/);
    await exitsIn('Price');
    expect([exit('take_profit').value, exit('stop_loss').value]).toEqual(['99000', '88236']);
    await press('Review long');
    expect([line('take_profit').dataset.price, line('stop_loss').dataset.price]).toEqual(['99000', '88236']);
  });
});

describe('what an exit says when the order is not a plain new position', () => {
  // Catches: a percentage typed before the size showing no price at all, so nothing says where the exit would sit.
  it('before a size is typed, it already names the price it would sit at', async () => {
    show();
    await type(price(), '90000');
    await exitsIn('%');
    await type(exit('take_profit'), '10');
    const says = at('venue-ticket-take_profit-result')!;
    expect([says.dataset.price, says.dataset.money]).toEqual(['99000', undefined]);
    expect(says.textContent).toContain('At 99,000. Type a size to see what it wins or loses');
  });

  // Catches: a short that first closes a long counting its take profit on the whole order, though only the rest is still open to win it.
  it('a short that closes a long first counts the win on what is left open', async () => {
    held = [
      {
        ...recorded.positions.find((p) => p.side === 'long')!,
        symbol: 'BTC-PERP',
        size: '0.02',
        marginMode: 'isolated',
        leverageBps: 100000,
      },
    ];
    show();
    await press('Short');
    await type(price(), '90000');
    await type(size(), '0.055');
    await exitsIn('%');
    await type(exit('take_profit'), '10');
    const says = at('venue-ticket-take_profit-result')!;
    expect([says.dataset.price, says.dataset.money]).toEqual(['81000', '313.8345']);
    expect(at('perps-ticket-closes-first')?.textContent).toBe(
      'Closes your 0.02 BTC long first, then opens a short of 0.035 BTC. Only that part needs margin.',
    );
    await type(size(), '0.02');
    expect(at('perps-ticket-closes-first')?.textContent).toBe('Closes your whole 0.02 BTC long and opens nothing new.');
    await type(size(), '0.005');
    expect(at('perps-ticket-closes-first')?.textContent).toBe('Closes 0.005 of your 0.02 BTC long and opens nothing new.');
    await press('Long');
    expect(at('perps-ticket-closes-first')).toBeNull();
  });
});

describe('a mistake', () => {
  // Catches: an exit that can't be read dropped in silence, so the order opens with no stop the trader believes is there.
  it('a stop loss that is not a number holds the review, is explained beside its box, and stays as typed', async () => {
    show();
    await type(price(), '90000');
    await type(size(), '0.01');
    await type(exit('stop_loss'), 'abc');
    await press('Review long');
    expect(explained(exit('stop_loss'))).toContain('Not a number we can read');
    expect(exit('stop_loss').value).toBe('abc');
    expect(exit('take_profit').getAttribute('aria-invalid')).toBeNull();
    expect(preview).not.toHaveBeenCalled();
    await type(exit('stop_loss'), '88000');
    await press('Review long');
    expect(line('stop_loss').dataset.price).toBe('88000');
  });

  // Catches: Review doing nothing and saying nothing on a phone, whose exit boxes keep any text a keyboard or a paste puts in them.
  it('on a phone, an exit that is not a number says so when Review is pressed, and nothing is sent', async () => {
    vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false }));
    try {
      show();
      const box = (name: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
      await type(price(), '90000');
      await type(size(), '0.01');
      for (const name of ['Stop loss (optional)', 'Take profit (optional)']) {
        await type(box(name), 'abc');
        await press('Review long');
        expect(at('venue-ticket')!.textContent, name).toContain('Not a number we can read');
        expect(box(name).value).toBe('abc');
        await type(box(name), '');
      }
      expect(preview).not.toHaveBeenCalled();
      await press('Review long');
      expect(review()).not.toBeNull();
    } finally {
      leave();
      vi.unstubAllGlobals();
    }
  });

  // Catches: a price, size or exit the venue would refuse explained at the foot of the ticket, or only after the entry is placed.
  it('off the venue’s step, each box says so beside itself with the nearest that works, before any press', async () => {
    show();
    await type(price(), '90000.4');
    expect(explained(price())).toBe('This price moves in steps of 1. Nearest: 90000.');
    await type(price(), '90000');
    expect(explained(price())).toBeNull();
    await type(size(), '0.0105');
    expect(explained(size())).toBe('BTC trades in steps of 0.001. Nearest below: 0.01.');
    await type(size(), '0.01');
    await type(exit('take_profit'), '95000.5');
    expect(explained(exit('take_profit'))).toContain('This price moves in steps of 1.');
    await press('Review long');
    expect(explained(exit('take_profit'))).toContain('Nothing was sent.');
    expect(preview).not.toHaveBeenCalled();
    expect([price().value, size().value, exit('take_profit').value]).toEqual(['90000', '0.01', '95000.5']);
  });

  // Catches: a stop on the wrong side of the entry found only at the review; each side has its own words.
  it('a stop above a long’s entry is said beside its box as soon as the box is left', async () => {
    show();
    await type(price(), '90000');
    await type(size(), '0.01');
    await act(async () => exit('stop_loss').focus());
    await type(exit('stop_loss'), '91000');
    expect(explained(exit('stop_loss'))).toBeNull();
    await act(async () => exit('stop_loss').blur());
    expect(explained(exit('stop_loss'))).toBe('A long’s stop loss sits below its entry, 90,000.');
    await press('Short');
    expect(explained(exit('stop_loss'))).toBeNull();
  });
});

describe('a stop picked on the chart', () => {
  beforeEach(() => {
    status = { ...STATUS, builder: { address: `0x${'b'.repeat(40)}`, feeBps: '0' } } as VenueUp;
  });
  const pick = (stop: string, side: 'buy' | 'sell' = 'buy', risk = '50') =>
    act(async () => void desk.toTicketOn(MARKETS[0]!)(side, { size: '', take: { risk, stop, target: null, pointed: true } }));
  const inTicket = () => [price().value, size().value, exit('take_profit').value, exit('stop_loss').value];
  const asked = () => preview.mock.lastCall?.[1] as { type: string; side: string; price: string; amount: string } | undefined;
  const back = () => press('Back', review()!);

  // Catches: a limit order typed by hand turned into a market order of another size by one press on the chart; both are valid orders.
  it('goes into the order that was typed, and leaves the rest of it as it is', async () => {
    show();
    await type(price(), '88000');
    await type(size(), '0.02');
    await type(exit('take_profit'), '95000');
    await type(exit('stop_loss'), '80000');
    await pick('85000');
    expect(asked()).toMatchObject({ type: 'limit', side: 'buy', price: '88000', amount: '0.02' });
    await back();
    expect(inTicket()).toEqual(['88000', '0.02', '95000', '85000']);
    expect(size().readOnly).toBe(false);
  });

  // Catches: the same press throwing the typed price away when only the size was still open.
  it('sizes a typed order that has no size yet from the risk, at the price that was typed', async () => {
    show();
    await type(price(), '88000');
    await pick('85000');
    // 50 lost over 3,000 and the fees both ways, down to the step of 0.001.
    expect(asked()).toMatchObject({ type: 'limit', price: '88000', amount: '0.016' });
    await back();
    expect(inTicket()).toEqual(['88000', '0.016', '', '85000']);
  });

  // Catches: a stop forced onto an order that can't take it, which turns that order around or drops what makes it one.
  it.each(['the other side', 'reduce-only'])('changes nothing about a typed order that takes no stop there: %s', async (why) => {
    show();
    await type(price(), '88000');
    await type(size(), '0.02');
    if (why === 'reduce-only') await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await pick(why === 'reduce-only' ? '85000' : '95000', why === 'reduce-only' ? 'buy' : 'sell');
    expect([sideOn(), ...inTicket()]).toEqual(['Long', '88000', '0.02', '', '']);
    expect(preview).not.toHaveBeenCalled();
  });

  // Catches: a size box that can't be typed in any more after a size came from a stop, not even in a cleared ticket.
  it('with nothing typed it opens a trade sized from the risk, and after Back a size can be typed over it right away', async () => {
    show();
    await pick('85000');
    expect(asked()).toMatchObject({ type: 'market', amount: '0.009' });
    await back();
    expect([size().value, size().readOnly]).toEqual(['0.009', false]);
    // Looking into the box changes nothing: the next stop still sizes the trade from the risk.
    await act(async () => (size().focus(), size().blur()));
    await pick('80000');
    expect(asked()).toMatchObject({ type: 'market', amount: '0.004' });
    await back();
    await type(size(), '0.02');
    expect([size().value, exit('stop_loss').value]).toEqual(['0.02', '80000']);
    await press('Clear');
    await pick('85000');
    await back();
    await press('Type my own size');
    expect([size().value, size().readOnly, exit('stop_loss').value]).toEqual(['0.009', false, '85000']);
    await press('Clear');
    await pick('85000');
    await back();
    await press('Clear');
    expect([size().value, size().readOnly]).toEqual(['', false]);
  });

  // Catches: a percentage taken of what is free instead of the whole account, or refused without a word about why.
  it('a risk of 1% is a part of the whole account value, and says so while that is not read', async () => {
    show();
    await pick('85000', 'buy', '1%');
    expect(preview).not.toHaveBeenCalled();
    equity = '5000';
    show();
    await act(async () => {});
    expect(asked()).toMatchObject({ type: 'market', amount: '0.009' });
    expect(line('risk-loss').textContent).toContain('50');
    expect(review()!.textContent).toContain('1% of your account value, 5,000 USDC, is 50 USDC.');
  });

  // Catches: a review that was closed coming back by itself, because what the account is worth was read once more.
  it.each(['before', 'after'])('closed %s the account value for a changed risk was read, its review stays closed', async (when) => {
    show();
    await pick('85000');
    const risk = () => document.querySelector<HTMLInputElement>('[data-testid="pointed-risk"]')!;
    await type(risk(), '1%');
    await act(async () => void risk().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    const account = async (worth: string | null) => {
      equity = worth;
      show();
      await act(async () => {});
    };
    if (when === 'after') await account('5000');
    await back();
    await account(null);
    await account('5000');
    expect(review()).toBeNull();
  });
});
