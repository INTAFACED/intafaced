// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PERP_ONE_CLICK_AGREEMENT,
  PERP_ONE_CLICK_NAMESPACE,
  TRADE_INSTANT_AGREEMENT,
} from '@intafaced/contracts/trade-instant-preferences';
import { CommandSource, type CommandValues } from '../../../../shared/command-values';
import { pressOneClick } from '../../../../shared/one-click-press';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';
import type { ActionResult } from '../../venue/VenueKit';
import { REVIEW_SETTLE_MS } from '../../venue/use-send-review';
import type { OrderIntent, VenueMarket, VenueUp } from '../../venue-api';
import { chooseType, ticketField } from './ticket.test-util';
import { VenueFuturesDesk, type DeskFrame } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const known = <T,>(value: T) => ({ known: true as const, value });
const unknown = { known: false as const };
const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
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
  makerFeeBps: known('1'),
  takerFeeBps: known('3'),
  listedBy: known({ kind: 'venue', name: 'TEST Venue' }),
  oracleRule: unknown,
  markRule: unknown,
  tradingHours: known('24/7'),
  feed: unknown,
  session: unknown,
  contractSize: known('1'),
  mark: known('60000'),
  funding: unknown,
};
/** Its margin sits in an account of its own, which only the exchange knows. */
const OWN_MARGIN: VenueMarket = {
  ...BTC,
  marginBalance: 'USDC-PERP',
  marginAccount: known({ name: 'XYZ margin', collateralAsset: 'USDC', marginMode: 'isolated' }),
};
const LONG = {
  ...(await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 })).positions.find((p) => p.side === 'long')!,
  symbol: 'BTC-PERP',
  size: '0.05',
  entryPrice: '60000',
  markPrice: '60000',
  margin: '300',
};

const accepted: ActionResult = {
  kind: 'outcome',
  outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: '2026-12-23T00:00:00.000Z' },
  reused: false,
  clientOrderId: '0xabc',
  nonce: '1',
};
const UNCOUNTED = {
  venue: { id: 'hyperliquid', name: 'TEST Venue', test: true },
  owner: OWNER,
  asset: 'USDC',
  active: { mode: 'advisory' as const, limit: '100' },
  pending: null,
  today: null,
};
const unanswered: ActionResult = { kind: 'unknown', clientOrderId: '0xabc', nonce: null };

const run = vi.fn<(intent: OrderIntent, options?: Record<string, unknown>) => Promise<ActionResult>>();
const preview = vi.fn();
const call = vi.fn();
let kept: { version: number; value: unknown };
let book: { bid: string | null; ask: string | null };
let ageMs: number;
let held: unknown[];
let market: VenueMarket;
let room: { margin: string; size: string } | null;
let risk: Record<string, unknown> | true;

