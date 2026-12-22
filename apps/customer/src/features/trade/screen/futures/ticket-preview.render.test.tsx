// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenuePosition, VenueUp } from '../../venue-api';
import { VenueFuturesDesk } from './VenueFuturesDesk';
import { flatFrame } from './flat-frame.test-util';
import { deskAskWaiting } from '../../../../shared/desk-ask';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
const SUMMARY = {
  asset: 'USDC',
  equity: '5000',
  free: '5000',
  withdrawable: '5000',
  usedMargin: '0',
  maintenanceMargin: '0',
  marginRatio: { known: false },
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const world = {
  markets: [] as unknown[],
  owner: null as string | null,
  wallets: [] as { info: { uuid: string; name: string } }[],
  connect: vi.fn(),
  switchNetwork: vi.fn(),
  wrongNetwork: false,
  run: vi.fn(),
  leverageChange: null as unknown,
  leverageSet: null as unknown,
  crossAvailable: null as string | null,
  positions: null as VenuePosition[] | null,
  builder: null as VenueUp['builder'],
  balances: null as { asset: string; free: string; locked: string; total: string }[] | null,
};
const EMPTY_READ = { data: null, failure: null, reload: vi.fn() };
const quietApi = { call: () => new Promise(() => {}) };
vi.mock('../desk/VenueMarketData', () => ({ VenueMarketPanel: () => null, TAPE_ROWS: 20 }));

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
  sessionStorage.clear();
  world.markets = [BTC];
  world.wallets = [];
  world.owner = null;
  world.connect.mockReset();
  world.switchNetwork.mockReset();
  world.wrongNetwork = false;
  world.run.mockReset();
  world.leverageChange = null;
  world.leverageSet = null;
  world.crossAvailable = null;
  world.positions = null;
  world.builder = null;
  world.balances = null;
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
  sessionStorage.clear();
});

