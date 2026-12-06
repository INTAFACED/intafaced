// @vitest-environment happy-dom
// A trader with no wallet connected (so no trading session) sees the futures order form, never an empty space:
// size, leverage, margin and fee. The desk shows the order form with the venue's fee rates and one clear
// action, connect the wallet, before any session exists. The figures below are TEST.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const world = vi.hoisted(() => ({
  markets: [] as unknown[],
  owner: null as string | null,
  wallets: [] as { info: { uuid: string; name: string } }[],
  connect: vi.fn(),
  switchNetwork: vi.fn(),
  wrongNetwork: false,
  run: vi.fn(),
  leverageChange: null as unknown,
}));

// The daily loss limit's read (J-derivatives-35) needs a session, which this desk has none of: the limit reads as off.
vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    if (key === 'venue-markets') return { data: { asOf: '2026-11-27T00:00:00Z', value: world.markets }, failure: null, reload: vi.fn() };
    if (key.startsWith('best:'))
      return {
        data: { asOf: '2026-11-27T00:00:00Z', value: { symbol: 'BTC-PERP', bid: '62600', ask: '62620' }, slippageCapBps: { known: false } },
        failure: null,
        reload: vi.fn(),
      };
    if (key.startsWith('levchg:') && world.leverageChange)
      return { data: { asOf: '2026-11-27T00:00:00Z', value: world.leverageChange }, failure: null, reload: vi.fn() };
    return { data: null, failure: null, reload: vi.fn() };
  },
}));

vi.mock('../../../features/protocol', async (original) => {
  const real = await original<typeof import('../../../features/protocol')>();
  return {
    ...real,
    useWallet: () =>
      world.wrongNetwork
        ? {
            status: 'connected',
            address: '0x1111111111111111111111111111111111111111',
            chainId: 84532,
            guard: { ok: false, code: 'chain_mismatch', configured: 421614, observed: 84532 },
            wallets: world.wallets,
            connect: world.connect,
            switchNetwork: world.switchNetwork,
            problem: null,
          }
        : { status: 'disconnected', address: null, wallets: world.wallets, connect: world.connect, problem: null },
  };
});

vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <div data-testid="venue-wallet" />,
    useOwner: () => world.owner,
    useVenueAccount: () => ({
      balances: { data: null, failure: null, reload: vi.fn() },
      positions: { data: null, failure: null, reload: vi.fn() },
      openOrders: { data: null, failure: null, reload: vi.fn() },
      fills: { data: null, failure: null, reload: vi.fn() },
    }),
    useVenueActions: () => ({ run: world.run, resend: vi.fn() }),
    useVenueApi: () => ({}),
  };
});

vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
// The venue header's email notice asks identity once; never answered here, so it stays hidden and nothing else is asked.
const quietApi = { call: () => new Promise(() => {}) };
vi.mock('../../../features/session', () => ({ useApi: () => ({}), useSession: () => ({ api: quietApi, userId: 'u1' }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' }, reload: vi.fn() }) }));
vi.mock('./VenueAccount', () => ({ VenueAccount: () => null }));
vi.mock('./VenueFunding', () => ({ VenueFunding: () => null }));
vi.mock('./VenueRisk', () => ({ VenueCollateral: () => null, VenueTiers: () => null }));
vi.mock('./VenueRoutes', () => ({ RoutedReview: () => null, VenueRoutes: () => null }));
vi.mock('../desk/VenueMarketData', () => ({ VenueMarketPanel: () => null }));

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'partner-sandbox' },
  chainId: 421614,
  builder: null,
  test: true,
  routes: false,
  tradesSignedBy: 'session_key',
};

const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['cross', 'isolated'],
  maxLeverageBps: 400000,
  tickSize: '1',
  lotSize: '0.00001',
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '62620' },
  funding: { known: false },
};

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  world.markets = [BTC];
  world.wallets = [];
  world.owner = null;
  world.connect.mockReset();
  world.switchNetwork.mockReset();
  world.wrongNetwork = false;
  world.run.mockReset();
  world.leverageChange = null;
});

afterEach(() => {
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
    mounted.render(<VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />),
  );
}

