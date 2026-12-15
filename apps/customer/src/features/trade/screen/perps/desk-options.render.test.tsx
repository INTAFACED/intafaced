// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testChain, testPolicyLive } from '../options/fixtures';
import { useRef, useState } from 'react';
import type { VenueMarket } from '../../venue-api';
import { DeskSettingsProvider, type DeskSettingsValue } from './desk-settings';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { TestSessionProvider } from '../../../session';
import { OptionChain, OptionPayoff, type ChainKept } from './DeskOptions';
import { useDeskOptions } from './options-state';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ready = vi.hoisted(() => <T,>(data: T) => ({ status: 'ready' as const, asOf: 1_797_000_000_000, data }));
const quotes = vi.hoisted(() => new Map<string, unknown>());
const api = vi.hoisted(() => ({ preview: vi.fn(), place: vi.fn(), cancel: vi.fn(), order: vi.fn(), reconcile: vi.fn() }));
/** The paper options balance as svc-trade answers `options.paperAccount` (a TEST starting amount of 100,000 USDC). */
const PAPER_ACCOUNT = { asset: 'USDC', startBalance: '100000', cash: '100000', held: '0', buyingPower: '100000', paper: true as const };
const paperAccount = vi.hoisted(() => ({ read: null as unknown }));
vi.mock('../options/data', () => ({
  usePaperOptionsAccount: () => paperAccount.read,
  useOptionsPolicy: () => ready(testPolicyLive),
  useOptionMarkets: () => ready(testChain),
  useOptionQuotes: () => quotes,
  useOptionOrders: () => ({ open: ready([]), closed: ready([]) }),
}));
vi.mock('../desk/data', () => ({ useDeskApi: () => api, useRefreshPrivate: () => () => undefined }));
const EMPTY = { status: 'empty' as const };
const LOADING = { status: 'loading' as const };
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => (key === 'venue-tickers' ? EMPTY : LOADING),
  })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const sessionApi = { rest: () => new Promise(() => undefined) };
vi.mock('../rooms/write', async (original) => ({
  ...(await original<typeof import('../rooms/write')>()),
  useRoomWriter: () => ({
    busy: false,
    outcome: { kind: 'idle' },
    note: { state: 'none' },
    run: async (intent: { call: () => Promise<unknown> }) => ({ kind: 'done', data: await intent.call() }),
    resolve: () => undefined,
    dismiss: () => undefined,
    signedIn: true,
  }),
}));

const choose = vi.fn();
const under = (base: string) =>
  ({ symbol: `${base}-PERP`, baseAsset: base, tickSize: '1', mark: { known: true, value: '61000' } }) as VenueMarket;
function Desk({
  base = 'BTC',
  kept = {},
  chain,
  keep,
}: {
  base?: string;
  kept?: DeskSettingsValue;
  chain?: unknown;
  keep?: (next: ChainKept) => void;
}) {
  const options = useDeskOptions();
  const layer = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  return (
    <TestSessionProvider value={{ userId: null, api: sessionApi }}>
      <DeskSettingsProvider value={{ record: { status: 'ready', value: kept }, change: vi.fn() }}>
        <div ref={layer} data-testid="desk">
          <span ref={setBar} />
          <div data-testid="chain">
            <OptionChain options={options} under={under(base)} choose={choose} bar={bar} layer={layer} kept={chain} keep={keep} />
          </div>
          <div data-testid="payoff">
            <OptionPayoff options={options} />
          </div>
        </div>
      </DeskSettingsProvider>
    </TestSessionProvider>
  );
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setDefaultPoller(testPoller);
  vi.setSystemTime(new Date('2026-12-03T00:00:00Z'));
  api.preview.mockReset().mockResolvedValue({
    ok: true,
    data: { orderable: true, refusals: [], estimatedFee: '0', feeAsset: 'USDT', holdAmount: '0', holdAsset: 'USDT' },
  });
  api.place.mockReset().mockResolvedValue({ ok: true, data: {} });
  paperAccount.read = ready(PAPER_ACCOUNT);
  choose.mockReset();
  quotes.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Desk />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setDefaultPoller(null);
  vi.useRealTimers();
});

const part = (id: string) => {
  const found = host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!found) throw new Error(`no ${id}`);
  return found;
};
const TICKET = 'perps-option-ticket';
const click = (el: Element | null | undefined) => {
  if (!el) throw new Error('nothing to press');
  return act(async () => (el as HTMLElement).click());
};
const button = (name: string, scope: Element = part(TICKET)) => [...scope.querySelectorAll('button')].find((b) => b.textContent === name);
const choice = (name: string, scope: Element = part('chain')) =>
  [...scope.querySelectorAll('.pdo-switch')].find((b) => b.textContent === name);