function render() {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner={world.owner}
        wallet={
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
            : { status: 'disconnected', address: null, wallets: world.wallets, connect: world.connect, problem: null }
        }
        risk
        resource
        actions={{ run: world.run, resend: vi.fn() }}
        api={{}}
        account={{
          balances: world.balances
            ? { data: { asOf: '2026-11-27T00:00:00Z', value: world.balances }, failure: null, reload: vi.fn() }
            : EMPTY_READ,
          positions: world.positions
            ? { data: { asOf: '2026-11-27T00:00:00Z', value: world.positions }, failure: null, reload: vi.fn() }
            : EMPTY_READ,
          openOrders: EMPTY_READ,
          fills: EMPTY_READ,
        }}
        read={(_fn: unknown, key: string) => {
          if (key === 'venue-markets')
            return { data: { asOf: '2026-11-27T00:00:00Z', value: world.markets }, failure: null, reload: vi.fn() };
          if (key.startsWith('best:'))
            return {
              data: {
                asOf: '2026-11-27T00:00:00Z',
                value: { symbol: 'BTC-PERP', bid: '62600', ask: '62620' },
                slippageCapBps: { known: false },
              },
              failure: null,
              reload: vi.fn(),
            };
          if (key.startsWith('lev:') && world.leverageSet)
            return { data: { asOf: '2026-11-27T00:00:00Z', value: world.leverageSet }, failure: null, reload: vi.fn() };
          if (key.startsWith('levchg:') && world.leverageChange)
            return { data: { asOf: '2026-11-27T00:00:00Z', value: world.leverageChange }, failure: null, reload: vi.fn() };
          if (key.startsWith('perps-account-summary:') && world.crossAvailable)
            return {
              data: { asOf: '2026-11-27T00:00:00Z', value: { ...SUMMARY, crossAvailable: { known: true, value: world.crossAvailable } } },
              failure: null,
              reload: vi.fn(),
            };
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: quietApi, userId: 'u1' }}>
          <VenueFuturesDesk
            mode={{ mode: 'on', status: { ...STATUS, builder: world.builder }, reload: vi.fn() }}
            symbol="BTC-PERP"
            frame={flatFrame}
          />
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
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

function renderFramed() {
  root = createRoot(host);
  const mounted = root;
  act(() =>
    mounted.render(
      <TestVenueProvider
        owner={world.owner}
        wallet={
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
            : { status: 'disconnected', address: null, wallets: world.wallets, connect: world.connect, problem: null }
        }
        risk
        resource
        actions={{ run: world.run, resend: vi.fn() }}
        api={{}}
        account={{ balances: EMPTY_READ, positions: EMPTY_READ, openOrders: EMPTY_READ, fills: EMPTY_READ }}
        read={(_fn: unknown, key: string) => {
          if (key === 'venue-markets')
            return { data: { asOf: '2026-11-27T00:00:00Z', value: world.markets }, failure: null, reload: vi.fn() };
          if (key.startsWith('best:'))
            return {
              data: {
                asOf: '2026-11-27T00:00:00Z',
                value: { symbol: 'BTC-PERP', bid: '62600', ask: '62620' },
                slippageCapBps: { known: false },
              },
              failure: null,
              reload: vi.fn(),
            };
          if (key.startsWith('lev:') && world.leverageSet)
            return { data: { asOf: '2026-11-27T00:00:00Z', value: world.leverageSet }, failure: null, reload: vi.fn() };
          if (key.startsWith('levchg:') && world.leverageChange)
            return { data: { asOf: '2026-11-27T00:00:00Z', value: world.leverageChange }, failure: null, reload: vi.fn() };
          return { data: null, failure: null, reload: vi.fn() };
        }}
      >
        <TestSessionProvider value={{ api: quietApi, userId: 'u1' }}>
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
                <button
                  type="button"
                  data-testid="ladder-short"
                  onClick={() => parts.toTicketOn(parts.market)('sell', { size: '0.006' })}
                />
                <button type="button" data-testid="key-buy-limit" onClick={() => parts.keys.trade('buy', 'limit')} />
                <button type="button" data-testid="key-sell-market" onClick={() => parts.keys.trade('sell', 'market')} />
                <button type="button" data-testid="key-size" onClick={() => parts.keys.focusSize()} />
                <button type="button" data-testid="key-close" onClick={() => parts.keys.closePosition()} />
                <button type="button" data-testid="key-cancel" onClick={() => parts.keys.cancelOrders()} />
                <button type="button" data-testid="key-flatten" onClick={() => parts.keys.holdFlatten()} />
              </>
            )}
          />
        </TestSessionProvider>
      </TestVenueProvider>,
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
    const summary = host.querySelector('[data-testid="venue-ticket-preview-summary"]')!.textContent;
    expect(summary).toContain('360.06');
    expect(summary).toContain('Venue fee, as maker 0.015%0.0541 USDC');
  });

  it('a picked price cleared from its field is a market order again, at the best ask', () => {
    renderFramed();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="ladder-ask"]')!.click());
    type('Price', '');
    expect(host.querySelector('[data-testid="venue-ticket-preview-summary"]')!.textContent).toContain('375.72');
  });

  it('Short carries the ladder size and the side, and no price', () => {
    renderFramed();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="ladder-short"]')!.click());
    expect(previewInput('Size (BTC)')?.value).toBe('0.006');
    expect(previewInput('Price')).toBeNull();
    const pressed = [...host.querySelectorAll('[data-testid="venue-ticket-preview"] [aria-pressed="true"]')];
    expect(pressed.map((x) => x.textContent)).toEqual(['Short', 'Market']);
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
    expect(pressed()).toEqual(['Long', 'Limit']);
    click('key-sell-market');
    expect(previewInput('Price')).toBeNull();
    expect(pressed()).toEqual(['Short', 'Market']);
  });

  // Catches: a close, cancel or flatten key that says nothing without a wallet, or whose ask stays behind and opens a review once one is connected.
  it.each(['key-close', 'key-cancel', 'key-flatten'])(
    '%s says which step is missing, puts focus on it, and leaves nothing waiting',
    (id) => {
      world.wallets = [{ info: { uuid: 'w1', name: 'TEST wallet' } }];
      renderFramed();
      const said = () => host.querySelector('[data-testid="venue-ticket-preview"] [role="alert"]')?.textContent;
      expect(said()).toBeUndefined();
      click(id);
      expect(said()).toBe('Connect your wallet to trade on your venue account.');
      expect(document.activeElement?.textContent).toBe('Connect TEST wallet');
      expect(deskAskWaiting()).toBeNull();
      expect(world.run).not.toHaveBeenCalled();
    },
  );

  // Catches: a person whose wallet is connected, on another network, told to connect it.
  it('on another network the cancel key names the network and offers the switch', () => {
    world.wallets = [{ info: { uuid: 'w1', name: 'TEST wallet' } }];
    world.wrongNetwork = true;
    renderFramed();
    click('key-cancel');
    expect(host.querySelector('[data-testid="venue-ticket-preview"] [role="alert"]')?.textContent).toContain('another network');
    expect(document.activeElement?.textContent).toBe('Switch your wallet to the venue’s network to trade');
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
    expect(summary).toContain('626.2');
    expect(summary).toContain('Margin at 5×');
    expect(summary).toContain('125.24');
    expect(summary).toContain('0.2818 USDC');
    expect(form!.querySelector('[data-testid="venue-ticket-preview-fees"]')!.textContent).toContain('0.045%');
    expect(form!.querySelector('[data-testid="venue-ticket-preview-fees"]')!.textContent).toContain('0.015%');
    const actions = form!.querySelectorAll('[data-testid="venue-ticket-preview-go"]');
    expect(actions).toHaveLength(1);
    expect(actions[0]!.getAttribute('href')).toBe('/wallet/embedded');
    expect(form!.textContent).toContain('Your wallet holds your money and signs your orders. Your order waits here.');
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

  it('J-derivatives-01 #6 (#14642): before any wallet, a typed size shows a liquidation price, with its condition', () => {
    world.markets = [{ ...BTC, maintenanceMarginRate: { known: true, value: '0.02' } }];
    render();
    type('Size (BTC)', '0.01');
    type('Leverage (times)', '5');
    const summary = host.querySelector('[data-testid="venue-ticket-preview-summary"]')!.textContent;
    expect(summary).toContain('Liquidation price51,348.4 USDC');
    expect(summary).toContain('If only this order’s margin backs it.');
    expect(summary).not.toContain('At review');
  });

  it('leverage above the venue maximum is refused in words, and the summary waits', () => {
    render();
    type('Size (BTC)', '0.01');
    type('Leverage (times)', '41');
    const form = host.querySelector('[data-testid="venue-ticket-preview"]')!;
    expect(form.querySelector('[role="alert"]')?.textContent).toContain('40x');
    expect(form.querySelector('[data-testid="venue-ticket-preview-summary"]')!.textContent).not.toMatch(/Margin at 41[x×]/);
  });

  it('with no account the venue names no rate of its own: the fee waits for review, never a guessed one', () => {
    world.markets = [{ ...BTC, takerFeeBps: { known: false }, makerFeeBps: { known: false } }];
    render();
    type('Size (BTC)', '0.01');
    const form = host.querySelector('[data-testid="venue-ticket-preview"]')!;
    expect(form.querySelector('[data-testid="venue-ticket-preview-fees"]')!.textContent).toContain('by your fee tier on the venue');
    const summary = form.querySelector('[data-testid="venue-ticket-preview-summary"]')!.textContent;
    expect(summary).toContain('626.2');
    expect(summary).toMatch(/Venue fee\s*At review/);
  });
});