const now = (ago = 0) => new Date(Date.now() - ago).toISOString();
const list = (value: unknown[]) => ({ data: { asOf: now(), value }, failure: null, reload: vi.fn() });
const bestNow = () => ({ asOf: now(ageMs), value: { symbol: 'BTC-PERP', ...book }, slippageCapBps: known('50') });
const agreed = (agreement: string) => ({ on: true, agreement, agreedAt: '2026-12-23T00:00:00.000Z' });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  // Whatever else the desk reads stays unanswered, so nothing here reaches a real address.
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
  localStorage.clear();
  sessionStorage.clear();
  kept = { version: 1, value: agreed(PERP_ONE_CLICK_AGREEMENT) };
  book = { bid: '60000', ask: '60010' };
  ageMs = 0;
  held = [];
  market = BTC;
  room = null;
  risk = true;
  run.mockReset().mockResolvedValue(accepted);
  preview.mockReset().mockImplementation(async () => ({
    ok: true,
    data: {
      asOf: now(),
      value: {
        symbol: 'BTC-PERP',
        kind: 'perpetual',
        lock: { asset: 'USDC', amount: '58' },
        role: 'maker',
        venueFee: known({ asset: 'USDC', amount: '0.058' }),
        builderFee: known({ asset: 'USDC', amount: '0' }),
        perpetual: { leverageBps: 100000, marginMode: 'isolated', initialMargin: known('58'), liquidationPrice: unknown },
      },
    },
  }));
  call.mockReset().mockImplementation(async (_record: unknown, input: { namespace?: string; value?: unknown; ifVersion?: number }) => {
    if (input?.namespace !== PERP_ONE_CLICK_NAMESPACE) return { ok: false, reason: 'unreachable', message: 'TEST' };
    if (input.value === undefined) return { ok: true, data: { namespace: input.namespace, ...kept } };
    kept = { version: input.ifVersion! + 1, value: input.value };
    return { ok: true, data: { namespace: input.namespace, ...kept, outcome: 'stored' } };
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const tree = (status: VenueUp) => (
  <TestSessionProvider value={{ api: { call }, userId: 'U-1' }}>
    <TestVenueProvider
      owner={OWNER}
      wallet={{}}
      risk={risk}
      actions={{ run, resend: vi.fn() }}
      api={{
        preview,
        bestPrices: async () => ({ ok: true, data: bestNow() }),
        markets: async () => ({ ok: true, data: { asOf: now(), value: [market] } }),
      }}
      account={{
        balances: list([]),
        positions: list(held),
        openOrders: list([]),
        fills: list([]),
        approval: { data: { asOf: now(), venueId: 'hyperliquid', value: '0' }, failure: null, reload: vi.fn() } as never,
      }}
      read={(_load: unknown, key: string) => {
        if (key === 'venue-markets') return list([market]);
        if (key === 'venue-gated-list') return list([{ symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] }]);
        if (key?.startsWith('best:')) return { data: bestNow(), failure: null, reload: vi.fn() };
        if (key?.startsWith('room:') && room) {
          const value = { symbol: 'BTC-PERP', leverageBps: 100000, markPrice: '60000', buy: room, sell: room };
          return { data: { asOf: now(), value }, failure: null, reload: vi.fn() };
        }
        return { data: null, failure: null, reload: vi.fn() };
      }}
    >
      <VenueFuturesDesk mode={{ mode: 'on', status, reload: vi.fn() }} symbol="BTC-PERP" frame={withDeskPresses} />
    </TestVenueProvider>
  </TestSessionProvider>
);
const withDeskPresses: DeskFrame = (parts) => (
  <>
    <button
      type="button"
      data-testid="chart-price"
      onClick={() => void parts.toTicketOn(parts.market)('buy', { price: '58000', size: '0.01' })}
    />
    <button type="button" data-testid="trading-key" onClick={() => parts.keys.trade('buy', 'limit')} />
    {flatFrame(parts)}
  </>
);
const draw = (status = STATUS) => act(async () => root.render(tree(status)));

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const review = () => document.querySelector<HTMLElement>('[data-testid="venue-review"]');
const named = (scope: ParentNode, text: string) =>
  [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
const theKey = () => ticket().querySelector<HTMLButtonElement>('button[data-lit-order-side]')!;
const press = (button: HTMLElement) => act(async () => button.click());
const type = (label: string, value: string) =>
  act(async () => {
    const input = ticketField(label);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
async function limit(price = '58000', size = '0.01', side: 'Long' | 'Short' = 'Long') {
  await chooseType('Limit');
  await press(named(ticket(), side));
  await type('Price', price);
  await type('Size (BTC)', size);
}
/** The key takes the next press only once the last answer has stood a moment. */
const settle = () => act(async () => vi.advanceTimersByTimeAsync(REVIEW_SETTLE_MS + 1));
const theSwitch = () => host.querySelector<HTMLElement>('[data-testid="venue-one-click"] [role="switch"]')!;

describe('one-click trading on perpetuals', () => {
  // Catches: the switch found on, or switched on without the sentence that says what changes; every order must keep its review until then.
  it('is off until the person accepts what it says, and switched off again the review is back', async () => {
    kept = { version: 0, value: null };
    await draw();
    await limit();
    expect(theSwitch().getAttribute('aria-checked')).toBe('false');
    await press(theKey());
    expect(review()).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
    await press(named(review()!, 'Back'));

    await press(theSwitch());
    const asks = document.querySelector<HTMLElement>('[data-testid="venue-one-click-ask"]')!;
    expect(asks.textContent).toContain(
      'one press on it sends your limit order, up to $10,000, straight to the exchange without the review',
    );
    expect(kept.value).toBeNull();
    await press(named(asks, 'Turn it on'));
    expect(kept.value).toMatchObject({ on: true, agreement: PERP_ONE_CLICK_AGREEMENT });

    await press(theSwitch());
    expect(kept.value).toMatchObject({ on: false });
    await press(theKey());
    expect(review()).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: ⌘K switching it on without the sentence that says what changes, or offering it before the kept choice is read.
  it('from ⌘K it is the same press: it asks before it goes on, and goes off at once', async () => {
    kept = { version: 0, value: null };
    let values: CommandValues = {};
    const publish = (next: CommandValues | ((was: CommandValues) => CommandValues)) => {
      values = typeof next === 'function' ? next(values) : next;
    };
    await act(async () => root.render(<CommandSource.Provider value={publish}>{tree(STATUS)}</CommandSource.Provider>));
    expect(values.oneClick).toBe('off');
    await act(async () => pressOneClick());
    expect(kept.value).toBeNull();
    await press(named(document.querySelector('[data-testid="venue-one-click-ask"]')!, 'Turn it on'));
    expect(kept.value).toMatchObject({ on: true, agreement: PERP_ONE_CLICK_AGREEMENT });
    expect(values.oneClick).toBe('on');
    await act(async () => pressOneClick());
    expect(kept.value).toMatchObject({ on: false });
    await act(async () => root.render(null));
    expect(values.oneClick).toBeNull();
  });

  // Catches: spot's agreement, given to other words, sending a perpetuals order without its review.
  it('stays off on an agreement given for spot', async () => {
    kept = { version: 1, value: agreed(TRADE_INSTANT_AGREEMENT) };
    await draw();
    await limit();
    await press(theKey());
    expect(run).not.toHaveBeenCalled();
    expect(review()).not.toBeNull();
  });

  // Catches: the wrong price, size or side going out, or the service not being told to hold it to the largest order.
  it('sends exactly the order on the ticket, once, and says on the key what the press does', async () => {
    await draw();
    await limit('58000', '0.01');
    expect(theKey().textContent?.trim()).toBe('Open long now');
    expect(ticket().textContent).toContain('One press sends when the key ends in “now”.');
    await press(theKey());
    expect(review()).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
    const [intent, options] = run.mock.calls[0]!;
    expect(intent).toMatchObject({ symbol: 'BTC-PERP', side: 'buy', type: 'limit', price: '58000', amount: '0.01' });
    expect(options).toMatchObject({ instant: true, instantMaxQuote: '10000', reviewedAt: expect.any(String) });
  });

  // Catches: a double press, a held Enter key or an impatient second press sending the order twice. Each press has a key of its own, so the service can't tell.
  it('a second press sends nothing while the first is checked, on its way, or just answered', async () => {
    let answer!: (result: ActionResult) => void;
    run.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await draw();
    await limit();
    await act(async () => {
      theKey().click();
      theKey().click();
      ticketField('Price').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await press(theKey());
    expect(run).toHaveBeenCalledTimes(1);
    await act(async () => answer({ kind: 'refused', code: 'trade.test', message: 'TEST refused', beforeWallet: false }));
    await press(theKey());
    expect(run).toHaveBeenCalledTimes(1);
    expect(review()).toBeNull();
  });

  // Catches: an order nobody answered for shown as placed, or the next press sending another one on top of it unseen.
  it('says an unanswered order is unanswered, keeps the ticket, and the next press opens the review', async () => {
    run.mockResolvedValue(unanswered);
    await draw();
    await limit();
    await press(theKey());
    expect(ticket().textContent).not.toMatch(/accepted|placed/i);
    expect(ticketField('Size (BTC)').value).toBe('0.01');
    expect(theKey().textContent?.trim()).toBe('Review long');
    await settle();
    await press(theKey());
    expect(run).toHaveBeenCalledTimes(1);
    expect(review()).not.toBeNull();
  });

  // Catches: a refused order shown as placed, and a thrown send shown as refused although it may have arrived.
  it('shows a refusal in its own words, and a send that broke off as not known', async () => {
    run.mockResolvedValueOnce({ kind: 'refused', code: 'trade.test', message: 'TEST margin is short', beforeWallet: false });
    await draw();
    await limit();
    await press(theKey());
    expect(ticket().textContent).toContain('TEST margin is short');
    await settle();
    run.mockRejectedValueOnce(new Error('TEST broke off'));
    await press(theKey());
    expect(run).toHaveBeenCalledTimes(2);
    expect(theKey().textContent?.trim()).toBe('Review long');
  });

  // Catches: the order going out although something only the review says or asks still stands.
  it.each([
    ['a market order', async () => (await chooseType('Market'), await type('Size (BTC)', '0.01')), undefined],
    ['one step over the largest order', () => limit('58000', '0.173'), undefined],
    ['a sell worth more at the bid than at its own price', () => limit('50000', '0.18', 'Short'), undefined],
    ['a best price older than its limit', () => limit(), () => void (ageMs = 20_001)],
    ['no bid to value a sell at', () => limit('61000', '0.01', 'Short'), () => void (book = { bid: null, ask: '60010' })],
    [
      'a daily loss limit that is set and not counted',
      () => limit(),
      () => void (risk = { dailyLoss: { status: 'ready', data: UNCOUNTED } }),
    ],
    [
      'a daily loss limit that can’t be read',
      () => limit(),
      () => void (risk = { dailyLoss: { status: 'unavailable', reason: 'unreachable' } }),
    ],
  ])('opens the review for %s', async (_says, fill, before) => {
    before?.();
    await draw();
    await fill();
    await press(theKey());
    expect(run).not.toHaveBeenCalled();
    expect(review()).not.toBeNull();
  });

  // Catches: one press sending an order on a market with a margin account of its own (#16788) before the exchange has said that it is
  // covered, or after it went silent again between the press and the send.
  it('sends nothing while the exchange hasn’t said that the market’s own margin covers it', async () => {
    const reads = { ...STATUS, walletReads: { baseUrl: 'https://api.hyperliquid-testnet.xyz', perpDexs: [] } };
    market = OWN_MARGIN;
    await draw(reads);
    await limit();
    expect(theKey().disabled).toBe(true);
    await act(
      async () => void ticketField('Price').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })),
    );
    expect(preview).not.toHaveBeenCalled();
    room = { margin: '100', size: '0.016' };
    await draw(reads);
    expect(theKey().textContent?.trim()).toBe('Open long now');
    const answers = preview.getMockImplementation()!;
    let answer!: () => void;
    preview.mockImplementation(() => new Promise((resolve) => (answer = () => resolve(answers()))));
    await press(theKey());
    room = null;
    await draw(reads);
    await act(async () => answer());
    expect(run).not.toHaveBeenCalled();
    expect(named(review()!, 'Open long').disabled).toBe(true);
  });

  // Catches: a click on a price or a stray letter key sending an order, though nothing there says that a press sends.
  it.each(['chart-price', 'trading-key'])('a press on the %s opens the review, with the switch on', async (from) => {
    await draw();
    await limit();
    await press(host.querySelector<HTMLElement>(`[data-testid="${from}"]`)!);
    expect(review()).not.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: an order that is exactly at the largest one being refused its one press, or the edge moving by rounding.
  it('sends an order worth exactly the largest one', async () => {
    await draw();
    await limit('50000', '0.2');
    await press(theKey());
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Catches: this page still sending after the person switched it off on another device, or while that can't be read.
  it.each([
    ['switched off on another device', () => void (kept = { version: 2, value: { on: false, agreement: null, agreedAt: null } })],
    ['no longer readable', () => void call.mockResolvedValue({ ok: false, reason: 'unreachable', message: 'TEST' })],
  ])('opens the review once the switch is %s', async (_says, change) => {
    await draw();
    await limit();
    change();
    await press(theKey());
    expect(run).not.toHaveBeenCalled();
    expect(review()).not.toBeNull();
  });

  // Catches: the service asking for the review after all, and the desk showing a dead refusal instead of opening it.
  it('opens the review with the same order when the service won’t take it at one press', async () => {
    run.mockResolvedValue({ kind: 'refused', code: 'trade.instant_over_cap', message: 'TEST', beforeWallet: true });
    await draw();
    await limit();
    await press(theKey());
    expect(review()).not.toBeNull();
    expect(review()!.textContent).toContain('58,000');
  });

  // Catches: closing made harder: a reached or unread limit must never hold back a reduce-only order.
  it('sends a reduce-only limit order at one press, whatever the account’s own limits say', async () => {
    held = [LONG];
    risk = { dailyLoss: { status: 'unavailable', reason: 'unreachable' } };
    await draw();
    await limit('61000', '0.05', 'Short');
    const only = ticket().querySelector<HTMLElement>('input[data-pdt-least="exits"]')!;
    await press(only);
    await press(theKey());
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ side: 'sell', reduceOnly: true, amount: '0.05' });
  });
});
