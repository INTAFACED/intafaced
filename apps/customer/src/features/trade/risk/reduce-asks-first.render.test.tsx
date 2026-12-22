// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TestPolledProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import type { VenueMarket, VenuePosition, VenueUp } from '../venue-api';
import type { RunAction } from '../venue/VenueKit';
import { TestVenueProvider } from '../venue/venue.testkit';
import { VenueRisk } from './VenueRisk';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(x: Partial<T>): T => x as T;
const ASOF = '2026-12-22T00:00:00.000Z';
const OWNER = '0x2222222222222222222222222222222222222222';
const STATUS = partial<VenueUp>({
  enabled: true,
  available: true,
  test: true,
  chainId: 998,
  venue: { id: 'test', displayName: 'TEST venue', proofLevel: 'simulator' },
  builder: null,
  cancelsPerAction: 20,
  closeSlippageBps: 100,
});
const held = (symbol: string, size: string) => ({ symbol, side: 'long', size, markPrice: '2500' }) as VenuePosition;
const market = (symbol: string) =>
  ({
    symbol,
    kind: 'perpetual',
    baseAsset: symbol.split('-')[0],
    quoteAsset: 'USDC',
    tickSize: '1',
    orderTypes: ['market'],
  }) as VenueMarket;
const POSITIONS = [held('BTC-PERP', '0.01'), held('ETH-PERP', '0.3')];
const said = <T,>(value: T) => ({ ok: true as const, data: { asOf: ASOF, value } });
const api = {
  positions: async () => said(POSITIONS),
  markets: async () => said(POSITIONS.map((p) => market(p.symbol))),
  preview: async () => ({ ok: false, reason: 'refused', code: 'test.no', message: 'TEST the close would be refused' }),
};
const run = vi.fn<RunAction>();

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(ASOF) });
  run.mockReset().mockResolvedValue({
    kind: 'outcome',
    reused: false,
    clientOrderId: null,
    nonce: '1',
    outcome: { definite: true, accepted: true, order: { status: 'filled' } },
  } as never);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const data = (key: string) =>
    key.startsWith('risk-venue-positions')
      ? said(POSITIONS).data
      : key.startsWith('risk-venue-markets')
        ? said(POSITIONS.map((p) => market(p.symbol))).data
        : said([]).data;
  await act(async () =>
    root.render(
      <TestSessionProvider
        value={{ userId: 'u-1', api: { rest: () => new Promise(() => undefined), call: () => new Promise(() => undefined) } }}
      >
        <TestPolledProvider value={(_load, key) => ({ data: data(key), failure: null, reload: () => undefined }) as never}>
          <TestVenueProvider owner={OWNER} api={api} actions={{ run, resend: vi.fn() }}>
            <VenueRisk mode={{ mode: 'on', status: STATUS, reload: () => undefined } as never} />
          </TestVenueProvider>
        </TestPolledProvider>
      </TestSessionProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function press(name: string) {
  await act(async () => void [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!.click());
  await pass(10);
}
const review = () => document.querySelector('[data-testid="venue-flatten-review"]');

// Catches: the Risk room closing more than was ticked, or closing on the press that only opens its review.
it('closes only what was ticked, after the same review the desk shows, with the venue’s own warning in it', async () => {
  await act(
    async () =>
      void host.querySelector<HTMLElement>('li[data-symbol="ETH-PERP"] [role="checkbox"], li[data-symbol="ETH-PERP"] input')!.click(),
  );
  await press('Close selected positions');
  expect([...review()!.querySelectorAll<HTMLElement>('[data-review-close]')].map((li) => li.dataset.reviewClose)).toEqual(['ETH-PERP']);
  expect(review()!.textContent).toContain('TEST the close would be refused');
  await press('Keep positions');
  expect(run).not.toHaveBeenCalled();
  await press('Close selected positions');
  await pass(700);
  await press('Close 1 selected');
  expect(run).toHaveBeenCalledOnce();
  expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'place_order', symbol: 'ETH-PERP', side: 'sell', amount: '0.3', reduceOnly: true });
  expect(document.querySelector('[data-testid="risk-venue-close-answers"]')?.textContent).toContain('Filled on the venue.');
});