describe('an order typed before any wallet', () => {
  // Catches: the typed size, price, side and leverage thrown away the moment the wallet connects, so a first order is typed twice.
  it('waits in the real ticket once the wallet connects, and is handed over once', () => {
    renderFramed();
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="ladder-ask"]')!.click());
    const short = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="venue-ticket-preview"] button')].find(
      (b) => b.textContent === 'Short',
    )!;
    act(() => short.click());
    type('Leverage (times)', '5');
    const remountAs = (owner: string | null) => {
      act(() => root!.unmount());
      world.owner = owner;
      render();
    };
    remountAs('0x1111111111111111111111111111111111111111');
    const ticket = host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
    const value = (selector: string) => ticket.querySelector<HTMLInputElement>(selector)?.value;
    expect(value('input[data-testid="perps-ticket-size"], [data-testid="perps-ticket-size"] input')).toBe('0.006');
    expect(value('input[data-testid="perps-ticket-price"], [data-testid="perps-ticket-price"] input')).toBe('60010');
    expect(value('input[aria-label="Leverage (times)"]')).toBe('5');
    expect(ticket.querySelector('[data-lit-part="sides"] [aria-pressed="true"]')?.textContent).toBe('Short');
    expect(world.run).not.toHaveBeenCalled();
    remountAs(null);
    expect(previewInput('Size (BTC)')?.value).toBe('');
  });
});

