// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../venue-api';
import { ChartLookContext, DEFAULT_CHART_LOOK } from '../../../charts';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { DeskViewProvider } from './desk-view';
import { fakeHost } from './exit-lines-host.test-util';
import { PointedTrade } from './PointedTrade';
import { isRiskAmount, riskedIn, useRiskAmount } from './risk-amount';
import { blankDraft, writeDraft, type TicketDraft } from './ticket-draft';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const PLACE = 'hyperliquid:SOL-PERP';
const MARKET = {
  symbol: 'SOL-PERP',
  baseAsset: 'SOL',
  quoteAsset: 'USDC',
  tickSize: '0.01',
  mark: { known: true, value: '59' },
} as VenueMarket;

let host: HTMLDivElement;
let root: Root;
let keepRisk: (risk: string) => void;
const start = vi.fn();

/** The order ticket, as far as the risk goes. */
function Ticket() {
  const [risk, keep] = useRiskAmount();
  keepRisk = keep;
  return <output>{risk}</output>;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  start.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

function pointAt(price: number) {
  const chart = fakeHost();
  const heard: Parameters<typeof chart.chart.subscribeCrosshairMove>[0][] = [];
  chart.chart.subscribeCrosshairMove = (hear) => void heard.push(hear);
  act(() =>
    root.render(
      <TestVenueProvider owner={OWNER} read={() => ({ data: null, failure: null, reload: () => {} })}>
        <ChartLookContext.Provider value={DEFAULT_CHART_LOOK}>
          <DeskViewProvider value={{ hideBalances: false }}>
            <Ticket />
            <PointedTrade host={chart} owner={OWNER} place={PLACE} market={MARKET} openOrders={[]} start={start} />
          </DeskViewProvider>
        </ChartLookContext.Provider>
      </TestVenueProvider>,
    ),
  );
  act(() => heard.forEach((hear) => hear({ point: { x: 200, y: 4000 - price }, seriesData: new Map() } as never)));
}
const tag = () => document.querySelector('[data-testid="pointed-price"]');
const typed = (order: Partial<TicketDraft>) => writeDraft(OWNER, PLACE, { ...blankDraft('limit', 'USDC'), ...order });

// Catches: the larger amount of before coming back in the tag, and in the size of the next trade, after it was lowered in the ticket.
it('a risk changed in the ticket is the risk the chart says at once', () => {
  localStorage.setItem('intafaced.desk.risk-amount.v1', JSON.stringify('0.8'));
  pointAt(57);
  expect(tag()?.textContent).toBe('Stop here 57.00 · Long, risk 0.8 USDC');
  act(() => keepRisk('0.5'));
  expect([host.querySelector('output')?.textContent, tag()?.textContent]).toEqual(['0.5', 'Stop here 57.00 · Long, risk 0.5 USDC']);
  act(() => tag()!.querySelector('button')!.click());
  expect(start).toHaveBeenCalledWith('buy', { risk: '0.5', stop: '57.00' });
});

// Catches: a tag that offers a new trade over an order that was typed, or a press on it that turns that order around.
it.each([
  ['a whole order', 57, { price: '58', priceTyped: true, size: '0.2' }, 'Stop here 57.00 · your long of 0.2 SOL at 58', true],
  ['no size yet', 57, { price: '58', priceTyped: true }, 'Stop here 57.00 · your long at 58, risk 200 USDC', true],
  ['above its entry', 58.5, { price: '58', priceTyped: true, size: '0.2' }, 'The long you typed needs its stop below 58', false],
  ['the other side', 60, { size: '0.2' }, 'The long you typed needs its stop below 59', false],
  ['reduce-only', 57, { size: '0.2', reduceOnly: true }, 'The order you typed is reduce-only and takes no stop', false],
] as const)('says what a press does to the order that was typed: %s', (_name, price, order, words, presses) => {
  typed(order);
  pointAt(price);
  expect([tag()?.textContent, tag()?.querySelector('button') !== null]).toEqual([words, presses]);
});

describe('what a typed risk is in money', () => {
  const account = { asset: 'USDC', equity: '1159.37' };
  // Catches: a percentage read as an amount, or rounded up past what was asked; either way the size loses more than the person said.
  it.each([
    ['50', { ok: true, amount: '50', share: null, of: null }],
    ['1%', { ok: true, amount: '11.59', share: '1%', of: '1159.37' }],
    ['0.5 %', { ok: true, amount: '5.79', share: '0.5%', of: '1159.37' }],
    ['101%', { ok: false, reason: 'share_over' }],
    ['0%', { ok: false, reason: 'no_risk' }],
    ['', { ok: false, reason: 'no_risk' }],
    ['1,5', { ok: false, reason: 'unreadable' }],
  ])('%s', (text, risked) => {
    expect(riskedIn(text, account, 'USDC')).toEqual(risked);
    expect(isRiskAmount(text)).toBe(risked.ok);
  });

  // Catches: 1% of the part the open positions use, a tenth of the account, where one balance backs everything; the exchange names a futures account's dollars after its futures side.
  it.each([
    ['a futures account of its own', { asset: 'USDC-PERP', equity: '1159.37' }, '11.59'],
    ['one balance for everything', { asset: 'USDC', equity: '128.665817', whole: { known: true, value: '1083.860182' } }, '10.83'],
  ] as const)('counts from the whole account: %s', (_name, held, amount) => {
    expect(riskedIn('1%', held, 'USDC')).toMatchObject({ ok: true, amount });
  });

  it('says why a percentage has no amount', () => {
    const unknown = { asset: 'USDC', equity: '128.67', whole: { known: false } } as const;
    const why = [null, unknown, { ...account, asset: 'USDT' }, { ...account, equity: '0' }].map((held) => riskedIn('1%', held, 'USDC'));
    expect(why).toEqual(['share_unread', 'share_unknown', 'share_asset', 'share_none'].map((reason) => ({ ok: false, reason })));
  });
});
