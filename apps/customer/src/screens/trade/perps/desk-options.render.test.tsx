// @vitest-environment happy-dom
// The perp desk's Options layout on TEST contracts: no control sends a live option order, whatever the policy allows; a
// paper one is reviewed and placed; its figures say TEST, and its payoff is drawn from what is typed in its ticket.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testChain, testPolicyLive } from '../options/fixtures';
import { useRef, useState } from 'react';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { DeskSettingsProvider, type DeskSettingsValue } from './desk-settings';
import { OptionChain, OptionPayoff, useDeskOptions, type ChainKept } from './DeskOptions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ready = vi.hoisted(() => <T,>(data: T) => ({ status: 'ready' as const, asOf: 1_797_000_000_000, data }));
const quotes = vi.hoisted(() => new Map<string, unknown>());
const api = vi.hoisted(() => ({ preview: vi.fn(), place: vi.fn(), cancel: vi.fn(), order: vi.fn(), reconcile: vi.fn() }));
vi.mock('../options/data', () => ({
  useOptionsPolicy: () => ready(testPolicyLive),
  useOptionMarkets: () => ready(testChain),
  useOptionQuotes: () => quotes,
  useOptionOrders: () => ({ open: ready([]), closed: ready([]) }),
}));
vi.mock('../../../data', async (original) => ({
  ...(await original<typeof import('../../../data')>()),
  useVenueTickers: () => ({ status: 'empty' }),
}));
vi.mock('../desk/data', () => ({ useDeskApi: () => api, useRefreshPrivate: () => () => undefined }));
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
  );
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.setSystemTime(new Date('2026-12-03T00:00:00Z'));
  api.preview.mockReset().mockResolvedValue({
    ok: true,
    data: { orderable: true, refusals: [], estimatedFee: '0', feeAsset: 'USDT', holdAmount: '0', holdAsset: 'USDT' },
  });
  api.place.mockReset().mockResolvedValue({ ok: true, data: {} });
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
/** One of the chain's switches (Buy or Sell, Call or Put, its views): the words drawn over a hidden round button. */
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
    expect(row('TEST-BTC-25DEC26-60000-C')!.textContent).toContain('60,000 TEST');
    expect(part('payoff').textContent).toContain('Enter a size and a limit price');
    expect(part(TICKET).textContent).toContain('0.1 BTC TEST a contract');
    await type('Size in contracts', '1');
    await type('Limit price', '500');
    // One bought call of 0.1 BTC at 500: 50 paid, the most it loses, and even at 60,500.
    const payoff = Object.fromEntries(
      [...part('payoff').querySelectorAll('dl > div')].map((r) => [r.querySelector('dt')!.textContent, r.querySelector('dd')!.textContent]),
    );
    expect(payoff).toEqual({
      'Net price': 'You pay 50 TEST',
      'Best result': 'Unlimited',
      'Worst result': '−50 TEST',
      'Break-even': '60,500 TEST',
    });
    await click(button('Review order'));
    expect(api.preview).toHaveBeenCalledTimes(1);
    expect(part(TICKET).textContent).toContain('50 USDT TEST');
    await click(button('Place order'));
    await act(
      async () =>
        void host.querySelector('[role="alertdialog"] form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    );
    expect(api.place).toHaveBeenCalledTimes(1);
    expect(api.place.mock.calls[0]![0]).toMatchObject({ symbol: 'TEST-BTC-25DEC26-60000-C', side: 'buy', amount: '1', price: '500' });
  });

  it("lists the market's contracts by strike around its price, for the type and expiry picked", async () => {
    expect(strikes()).toEqual(['80,000 TEST', '70,000 TEST', '65,000', '61,000', '60,000 TEST', 'TEST-BTC-NOTERMS-C']);
    await click(host.querySelector('[aria-label="Sort by strike"]'));
    expect(strikes()).toEqual(['60,000 TEST', '61,000', '65,000', '70,000 TEST', '80,000 TEST', 'TEST-BTC-NOTERMS-C']);
    await click(choice('Put'));
    expect(strikes()).toEqual(['60,000 TEST', '61,000', '70,000 TEST', 'TEST-BTC-NOTERMS-C']);
    const expiry = part('chain').querySelector('select')!;
    expect([...expiry.options].map((one) => one.value)).toEqual(['2026-12-25', '2027-03-26']);
    await act(async () => {
      expiry.value = '2027-03-26';
      expiry.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(strikes()).toEqual(['61,000', '65,000 TEST', 'TEST-BTC-NOTERMS-C']);
  });

  it('J-12921 names each expiry as the redesign\'s list does (S02, "Exp Dec 4 (5D)"): its date, the year only when it isn\'t this one, its days left, and Today on the day itself', () => {
    const labels = () => [...part('chain').querySelector('select')!.options].map((one) => one.textContent);
    expect(labels()).toEqual(['Exp Dec 25 (22D)', 'Exp Mar 26, 2027 (113D)']);
    vi.setSystemTime(new Date('2026-12-25T01:00:00Z'));
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(<Desk />));
    expect(labels()).toEqual(['Exp Dec 25 (Today)', 'Exp Mar 26, 2027 (91D)']);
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
    expect(cells()).toEqual(['312 TEST', '845 TEST', '21.8% TEST', '−0.4330 TEST', '1,890 TEST']);
    expect(part('chain').textContent).toContain('Figures marked TEST are illustrative');
    await click(choice('Sell'));
    expect(cells()).toEqual(['312 TEST', '845 TEST', '78.1% TEST', '−0.4330 TEST', '1,830 TEST']);
    await click(row(contract)!.querySelector('button'));
    expect(part('chain').textContent).toContain('Implied volatility 54% TEST');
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
    // The fresh row shows its price alone; the held one says how old its price is, in its own words and to a reader.
    expect(asOf(fresh)).toBeNull();
    expect(asOf(held)?.getAttribute('datetime')).toBe('2026-12-02T23:56:10.000Z');
    // Its time, with its date in front when that isn't today where the reader is.
    expect(asOf(held)?.textContent).toMatch(/^as of (.+ )?\d\d:\d\d:\d\d$/);
    expect(row(held)!.querySelector('.chain-ask')?.getAttribute('aria-label')).toMatch(/Deribit’s last good read, as of /);
    expect(part('perps-options-quote-source').textContent).toContain('the latest read failed');
    // Its ticket says the same beside the price a paper order fills at.
    await click(row(held)!.querySelector('.chain-strike'));
    const age = part('perps-option-quote-age');
    expect(age.dataset.stale).toBe('true');
    expect(age.querySelector('time')?.getAttribute('datetime')).toBe('2026-12-02T23:56:10.000Z');
    expect(age.textContent).toMatch(/^Deribit’s last good quote, as of .+: the latest read failed, and a paper order fills at it\.$/);
    await click(host.querySelector('[aria-label="Close the option ticket"]'));
    // A fresh quote's ticket names its read time too, and nothing stale.
    await click(row(fresh)!.querySelector('.chain-strike'));
    expect(part('perps-option-quote-age').dataset.stale).toBeUndefined();
    expect(part('perps-option-quote-age').textContent).toMatch(/^Deribit’s quote, read /);
  });

  it('shows Buy or Sell, Call or Put and the expiry above the chain, with no key to press first', () => {
    const controls = part('chain').querySelector('.lo-chain-controls')!;
    expect([...controls.querySelectorAll('[role="radiogroup"]')].map((g) => g.getAttribute('aria-label'))).toEqual([
      'Buy or sell',
      'Call or put',
    ]);
    expect(controls.querySelector('select')).not.toBeNull();
    expect(host.querySelector('[aria-label="Side, type and expiry"]')).toBeNull();
  });

  it('J-12921 names each figure column in full, as the redesign does, its short name drawn for a narrow chain only', () => {
    const heads = [...part('chain').querySelectorAll('[role="columnheader"]')];
    const full = heads.map((h) => h.querySelector('.pdo-head-full')?.textContent ?? h.textContent);
    expect(full).toEqual(['', 'Strike ', 'Volume', 'Open interest', 'Chance of profit', 'Delta', 'Ask']);
    const short = heads.map((h) => h.querySelector('.pdo-head-short'));
    expect(short.map((s) => s?.textContent ?? null)).toEqual([null, null, 'Vol', 'OI', 'COP', 'Delta', null]);
    // The short name is for the eye alone: a screen reader reads each column by its full name.
    expect(short.filter(Boolean).every((s) => s!.getAttribute('aria-hidden') === 'true')).toBe(true);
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
    // The mark is the middle of the bid and the ask.
    expect(part('perps-option-quote').textContent).toBe('Mark 1,860 TEST · Ask 1,890 TEST');
    await click(host.querySelector('[aria-label="Close the option ticket"]'));
    for (const key of ['Enter', ' ']) {
      await act(async () => void row('TEST-BTC-25DEC26-70000-C')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
      expect(part(TICKET).textContent).toContain('70,000');
      await click(host.querySelector('[aria-label="Close the option ticket"]'));
    }
    // The same contract, reopened after the side changes, opens at the new side's price.
    await click(row(contract)!.querySelector('.chain-strike'));
    await click(host.querySelector('[aria-label="Close the option ticket"]'));
    await click(choice('Sell'));
    await click(row(contract)!.querySelector('.chain-strike'));
    expect(typed()).toEqual(['1', '1830']);
    await click(host.querySelector('[aria-label="Close the option ticket"]'));
    await click(choice('Buy'));
    // Picked to sell, a contract opens at its bid.
    await click(choice('Sell'));
    await act(async () => void row(contract)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(typed()).toEqual(['1', '1830']);
    expect(part('perps-option-quote').textContent).toBe('Mark 1,860 TEST · Bid 1,830 TEST');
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
    expect(part('perps-option-quote').textContent).toBe('Mark 2.025 TEST · Bid 1.95 TEST');
    await click(button('Buy'));
    expect(typed()).toEqual(['1', '2.10']);
    // The chain's switch moves it the same way.
    await click(choice('Sell'));
    expect(typed()).toEqual(['1', '1.95']);
    await click(choice('Buy'));
    expect(typed()).toEqual(['1', '2.10']);
    // A price the person typed stays, from either switch.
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

  it('a market with no option names the ones that have them, and one press goes there', async () => {
    act(() => root.render(<Desk base="SOL" />));
    expect(part('chain').textContent).toContain('No SOL option is listed.');
    await click(button('ETH', part('chain')));
    expect(choose).toHaveBeenCalledWith('ETH');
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
});

// ---- The chain's choices kept in the panel's own layout settings: the frame unmounts a panel on a layout switch and a reload.
describe("the Options chain's choices, kept in its panel's settings", () => {
  /** Each panel's layout settings, as the frame holds them: kept across a remount. */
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
    expect(strikes()).toEqual(['61,000', '65,000 TEST', 'TEST-BTC-NOTERMS-C']);
    remount();
    expect(strikes()).toEqual(['61,000', '65,000 TEST', 'TEST-BTC-NOTERMS-C']);
    expect(chosen('Put')).toBe(true);
    expect(part('chain').querySelector('select')!.value).toBe('2027-03-26');
    await click(choice('Orders', host));
    remount();
    expect(view()).toBe('Orders');
    await click(choice('Chain', host));
    expect(strikes()).toEqual(['61,000', '65,000 TEST', 'TEST-BTC-NOTERMS-C']);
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
    expect(strikes()).toEqual(['80,000 TEST', '70,000 TEST', '65,000', '61,000', '60,000 TEST', 'TEST-BTC-NOTERMS-C']);
  });
});