describe('a connected wallet with no money on the beta', () => {
  afterEach(() => vi.unstubAllGlobals());
  const go = () => host.querySelector('[data-testid="venue-ticket"] .xd-ticket-go');
  const holding = async (amount: string) => {
    const [recorded] = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 })).balances;
    world.balances = [{ ...recorded!, asset: 'USDC-PERP', free: amount, locked: '0', total: amount }];
  };

  // Catches: an empty account offered Review, which it can never pass, with the way to add money nowhere in the ticket.
  it('is offered the way to add it in the place of Review, over the desk it is on', async () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', []);
    world.owner = '0x1111111111111111111111111111111111111111';
    await holding('0');
    render();
    expect(go()?.querySelector('[data-testid="venue-ticket-add-funds"]')?.getAttribute('href')).toMatch(/\?(.*&)?open=account$/);
    expect(go()?.textContent).not.toContain('Review');
  });

  // Catches: a trader with money who is still told to deposit, because the step was read once and kept.
  it('meets Review as soon as money is there', async () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', []);
    world.owner = '0x1111111111111111111111111111111111111111';
    await holding('900');
    render();
    expect(go()?.querySelector('[data-testid="venue-ticket-add-funds"]')).toBeNull();
    expect(go()?.textContent).toContain('Review long');
  });
});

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

  it('on an open position, states the venue’s margin difference before the setting is signed', async () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    const [recorded] = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 })).positions;
    world.positions = [{ ...recorded!, symbol: 'BTC-PERP', size: '0.01' }];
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

describe('J-derivatives-01 #6: the leverage in force is one number, in the ticket', () => {
  const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
  const margin = () => host.querySelector<HTMLElement>('[data-testid="venue-margin"]')!;
  const box = () => margin().querySelector<HTMLInputElement>('input[aria-label="Leverage (times)"]')!;

  it('shows the venue’s 20x cross in the ticket, in the box, and in the Margin at line', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'cross' };
    render();
    const head = ticket().querySelector<HTMLElement>('[data-testid="venue-ticket-leverage"]');
    expect(head?.textContent).toContain('Cross · 20×');
    expect(head?.dataset.leverage).toBe('20');
    expect(box().value).toBe('20');
    const checked = margin().querySelector<HTMLInputElement>('input[type="radio"]:checked');
    expect(checked?.value).toBe('cross');
    expect(margin().querySelector('[data-testid="venue-leverage-unsigned"]')).toBeNull();

    for (const [id, value] of [
      ['perps-ticket-size', '0.01'],
      ['perps-ticket-price', '62600'],
    ]) {
      const field = ticket().querySelector<HTMLInputElement>(`input[data-testid="${id}"], [data-testid="${id}"] input`)!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    const summary = ticket().querySelector('[data-testid="venue-ticket-summary"]')!.textContent;
    expect(summary).toContain('Margin at 20×');
    expect(summary).not.toMatch(/Margin at 10[x×]/);
  });

  it('a typed leverage not yet signed says the order still takes the one in force', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'cross' };
    render();
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), '10');
      box().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(margin().querySelector('[data-testid="venue-leverage-unsigned"]')?.textContent).toBe(
      'Orders take Cross · 20x until you sign Cross · 10x.',
    );
    expect(ticket().querySelector('[data-testid="venue-ticket-leverage"]')?.textContent).toContain('Cross · 20×');
  });

  it('before the venue answers, the ticket claims no leverage', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.leverageSet = null;
    render();
    expect(ticket().querySelector('[data-testid="venue-ticket-leverage"]')).toBeNull();
  });
});

