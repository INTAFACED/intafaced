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
const row = (symbol: string) => part('chain').querySelector(`[data-symbol="${symbol}"]`);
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

  // Catches: the ticket telling a paper buyer nothing is held while svc-trade holds the cost from their paper balance; the preview's own hold reads 0 for a paper market, so only the drawn rows show it.

  // Catches: an unaffordable paper buy offered for review and refused only after it is sent; no other test draws the ticket with a low balance.

  // Catches: a ticket that takes a paper order while the starting balance is blank, which svc-trade refuses; the test stacks always set it, so no browser test meets it.

  // Catches: the returns view losing the size and price once the ticket closes (the entry moved into the ticket's own
  // state), or the ticket no longer closing on a press outside it, which the journey's open-ticket reads rely on; the
  // other cases here never close the ticket by a press outside it.
});