const chosen = (name: string, scope: Element = part('chain')) => choice(name, scope)!.querySelector('input')!.checked;
const row = (symbol: string) => part('chain').querySelector(`[data-symbol="${symbol}"]`);
const strikes = () => [...part('chain').querySelectorAll('.chain-strike, .chain-atm')].map((cell) => cell.textContent!.trim());
const trade = (symbol: string) => click(button('Trade', row(symbol)!));
async function type(label: string, value: string) {
  const name = [...part(TICKET).querySelectorAll('label')].find((l) => l.textContent?.includes(label))!;
  const input = part(TICKET).querySelector<HTMLInputElement>(`#${CSS.escape(name.htmlFor)}`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe("the perp desk's Options layout", () => {
  it('a live contract stays disabled with its reason, though the policy allows live orders: no control sends it', async () => {
    expect(testPolicyLive.allowed.liveOptionsOrders).toBe(true);
    await trade('TEST-BTC-LIVE-65000-C');
    await type('Size in contracts', '1');
    await type('Limit price', '500');
    expect(part(TICKET).textContent).toContain('Live option orders are unavailable until settlement rules are published.');
    expect(button('Review order')!.disabled).toBe(true);
    const keys = [...part(TICKET).querySelectorAll('button')].filter((el) => !el.matches('.lo-close') && el.textContent !== 'Cancel');
    for (const el of keys) await click(el);
    for (const el of part(TICKET).querySelectorAll('form'))
      await act(async () => void el.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(api.preview).not.toHaveBeenCalled();
    expect(api.place).not.toHaveBeenCalled();
  });

  it('the ticket says plainly that options are paper and no live option order is offered, on a paper and a live contract (#14387)', async () => {
    const PAPER_ONLY = 'Options here are paper: no live option order is offered.';
    await trade('TEST-BTC-25DEC26-60000-C');
    expect(part(TICKET).querySelector('[data-testid="perps-option-paper-only"]')!.textContent).toBe(PAPER_ONLY);
    await click(host.querySelector('[aria-label="Close the option ticket"]'));
    await trade('TEST-BTC-LIVE-65000-C');
    expect(part(TICKET).querySelector('[data-testid="perps-option-paper-only"]')!.textContent).toBe(PAPER_ONLY);
  });

  it('an option order starts on the time in force the account keeps for options', async () => {
    act(() => root.render(<Desk kept={{ orders: { option: { timeInForce: 'IOC' } } }} />));
    await trade('TEST-BTC-25DEC26-60000-C');
    await type('Size in contracts', '1');
    await type('Limit price', '500');
    await click(button('Review order'));
    expect(api.preview).toHaveBeenCalledWith(expect.objectContaining({ timeInForce: 'IOC', postOnly: false }));
  });

  it('a paper contract: every figure says TEST, its payoff follows the ticket, and its order is reviewed and placed', async () => {
    expect(part('payoff').textContent).toBe('Pick a contract in the chain to see its payoff at expiry.');
    await trade('TEST-BTC-25DEC26-60000-C');
    expect(row('TEST-BTC-25DEC26-60000-C')!.textContent).toContain('60,000 DEMO');
    expect(part('payoff').textContent).toContain('Enter a size and a limit price');
    expect(part(TICKET).textContent).toContain('0.1 BTC DEMO a contract');
    await type('Size in contracts', '1');
    await type('Limit price', '500');
    const payoff = Object.fromEntries(
      [...part('payoff').querySelectorAll('dl > div')].map((r) => [r.querySelector('dt')!.textContent, r.querySelector('dd')!.textContent]),
    );
    expect(payoff).toEqual({
      'Net price': 'You pay 50 DEMO',
      'Best result': 'Unlimited',
      'Worst result': '−50 DEMO',
      'Break-even': '60,500 DEMO',
    });
    await click(button('Review order'));
    expect(api.preview).toHaveBeenCalledTimes(1);
    expect(part(TICKET).textContent).toContain('50 USDT DEMO');
    await click(button('Place order'));
    await act(
      async () =>
        void host.querySelector('[role="alertdialog"] form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    );
    expect(api.place).toHaveBeenCalledTimes(1);
    expect(api.place.mock.calls[0]![0]).toMatchObject({ symbol: 'TEST-BTC-25DEC26-60000-C', side: 'buy', amount: '1', price: '500' });
  });

  it('a paper ticket shows its buying power, what the order uses of it and the total, before and in its review (#13806)', async () => {
    paperAccount.read = ready({ ...PAPER_ACCOUNT, cash: '1000', held: '200', buyingPower: '800' });
    await trade('TEST-BTC-25DEC26-60000-C');
    await type('Size in contracts', '2');
    await type('Limit price', '500');
    // Two calls of 0.1 BTC at 500: a cost of 100, held from 800 of paper buying power.
    const rows = () =>
      Object.fromEntries(
        [...part('perps-option-buying-power').querySelectorAll('dl > div')].map((r) => [
          r.querySelector('dt')!.textContent,
          r.querySelector('dd')!.textContent,
        ]),
      );
    expect(rows()).toEqual({
      'Paper buying power': '800 USDC DEMO',
      'This order uses': '100 USDC DEMO',
      'Buying power after': '700 USDC DEMO',
      'Total cost': '100 USDC DEMO',
    });
    await click(button('Review order'));
    expect(part(TICKET).textContent).toContain('This order uses100 USDC DEMO');
    expect(part(TICKET).textContent).not.toContain('nothing is held');
    await click(button('Place order'));
    const confirm = host.querySelector('[role="alertdialog"]')!;
    expect(confirm.textContent).toContain('It uses 100 USDC DEMO of your paper buying power.');
    // The ticket's layer takes no pointer, and a dialog inside it would inherit that: its keys could never be pressed.
    expect(confirm.closest('.pdo-layer'), 'the confirm dialog is outside the pointer-less ticket layer').toBeNull();
  });

  it('a paper buy above its buying power is refused by name, with nothing reviewed or sent (#13806)', async () => {
    paperAccount.read = ready({ ...PAPER_ACCOUNT, cash: '100', held: '60', buyingPower: '40' });
    await trade('TEST-BTC-25DEC26-60000-C');
    await type('Size in contracts', '1');
    await type('Limit price', '500');
    expect(part(TICKET).textContent).toContain('You don’t have enough paper buying power to place this order.');
    expect(button('Review order')!.disabled).toBe(true);
    await click(button('Review order'));
    expect(api.preview).not.toHaveBeenCalled();
    // A sell uses none of it: it closes contracts held.
    await click(button('Sell'));
    expect(part(TICKET).textContent).not.toContain('enough paper buying power');
  });

  it('a blank paper starting amount refuses every paper order by name (#13806)', async () => {
    paperAccount.read = { status: 'refused', code: 'trade.paper_options_balance_unset' };
    await trade('TEST-BTC-25DEC26-60000-C');
    await type('Size in contracts', '1');
    await type('Limit price', '500');
    expect(part(TICKET).textContent).toContain('the paper starting balance is not set');
    expect(button('Review order')!.disabled).toBe(true);
    expect(host.querySelector('[data-testid="perps-option-buying-power"]')).toBeNull();
  });

  it("lists the market's contracts by strike around its price, for the type and expiry picked", async () => {
    expect(strikes()).toEqual(['80,000 DEMO', '70,000 DEMO', '65,000', '61,000', '60,000 DEMO', 'TEST-BTC-NOTERMS-C']);
    await click(host.querySelector('[aria-label="Sort by strike"]'));
    expect(strikes()).toEqual(['60,000 DEMO', '61,000', '65,000', '70,000 DEMO', '80,000 DEMO', 'TEST-BTC-NOTERMS-C']);
    await click(choice('Put'));
    expect(strikes()).toEqual(['60,000 DEMO', '61,000', '70,000 DEMO', 'TEST-BTC-NOTERMS-C']);
    const expiry = part('chain').querySelector('select')!;
    expect([...expiry.options].map((one) => one.value)).toEqual(['2026-12-25', '2027-03-26']);
    await act(async () => {
      expiry.value = '2027-03-26';
      expiry.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(strikes()).toEqual(['61,000', '65,000 DEMO', 'TEST-BTC-NOTERMS-C']);
  });

  it('J-12921 names each expiry as the redesign\'s list does (S02, "Exp Dec 4 (5D)"): its date, the year only when it isn\'t this one, its days left, and Today on the day itself', () => {
    const labels = () => [...part('chain').querySelector('select')!.options].map((one) => one.textContent);
    expect(labels()).toEqual(['Exp 25 Dec (22D)', 'Exp 26 Mar 2027 (113D)']);
    vi.setSystemTime(new Date('2026-12-25T01:00:00Z'));
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(<Desk />));
    expect(labels()).toEqual(['Exp 25 Dec (Today)', 'Exp 26 Mar 2027 (91D)']);
  });

  it('a contract with TEST figures shows each one labelled, for the side picked; without them it shows dashes', async () => {
    const contract = 'TEST-BTC-25DEC26-60000-C';
    const cells = () => [...row(contract)!.querySelectorAll('[role="cell"]')].slice(2).map((cell) => cell.textContent);
    expect(cells()).toEqual(['—', '—', '—', '—', 'Trade']);
    expect(part('chain').textContent).toContain('because no options quote feed is published');
    quotes.set(contract, {
      bid: '1830',
      ask: '1890',
      iv: '0.54',
      openInterest: '845',
      volume: '312',
      chanceOfProfit: { buy: '0.2178', sell: '0.7805' },
      delta: '-0.433',
      test: true,
    });
    act(() => root.render(<Desk />));
    expect(cells()).toEqual(['312 DEMO', '845 DEMO', '21.8% DEMO', '−0.4330 DEMO', '1,890 DEMO']);
    expect(part('chain').textContent).toContain('Figures marked DEMO are illustrative');
    await click(choice('Sell'));
    expect(cells()).toEqual(['312 DEMO', '845 DEMO', '78.1% DEMO', '−0.4330 DEMO', '1,830 DEMO']);
    await click(row(contract)!.querySelector('button'));
    expect(part('chain').textContent).toContain('Implied volatility 54% DEMO');
  });

  it("a contract an outside market quotes shows that market's figures unlabelled, and the chain names the market and the read (#13946)", () => {
    const contract = 'TEST-BTC-25DEC26-60000-C';
    const cells = () => [...row(contract)!.querySelectorAll('[role="cell"]')].slice(2).map((cell) => cell.textContent);
    quotes.set(contract, {
      bid: '1571.95',
      ask: '1615.02',
      iv: '0.7573',
      openInterest: '1579.4',
      volume: '1647.2',
      chanceOfProfit: null,
      delta: '0.24465',
      test: false,
      quoteSource: {
        name: 'Deribit',
        instrument: 'BTC-25DEC26-60000-C',
        url: 'https://www.deribit.com/',
        at: '2026-12-06T01:12:43.273Z',
        stale: false,
      },
      quoteReason: null,
    });
    act(() => root.render(<Desk />));
    expect(cells()).toEqual(['1,647.2', '1,579.4', '—', '0.2447', '1,615.02']);
    const note = part('chain').querySelector('[data-testid="perps-options-quote-source"]')?.textContent ?? '';
    expect(note).toMatch(/^Bid, ask, volatility, open interest, volume and delta are Deribit’s own quotes for the same contracts, read /);
    expect(note).toContain('Orders here are paper: they fill nothing on Deribit.');
    expect(note).not.toContain('TEST');
  });

  it("a row whose latest read failed shows its last good quote's own time, and the ticket shows it beside the price it fills at (#14064)", async () => {
    const fresh = 'TEST-BTC-25DEC26-60000-C';
    const held = 'TEST-BTC-25DEC26-70000-C';
    const quote = (instrument: string, at: string, stale: boolean) => ({
      bid: '1571.95',
      ask: '1615.02',
      iv: '0.7573',
      openInterest: '1579.4',
      volume: '1647.2',
      chanceOfProfit: null,
      delta: '0.24465',
      test: false,
      quoteSource: { name: 'Deribit', instrument, url: 'https://www.deribit.com/', at, stale },
      quoteReason: null,
    });
    quotes.set(fresh, quote('BTC-25DEC26-60000-C', '2026-12-03T00:00:00.000Z', false));
    quotes.set(held, quote('BTC-25DEC26-70000-C', '2026-12-02T23:56:10.000Z', true));
    act(() => root.render(<Desk />));
    const asOf = (symbol: string) => row(symbol)!.querySelector('[data-testid="perps-option-row-as-of"]');
    expect(asOf(fresh)).toBeNull();
    expect(asOf(held)?.getAttribute('datetime')).toBe('2026-12-02T23:56:10.000Z');
    expect(asOf(held)?.textContent).toMatch(/^as of (.+ )?\d\d:\d\d:\d\d$/);
    expect(row(held)!.querySelector('.chain-ask')?.getAttribute('aria-label')).toMatch(/Deribit’s last good read, as of /);
    expect(part('perps-options-quote-source').textContent).toContain('the latest read failed');
    await click(row(held)!.querySelector('.chain-strike'));
    const age = part('perps-option-quote-age');
    expect(age.dataset.stale).toBe('true');
    expect(age.querySelector('time')?.getAttribute('datetime')).toBe('2026-12-02T23:56:10.000Z');
    expect(age.textContent).toMatch(/^Deribit’s last good quote, as of .+: the latest read failed, and a paper order fills at it\.$/);
    await click(host.querySelector('[aria-label="Close the option ticket"]'));
    await click(row(fresh)!.querySelector('.chain-strike'));
    expect(part('perps-option-quote-age').dataset.stale).toBeUndefined();
    expect(part('perps-option-quote-age').textContent).toMatch(/^Deribit’s quote, read /);
  });

  it("pressing a row anywhere, or Enter or Space on it, opens its ticket on one contract at the ask; its chevron doesn't", async () => {
    const contract = 'TEST-BTC-25DEC26-60000-C';
    quotes.set(contract, { bid: '1830', ask: '1890', test: true });
    act(() => root.render(<Desk />));
    await click(row(contract)!.querySelector('.chain-expand button'));
    expect(host.querySelector(`[data-testid="${TICKET}"]`)).toBeNull();
    await click(row(contract)!.querySelector('.chain-strike'));
    const typed = () => [...part(TICKET).querySelectorAll<HTMLInputElement>('.lo-input')].map((input) => input.value);
    expect(typed()).toEqual(['1', '1890']);
    expect(part('perps-option-quote').textContent).toBe('Mark 1,860 DEMO · Ask 1,890 DEMO');
    await click(host.querySelector('[aria-label="Close the option ticket"]'));
    for (const key of ['Enter', ' ']) {
      await act(async () => void row('TEST-BTC-25DEC26-70000-C')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
      expect(part(TICKET).textContent).toContain('70,000');
      await click(host.querySelector('[aria-label="Close the option ticket"]'));
    }
    await click(row(contract)!.querySelector('.chain-strike'));
    await click(host.querySelector('[aria-label="Close the option ticket"]'));
    await click(choice('Sell'));
    await click(row(contract)!.querySelector('.chain-strike'));
    expect(typed()).toEqual(['1', '1830']);
    await click(host.querySelector('[aria-label="Close the option ticket"]'));
    await click(choice('Buy'));
    await click(choice('Sell'));
    await act(async () => void row(contract)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(typed()).toEqual(['1', '1830']);
    expect(part('perps-option-quote').textContent).toBe('Mark 1,860 DEMO · Bid 1,830 DEMO');
  });

  it("the ticket's Buy/Sell moves an untouched price to the new side's quote, as the chain's does; a typed price stays (#13060)", async () => {
    const contract = 'TEST-BTC-25DEC26-60000-C';
    quotes.set(contract, { bid: '1.95', ask: '2.10', test: true });
    act(() => root.render(<Desk />));
    const typed = () => [...part(TICKET).querySelectorAll<HTMLInputElement>('.lo-input')].map((input) => input.value);
    await click(row(contract)!.querySelector('.chain-strike'));
    expect(typed()).toEqual(['1', '2.10']);
    await click(button('Sell'));
    expect(typed()).toEqual(['1', '1.95']);
    expect(part('perps-option-quote').textContent).toBe('Mark 2.025 DEMO · Bid 1.95 DEMO');
    await click(button('Buy'));
    expect(typed()).toEqual(['1', '2.10']);
    await click(choice('Sell'));
    expect(typed()).toEqual(['1', '1.95']);
    await click(choice('Buy'));
    expect(typed()).toEqual(['1', '2.10']);
    await type('Limit price', '2');
    await click(button('Sell'));
    expect(typed()).toEqual(['1', '2']);
    await click(choice('Buy'));
    expect(typed()).toEqual(['1', '2']);
  });

  it("the ticket's + and − step the size by the contract's lot and the price by its tick, never below one step", async () => {
    await trade('TEST-BTC-25DEC26-60000-C');
    const typed = () => [...part(TICKET).querySelectorAll<HTMLInputElement>('.lo-input')].map((input) => input.value);
    const key = (name: RegExp) => [...part(TICKET).querySelectorAll('button')].find((b) => name.test(b.getAttribute('aria-label') ?? ''));
    expect(typed()).toEqual(['1', '']);
    expect(part('perps-option-quote').textContent).toBe('Mark — · Ask —');
    await click(key(/^One more step of size/));
    await click(key(/^Price up one step/));
    expect(typed()).toEqual(['1.1', '0.5']);
    await click(key(/^Price down one step/));
    expect(typed()).toEqual(['1.1', '0.5']);
    await click(key(/^One less step of size/));
    await click(key(/^One less step of size/));
    expect(typed()).toEqual(['0.9', '0.5']);
  });

  it('the ticket closes and opens with what was typed; another contract starts with no price', async () => {
    await trade('TEST-BTC-25DEC26-60000-C');
    await type('Size in contracts', '1');
    await type('Limit price', '500');
    await click(host.querySelector('[aria-label="Close the option ticket"]'));
    expect(host.querySelector(`[data-testid="${TICKET}"]`)).toBeNull();
    const typed = () => [...part(TICKET).querySelectorAll<HTMLInputElement>('.lo-input')].map((input) => input.value);
    await trade('TEST-BTC-25DEC26-60000-C');
    expect(typed()).toEqual(['1', '500']);
    await trade('TEST-BTC-25DEC26-70000-C');
    expect(typed()).toEqual(['1', '']);
  });

  // Catches: the returns view losing the size and price once the ticket closes (the entry moved into the ticket's own
  // state), or the ticket no longer closing on a press outside it, which the journey's open-ticket reads rely on; the
  // other cases here never close the ticket by a press outside it.
  it("a press on the chain's Simulated returns, outside the open ticket, closes the ticket; the returns keep what it held", async () => {
    await trade('TEST-BTC-25DEC26-60000-C');
    await type('Size in contracts', '1');
    await type('Limit price', '500');
    const returns = choice('Simulated returns', host)!;
    await act(async () => void returns.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true })));
    await click(returns);
    expect(host.querySelector(`[data-testid="${TICKET}"]`)).toBeNull();
    expect(chosen('Simulated returns', host)).toBe(true);
    expect(part('chain').textContent).toContain('You pay 50 DEMO');
  });
});

describe("the Options chain's choices, kept in its panel's settings", () => {
  let settings: Record<string, unknown>;
  function Kept({ id }: { id: string }) {
    const [held, setHeld] = useState(() => settings[id]);
    const keep = (next: ChainKept) => {
      settings[id] = JSON.parse(JSON.stringify(next));
      setHeld(settings[id]);
    };
    return <Desk chain={held} keep={keep} />;
  }
  const remount = (id = 'option-chain') => {
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(<Kept id={id} />));
  };
  const view = () => host.querySelector('.chain-tab:has(> input:checked)')?.textContent;
  const pickExpiry = (day: string) =>
    act(async () => {
      const expiry = part('chain').querySelector('select')!;
      expiry.value = day;
      expiry.dispatchEvent(new Event('change', { bubbles: true }));
    });

  it('call or put, the expiry, the strike order and the view come back as they were when the panel is drawn again', async () => {
    settings = {};
    remount();
    await click(choice('Put'));
    await pickExpiry('2027-03-26');
    await click(host.querySelector('[aria-label="Sort by strike"]'));
    expect(strikes()).toEqual(['61,000', '65,000 DEMO', 'TEST-BTC-NOTERMS-C']);
    remount();
    expect(strikes()).toEqual(['61,000', '65,000 DEMO', 'TEST-BTC-NOTERMS-C']);
    expect(chosen('Put')).toBe(true);
    expect(part('chain').querySelector('select')!.value).toBe('2027-03-26');
    await click(choice('Orders', host));
    remount();
    expect(view()).toBe('Orders');
    await click(choice('Chain', host));
    expect(strikes()).toEqual(['61,000', '65,000 DEMO', 'TEST-BTC-NOTERMS-C']);
  });

  it('a second panel keeps its own; an expiry no longer listed, or settings that do not read, start as before', async () => {
    settings = {};
    remount();
    await click(choice('Put'));
    remount('option-chain-2');
    expect(chosen('Call')).toBe(true);
    remount();
    expect(chosen('Put')).toBe(true);
    settings = { 'option-chain': { right: 'put', day: '2026-06-26' }, 'option-chain-2': { right: 'sideways', view: 'Chain' } };
    remount();
    expect(part('chain').querySelector('select')!.value).toBe('2026-12-25');
    expect(chosen('Put')).toBe(true);
    remount('option-chain-2');
    expect(strikes()).toEqual(['80,000 DEMO', '70,000 DEMO', '65,000', '61,000', '60,000 DEMO', 'TEST-BTC-NOTERMS-C']);
  });
});