describe('issue 15813: leverage set at the head of the ticket, its margin before it is signed, a stop past liquidation flagged', () => {
  const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
  const field = (selector: string) => ticket().querySelector<HTMLInputElement>(selector)!;
  const typeIn = (input: HTMLInputElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const order = () => {
    typeIn(field('input[data-testid="perps-ticket-size"], [data-testid="perps-ticket-size"] input'), '0.01');
    typeIn(field('input[data-testid="perps-ticket-price"], [data-testid="perps-ticket-price"] input'), '62600');
  };
  const summary = () => ticket().querySelector('[data-testid="venue-ticket-summary"]')!.textContent;

  // Catches: the leverage setting moving back below the wallet and session blocks; the other leverage tests find it anywhere on the desk.
  it('the leverage box and margin mode sit in the order ticket, before the wallet', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'cross' };
    render();
    const margin = host.querySelector<HTMLElement>('[data-testid="venue-margin"]');
    expect(margin).not.toBeNull();
    expect(ticket().contains(margin)).toBe(true);
    expect(
      margin!.compareDocumentPosition(host.querySelector('[data-testid="venue-wallet"]')!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(margin!.querySelector('input[aria-label="Leverage (times)"]')).not.toBeNull();
    expect(margin!.querySelectorAll('input[type="radio"]').length).toBe(2);
  });

  // Catches: the cost block quoting the signed 20x while 5x is typed, or the venue's silence on a difference shown where no position is held; no other test types a leverage and reads the ticket's figures.
  it('a typed 5x, not yet signed, prices the margin at 5x and says it waits for the signature', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'cross' };
    render();
    order();
    expect(summary()).toContain('Margin at 20×');
    typeIn(host.querySelector<HTMLInputElement>('[data-testid="venue-margin"] input[aria-label="Leverage (times)"]')!, '5');
    expect(summary()).toContain('Margin at 5×, once you sign it');
    expect(summary()).not.toMatch(/Margin at 20[x×]/);
    expect(summary()).toContain('125.2');
    expect(ticket().querySelector('[data-line="no-difference"]')).toBeNull();
    expect(world.run).not.toHaveBeenCalled();
  });

  // Catches: a first order with no leverage set and none typed priced at the box's suggested 10x, holding Review on a margin shortfall the venue never states (J-wallet-22 #4).
  it('with no leverage set and none typed, the ticket prices no margin', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.leverageSet = null;
    render();
    order();
    expect(summary()).not.toContain('Margin at');
  });

  // Catches: a stop that can never trigger, past the estimated liquidation price, going unflagged until the venue liquidates; the exit checks only compare the stop with the entry and the mark.
  it('a long’s stop loss at or below the estimated liquidation price is flagged before Review', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.markets = [{ ...BTC, maintenanceMarginRate: { known: true, value: '0.02' } }];
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'isolated' };
    render();
    order();
    const stop = field('input[aria-label="Stop loss (optional)"]');
    typeIn(stop, '1000');
    const flag = ticket().querySelector('[data-testid="venue-stop-past-liquidation"]');
    expect(flag?.getAttribute('role')).toBe('alert');
    expect(flag?.textContent).toMatch(
      /^Your stop loss at 1,?000 is at or below the estimated liquidation price, .+: the venue would liquidate this long before the stop triggers\.$/,
    );
    typeIn(stop, '62000');
    expect(ticket().querySelector('[data-testid="venue-stop-past-liquidation"]')).toBeNull();
    expect(world.run).not.toHaveBeenCalled();
  });

  // Catches: the ticket and its stop warning reading the liquidation of the new order alone while the trader adds to a long; only the drawn ticket joins the position, the figure and the warning.
  it('#16252: adding to an isolated long shows the whole position’s liquidation, and flags a stop past it', async () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.markets = [{ ...BTC, tickSize: '0.1', maintenanceMarginRate: { known: true, value: '0.005' } }];
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' };
    const [recorded] = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 })).positions;
    world.positions = [
      {
        ...recorded!,
        symbol: 'BTC-PERP',
        size: '0.246',
        entryPrice: '3001',
        markPrice: '3000',
        unrealisedPnl: '-0.246',
        marginMode: 'isolated',
        margin: '147.6492',
        leverageBps: 50_000,
        liquidationPrice: { known: true, value: '2415.8' },
      },
    ];
    render();
    typeIn(field('input[data-testid="perps-ticket-size"], [data-testid="perps-ticket-size"] input'), '0.1');
    typeIn(field('input[data-testid="perps-ticket-price"], [data-testid="perps-ticket-price"] input'), '2000');
    const row = [...ticket().querySelectorAll('[data-testid="venue-ticket-summary"] [data-slot="key-value-row"]')].find((r) =>
      r.textContent?.startsWith('Liquidation, est.'),
    );
    expect(row?.querySelector('dd bdi')?.textContent).toBe('2,182.9');
    expect(row?.querySelector('.lt-kv-note')?.textContent).toBe('For your whole position after this order');
    const stop = field('input[aria-label="Stop loss (optional)"]');
    typeIn(stop, '1800');
    expect(ticket().querySelector('[data-testid="venue-stop-past-liquidation"]')?.textContent).toContain('liquidation price, 2,182.9');
    typeIn(stop, '2300');
    expect(ticket().querySelector('[data-testid="venue-stop-past-liquidation"]')).toBeNull();
  });

  // Catches: a cross long told its stop comes after a liquidation that its account's free money keeps away, as if only the order's own margin backed it; only the account's own figure tells the two apart.
  it('a cross long’s stop is checked against what the whole account backs, and never against the order’s margin alone', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    const marginTiers = {
      known: true as const,
      value: [{ fromNotional: '0', maxLeverageBps: 400_000, maintenanceRate: '0.0125', maintenanceDeduction: '0' }],
    };
    world.markets = [{ ...BTC, marginTiers }];
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'cross' };
    const flagWith = (crossAvailable: string | null) => {
      world.crossAvailable = crossAvailable;
      render();
      order();
      typeIn(field('input[aria-label="Stop loss (optional)"]'), '58000');
      const flag = ticket().querySelector('[data-testid="venue-stop-past-liquidation"]')?.textContent ?? null;
      act(() => root!.unmount());
      root = null;
      return flag;
    };
    expect(flagWith('5000')).toBeNull();
    expect(flagWith(null)).toBeNull();
    expect(flagWith('32')).toContain('the venue would liquidate this long before the stop triggers');
  });

  // Catches: one cross order shown with two liquidation prices, the account's in the stop's warning and the order's own in the row below it; each figure is right by itself.
  it('a cross order has one liquidation price: the row and the stop’s warning both count the whole account', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    const marginTiers = {
      known: true as const,
      value: [{ fromNotional: '0', maxLeverageBps: 400_000, maintenanceRate: '0.0125', maintenanceDeduction: '0' }],
    };
    world.markets = [{ ...BTC, marginTiers }];
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'cross' };
    const shown = (crossAvailable: string | null) => {
      world.crossAvailable = crossAvailable;
      render();
      order();
      const row = () => summary().match(/Liquidation, est\.(.*)$/)?.[1] ?? '';
      const before = row();
      typeIn(field('input[aria-label="Stop loss (optional)"]'), '58000');
      const after = row();
      const warned = ticket()
        .querySelector('[data-testid="venue-stop-past-liquidation"]')
        ?.textContent?.match(/liquidation price, ([\d,.]+):/)?.[1];
      act(() => root!.unmount());
      root = null;
      expect(after).toBe(before);
      return { row: before, warned };
    };
    const short = shown('32');
    expect(short.warned).toMatch(/^[\d,.]+$/);
    expect(short.row.startsWith(short.warned!)).toBe(true);
    expect(short.row).toContain('With your whole account behind it');
    expect(shown('5000').row).toMatch(/^None: your whole account covers this order/);
    expect(shown(null).row).toBe('Not known yet: your whole account counts, and its figures aren’t read');
  });
});