function type(label: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(`[data-testid="venue-ticket-preview"] input[aria-label="${label}"]`);
  expect(input, label).not.toBeNull();
  act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input, value);
    input!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

// The perp desk's frame: the ticket, and the ladder's keys (screens/trade/perps/PerpsChart) as two plain buttons.
function renderFramed() {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <VenueFuturesDesk
        mode={{ mode: 'on', status: STATUS, reload: vi.fn() }}
        symbol="BTC-PERP"
        frame={(parts) => (
          <>
            {parts.ticket}
            <button
              type="button"
              data-testid="ladder-ask"
              onClick={() => parts.toTicketOn(parts.market)('buy', { size: '0.006', price: '60010' })}
            />
            <button type="button" data-testid="ladder-short" onClick={() => parts.toTicketOn(parts.market)('sell', { size: '0.006' })} />
            <button type="button" data-testid="key-buy-limit" onClick={() => parts.keys.trade('buy', 'limit')} />
            <button type="button" data-testid="key-sell-market" onClick={() => parts.keys.trade('sell', 'market')} />
            <button type="button" data-testid="key-size" onClick={() => parts.keys.focusSize()} />
          </>
        )}
      />,
    ),
  );
}

const previewInput = (label: string) =>
  host.querySelector<HTMLInputElement>(`[data-testid="venue-ticket-preview"] input[aria-label="${label}"]`);

describe('the ladder feeds the order form before any wallet (#12311)', () => {
  it('a price click carries its price and the ladder size into the form, as a limit there', () => {
    renderFramed();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="ladder-ask"]')!.click());
    expect(previewInput('Size (BTC)')?.value).toBe('0.006');
    expect(previewInput('Price')?.value).toBe('60010');
    // 0.006 BTC at 60,010: 360.06 USDC; under the best ask of 62,620 it rests, so the 1.5 bps maker rate: 0.054009.
    const summary = host.querySelector('[data-testid="venue-ticket-preview-summary"]')!.textContent;
    expect(summary).toContain('360.06');
    expect(summary).toContain('0.054009');
  });

  it('a picked price cleared from its field is a market order again, at the best ask', () => {
    renderFramed();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="ladder-ask"]')!.click());
    type('Price', '');
    // 0.006 BTC at the best ask of 62,620: 375.72 USDC, at the 4.5 bps taker rate.
    expect(host.querySelector('[data-testid="venue-ticket-preview-summary"]')!.textContent).toContain('375.72');
  });

  it('Short carries the ladder size and the side, and no price', () => {
    renderFramed();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="ladder-short"]')!.click());
    expect(previewInput('Size (BTC)')?.value).toBe('0.006');
    expect(previewInput('Price')).toBeNull();
    const pressed = [...host.querySelectorAll('[data-testid="venue-ticket-preview"] [aria-pressed="true"]')];
    expect(pressed.map((x) => x.textContent)).toEqual(['Short']);
  });

  it('on a market the venue takes no limit on, the price click says why it was not carried', () => {
    world.markets = [{ ...BTC, orderTypes: ['market'] }];
    renderFramed();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="ladder-ask"]')!.click());
    expect(previewInput('Size (BTC)')?.value).toBe('0.006');
    expect(previewInput('Price')).toBeNull();
    expect(host.querySelector('[data-testid="venue-ticket-preview"] [role="alert"]')?.textContent).toContain('60010');
  });
});

describe("the desk's trading keys reach the order form before any wallet", () => {
  const click = (id: string) => act(() => host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click());

  it('a limit buy key puts Long and a limit at the best ask; a market sell key puts Short and no price', () => {
    renderFramed();
    click('key-buy-limit');
    expect(previewInput('Price')?.value).toBe('62620');
    const pressed = () =>
      [...host.querySelectorAll('[data-testid="venue-ticket-preview"] [aria-pressed="true"]')].map((x) => x.textContent);
    expect(pressed()).toEqual(['Long']);
    click('key-sell-market');
    expect(previewInput('Price')).toBeNull();
    expect(pressed()).toEqual(['Short']);
  });

  it('on a market the venue takes no limit on, the limit key says so and carries no price', () => {
    world.markets = [{ ...BTC, orderTypes: ['market'] }];
    renderFramed();
    click('key-buy-limit');
    expect(previewInput('Price')).toBeNull();
    expect(host.querySelector('[data-testid="venue-ticket-preview"] [role="alert"]')?.textContent).toContain(
      'takes no Limit orders on BTC-PERP',
    );
  });

  it('the size key puts focus on the size field', () => {
    renderFramed();
    click('key-size');
    expect(document.activeElement).toBe(previewInput('Size (BTC)'));
  });
});