describe('J-derivatives-08 #1, issue 14857: the funding rate on the ticket', () => {
  const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
  const summary = () => ticket().querySelector<HTMLElement>('[data-testid="venue-ticket-summary"]');
  const fundingLine = () => ticket().querySelector<HTMLElement>('[data-testid="venue-ticket-funding"]');
  const at = new Date(TEST_NOW_MS + 30 * 60_000 + 30_000).toISOString();
  const order = () => {
    for (const [id, value] of [
      ['perps-ticket-size', '0.01'],
      ['perps-ticket-price', '62600'],
    ]) {
      const field = ticket().querySelector<HTMLInputElement>(`input[data-testid="${id}"], [data-testid="${id}"] input`)!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
  };

  // Catches: the cost lines losing their funding line or naming the wrong payer for the side picked (a sign flip in who
  it('shows the rate, the next payment and that a short receives it at a positive rate', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    world.markets = [{ ...BTC, funding: { known: true, value: { rate: '0.0000125', intervalSeconds: 3600, nextFundingAt: at } } }];
    render();
    const short = [
      ...ticket().querySelectorAll<HTMLElement>('[data-lit-part="sides"] button, [data-lit-part="sides"] [role="radio"]'),
    ].find((b) => b.textContent === 'Short')!;
    act(() => short.click());
    order();
    expect(fundingLine()?.textContent).toBe('0.00125% / 1h');
    expect(fundingLine()!.closest('dd')?.textContent).toContain('Shorts receive at this rate. Next in 30m.');
  });

  // Catches: an unpublished rate drawn as 0% or dropped silently from the cost lines; the market's funding is a
  it('says the rate is not published where the venue publishes none, never a zero', () => {
    world.owner = '0x1111111111111111111111111111111111111111';
    render();
    order();
    expect(fundingLine()).toBeNull();
    expect(summary()?.textContent).toContain('FundingUnavailableThis venue doesn’t publish its rate.');
  });
});

describe('J-derivatives-01 #6, issue 15534: the ticket shows the venue’s fee and our builder fee apart', () => {
  const BUILDER = { address: '0x2222222222222222222222222222222222222222', feeBps: '0.5' };
  const rows = (within: Element) =>
    [...within.querySelectorAll('[data-slot="key-value-row"]')].map((r) => [
      r.querySelector('dt')!.textContent,
      r.querySelector('dd')!.textContent,
    ]);

  // Catches: the preview ticket drawing one opening fee again, so a trader can't check the venue's and our builder fee against the Fees page; the copy is plain strings, so types and lint pass it.
  it('before any wallet: a typed size shows two lines, each a rate and USDC to four decimals, summing to the Fees page’s 0.050%', () => {
    world.builder = BUILDER;
    render();
    type('Size (BTC)', '0.01');
    const lines = rows(host.querySelector('[data-testid="venue-ticket-preview-summary"]')!);
    expect(lines).toContainEqual(['Venue fee, as taker 0.045%', '0.2818 USDC']);
    expect(lines).toContainEqual(['Our builder fee 0.005%', '0.0314 USDC']);
    expect(lines.map(([label]) => label)).not.toContain('Opening fee, as taker');
  });

  // Catches: the wallet ticket drawing its own fee line instead of the split one the preview draws; two separate tickets, and nothing ties their rows together.
  it('with a wallet: a size typed at the ask takes, and the ticket names both fees', () => {
    world.builder = BUILDER;
    world.owner = '0x1111111111111111111111111111111111111111';
    world.leverageSet = { symbol: 'BTC-PERP', leverageBps: 200_000, marginMode: 'cross' };
    render();
    const ticket = host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
    for (const [id, value] of [
      ['perps-ticket-size', '0.01'],
      ['perps-ticket-price', '62620'],
    ]) {
      const field = ticket.querySelector<HTMLInputElement>(`input[data-testid="${id}"], [data-testid="${id}"] input`)!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    const lines = rows(ticket.querySelector('[data-testid="venue-ticket-summary"]')!);
    expect(lines).toContainEqual(['Venue fee, as taker 0.045%', '0.2818 USDC']);
    expect(lines).toContainEqual(['Our builder fee 0.005%', '0.0314 USDC']);
  });
});