describe('the futures order form before any wallet or session', () => {
  it('shows size, leverage, the order value, margin and fee at the venue rates, and one action: make a wallet', () => {
    render();
    const form = host.querySelector('[data-testid="venue-ticket-preview"]');
    expect(form).not.toBeNull();
    expect(form!.textContent).toContain('Long');
    expect(form!.textContent).toContain('Short');
    type('Size (BTC)', '0.01');
    type('Leverage (times)', '5');
    const summary = form!.querySelector('[data-testid="venue-ticket-preview-summary"]')!.textContent;
    // 0.01 BTC at the best ask 62,620: 626.2 USDC; at 5x, 125.24 margin; at the 4.5 bps taker rate, 0.28179 fee.
    expect(summary).toContain('626.2');
    expect(summary).toContain('Margin at 5x');
    expect(summary).toContain('125.24');
    expect(summary).toContain('0.28179');
    expect(form!.querySelector('[data-testid="venue-ticket-preview-fees"]')!.textContent).toContain('0.045%');
    expect(form!.querySelector('[data-testid="venue-ticket-preview-fees"]')!.textContent).toContain('0.015%');
    // The one action: no wallet in this browser, so make one; nothing claims an order can be placed yet.
    const actions = form!.querySelectorAll('[data-testid="venue-ticket-preview-go"]');
    expect(actions).toHaveLength(1);
    expect(actions[0]!.getAttribute('href')).toBe('/wallet/embedded');
    expect(form!.textContent).toContain('start a trading session');
  });

  it('with a wallet in this browser, the one action connects it', () => {
    world.wallets = [{ info: { uuid: 'w1', name: 'INTAFACED wallet' } }];
    render();
    const go = host.querySelector<HTMLButtonElement>('[data-testid="venue-ticket-preview-go"]');
    expect(go?.textContent).toContain('INTAFACED wallet');
    act(() => go!.click());
    expect(world.connect).toHaveBeenCalledWith(world.wallets[0]);
  });

  it('a wallet connected on another network than the venue’s is switched, never connected again', () => {
    world.wallets = [{ info: { uuid: 'w1', name: 'INTAFACED wallet (TEST)' } }];
    world.wrongNetwork = true;
    render();
    const go = host.querySelector<HTMLButtonElement>('[data-testid="venue-ticket-preview-go"]');
    expect(go?.textContent).toBe('Switch your wallet to the venue’s network to trade');
    act(() => go!.click());
    expect(world.switchNetwork).toHaveBeenCalledTimes(1);
    expect(world.connect).not.toHaveBeenCalled();
  });

  it('leverage above the venue maximum is refused in words, and the summary waits', () => {
    render();
    type('Size (BTC)', '0.01');
    type('Leverage (times)', '41');
    const form = host.querySelector('[data-testid="venue-ticket-preview"]')!;
    expect(form.querySelector('[role="alert"]')?.textContent).toContain('40x');
    expect(form.querySelector('[data-testid="venue-ticket-preview-summary"]')!.textContent).not.toContain('Margin at 41x');
  });

  it('with a wallet but no live trading session, starting one comes first and the ticket cannot be sent', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    render();
    expect(host.querySelector('[data-testid="venue-ticket-preview"]')).toBeNull();
    const session = host.querySelector('[data-testid="venue-session"]');
    const ticket = host.querySelector('[data-testid="venue-ticket"]');
    expect(session).not.toBeNull();
    expect(ticket).not.toBeNull();
    // The session panel sits before the ticket, and the ticket's Review waits for it.
    expect(session!.compareDocumentPosition(ticket!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const review = [...ticket!.querySelectorAll('button')].find((b) => b.textContent === 'Review long');
    expect(review?.disabled).toBe(true);
    // The ticket says why beside it, and its key brings the session panel into view.
    const waits = ticket!.querySelector('[data-testid="venue-ticket-waits-session"]');
    expect(waits?.textContent).toBe('Review opens once your trading session has started. Go to the trading session');
    const scrolled = vi.fn();
    (session as HTMLElement).scrollIntoView = scrolled;
    act(() => waits!.querySelector('button')!.click());
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it('with no account the venue names no rate of its own: the fee waits for review, never a guessed one', () => {
    world.markets = [{ ...BTC, takerFeeBps: { known: false }, makerFeeBps: { known: false } }];
    render();
    type('Size (BTC)', '0.01');
    const form = host.querySelector('[data-testid="venue-ticket-preview"]')!;
    expect(form.querySelector('[data-testid="venue-ticket-preview-fees"]')!.textContent).toContain('by your fee tier on the venue');
    const summary = form.querySelector('[data-testid="venue-ticket-preview-summary"]')!.textContent;
    expect(summary).toContain('626.2');
    expect(summary).toMatch(/Opening fee\s*At review/);
  });
});

// J-derivatives-05 #4, J-derivatives-21 #3, J-derivatives-27 #3: the Order panel's leverage setting shows the
// venue's cap beside the box, refuses a leverage above it naming the cap before anything else is asked, and states the
// margin difference on an open position before the setting is signed.
describe('the leverage setting beside the order form', () => {
  const margin = () => host.querySelector<HTMLElement>('[data-testid="venue-margin"]')!;
  function typeLeverage(value: string) {
    const input = margin().querySelector<HTMLInputElement>('input[aria-label="Leverage (times)"]');
    expect(input).not.toBeNull();
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(input, value);
      input!.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  async function sign() {
    const button = [...margin().querySelectorAll('button')].find((b) => b.textContent === 'Sign this leverage setting')!;
    await act(async () => button.click());
  }

  it('shows the cap the venue publishes beside the box', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    render();
    expect(margin().querySelector('[data-testid="venue-leverage-cap"]')?.textContent).toBe(
      'Up to 40x: the cap the venue publishes for BTC-PERP.',
    );
  });

  it('above the cap, with no trading session, is refused naming the cap before anything is asked', async () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    render();
    typeLeverage('50');
    await sign();
    expect(margin().querySelector('[role="alert"]')?.textContent).toBe(
      '50x is above the venue’s cap: BTC-PERP allows at most 40x. Nothing was signed or sent.',
    );
    expect(world.run).not.toHaveBeenCalled();
    expect(margin().querySelector('[data-testid="venue-outcome"]')).toBeNull();
  });

  it('within the cap with no trading session, the refusal is ours, never called the venue’s', async () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.run.mockResolvedValue({
      kind: 'refused',
      code: 'trade.venue_session_needed',
      message: 'Start a trading session first: your wallet cannot sign orders on this venue’s network. Nothing was signed or sent.',
      beforeWallet: true,
    });
    render();
    typeLeverage('40');
    await sign();
    expect(world.run).toHaveBeenCalledTimes(1);
    const outcome = margin().querySelector('[data-testid="venue-outcome"]')?.textContent ?? '';
    expect(outcome).toBe(
      'Start a trading session first: your wallet cannot sign orders on this venue’s network. Nothing was signed or sent.',
    );
    expect(outcome).not.toContain('The venue refused it');
  });

  it('on an open position, states the venue’s margin difference before the setting is signed', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.leverageChange = {
      symbol: 'BTC-PERP',
      leverageBps: 50_000,
      marginMode: 'isolated',
      maxLeverageBps: 400_000,
      positionSize: '0.01',
      marginNow: '62.62',
      marginAfter: '125.24',
      difference: '62.62',
    };
    render();
    typeLeverage('5');
    const diff = margin().querySelector('[data-testid="venue-leverage-difference"]')!;
    expect(diff.querySelector('[data-line="margin-now"]')?.textContent).toBe('62.62');
    expect(diff.querySelector('[data-line="margin-after"]')?.textContent).toBe('125.24');
    expect(diff.querySelector('[data-line="difference"]')?.textContent).toBe('Posted from your free balance when you sign: 62.62');
    expect(world.run).not.toHaveBeenCalled();
  });
});
