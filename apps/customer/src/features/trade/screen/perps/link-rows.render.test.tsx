// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { VenueFill, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import type { VenueAccount } from '../../venue/VenueKit';
import { RECORDED_OWNER, recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { Blotter } from '../futures/VenueBlotter';
import { PastOrdersNote, usePastOrders } from '../futures/history-panel';
import { PanelMarketProvider, PanelRowsProvider, pickListed } from './panel-market';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Recorded = Awaited<ReturnType<typeof recordedVenueAccount>>;
let PERPS: VenueMarket[];
let positions: VenuePosition[];
let orders: VenueOrder[];
const status = { venue: { displayName: 'TEST venue' }, test: true } as VenueUp;

beforeAll(async () => {
  const recorded: Recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const market = recorded.markets.find((one) => one.kind === 'perpetual')!;
  PERPS = ['BTC', 'ETH'].map((asset) => ({ ...market, symbol: `${asset}-PERP`, baseAsset: asset }));
  const position = recorded.positions[0]!;
  positions = PERPS.map((one) => ({ ...position, symbol: one.symbol }));
  const order = recorded.orders[0]!;
  orders = ['BTC-PERP', 'ETH-PERP', 'ETH-PERP', 'GONE-PERP'].map((symbol, i) => ({ ...order, symbol, venueClientOrderId: `0xa${i}` }));
});

const fill = (symbol: string, fillId: string): VenueFill => ({
  fillId,
  venueClientOrderId: null,
  symbol,
  side: 'buy',
  price: '100',
  amount: '1',
  role: 'taker',
  venueFee: '0.1',
  builderFee: '0.01',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: '2026-11-30T10:00:00.000Z',
});
const read = <T,>(value: T) => ({
  data: { venueId: 'test-venue', asOf: '2026-12-01T00:00:00.000Z', value },
  failure: null,
  reload: () => {},
});
const accountNow = (): VenueAccount => ({
  balances: read([]),
  openOrders: read(orders),
  fills: read([fill('BTC-PERP', 'fb'), fill('ETH-PERP', 'fe')]),
  positions: read(positions),
  approval: read('0'),
  reload: () => {},
});

let host: HTMLDivElement;
let root: Root;
let picked: string[];
beforeEach(() => {
  picked = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function draw({ only = null, picks = true }: { only?: string | null; picks?: boolean } = {}) {
  await act(async () =>
    root.render(
      <TestVenueProvider api={{ settlements: () => Promise.resolve({ ok: true, data: { asOf: '2026-12-01T00:00:00.000Z', value: [] } }) }}>
        <PanelMarketProvider value={only ? { symbol: only, asset: only.split('-')[0]! } : null}>
          <PanelRowsProvider
            value={{ market: 'BTC-PERP', pick: picks ? pickListed(PERPS, (symbol) => picked.push(symbol)) : null, showAll: () => {} }}
          >
            <Blotter
              status={status}
              market={PERPS[0]!}
              perps={PERPS}
              owner={RECORDED_OWNER}
              account={accountNow()}
              run={() => Promise.resolve({ kind: 'rejected' })}
              onBreakeven={() => {}}
              breakevenBusy={false}
              breakevenNote={() => null}
              desk={{ onTrade: () => {} }}
            />
          </PanelRowsProvider>
        </PanelMarketProvider>
      </TestVenueProvider>,
    ),
  );
}
const show = (name: string) =>
  act(async () => void [...host.querySelectorAll<HTMLButtonElement>('button')].find((one) => one.textContent?.trim() === name)!.click());
const rowsOf = (testId: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${testId}"] tbody tr[data-row]`)];
const hidden = () => [...host.querySelectorAll('[data-testid="panel-rows-note"]')].map((one) => one.textContent);

function PastOrdersHere({ market }: { market: string | null }) {
  const filter = { range: '7D', market, side: null } as const;
  const past = usePastOrders(RECORDED_OWNER, filter);
  return (
    <>
      <output>{past.rows?.map((one) => one.order.symbol).join(' ')}</output>
      <PastOrdersNote past={past} filter={filter} at={null} />
    </>
  );
}

describe('rows of a linked list panel', () => {
  // Catches: past orders kept to one market with no word of the others, so a trader takes the short list for all of them; the count comes from a second read no type ties to the first, and the other cases never open History.
  it('past orders kept to one market say how many orders they hide, and past orders of every market say nothing', async () => {
    const orderHistory = (_owner: string, { symbol }: { symbol?: string }) =>
      Promise.resolve({
        ok: true as const,
        data: {
          asOf: '2026-12-01T00:00:00.000Z',
          orders: orders
            .filter((one) => !symbol || one.symbol === symbol)
            .map((order) => ({ order, placedAt: '2026-11-30T10:00:00.000Z' })),
          next: null,
        },
      });
    const drawPast = (market: string | null) =>
      act(async () =>
        root.render(
          <TestVenueProvider api={{ orderHistory }}>
            <PanelMarketProvider value={market ? { symbol: market, asset: market.split('-')[0]! } : null}>
              <PanelRowsProvider value={{ market: 'BTC-PERP', pick: () => {}, showAll: () => {} }}>
                <PastOrdersHere market={market} />
              </PanelRowsProvider>
            </PanelMarketProvider>
          </TestVenueProvider>,
        ),
      );
    await drawPast('ETH-PERP');
    expect(host.querySelector('output')!.textContent).toBe('ETH-PERP ETH-PERP');
    expect(hidden()).toEqual(['Showing ETH only, 2 rows hiddenShow every market']);
    await drawPast(null);
    expect(hidden()).toEqual([]);
  });

  // Catches: a Close or Cancel key in the row that also changes the market behind the review it opens.
  it('a press on a position or an order picks its market, by mouse and by Enter, and never from its own keys', async () => {
    await draw();
    const [btc, eth] = rowsOf('venue-positions');
    await act(async () => eth!.querySelector('td')!.click());
    expect(picked).toEqual(['ETH-PERP']);
    expect(btc!.getAttribute('aria-selected')).toBe('true');
    expect(eth!.getAttribute('aria-selected')).toBe('false');
    await act(async () => void btc!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(picked).toEqual(['ETH-PERP', 'BTC-PERP']);
    await act(async () => eth!.querySelector<HTMLInputElement>('input')!.click());
    expect(picked).toHaveLength(2);

    await show('Open orders');
    await act(async () => rowsOf('venue-open-orders')[2]!.querySelector<HTMLElement>('[data-cell="price"]')!.click());
    expect(picked.at(-1)).toBe('ETH-PERP');
  });

  // Catches: a linked group moved to a market that no longer exists, which leaves every chart in it empty.
  it('a row of a market the venue no longer lists moves nothing', async () => {
    await draw();
    await show('Open orders');
    await act(async () => rowsOf('venue-open-orders')[3]!.querySelector<HTMLElement>('[data-cell="price"]')!.click());
    expect(picked).toEqual([]);
  });

  // Catches: a press in a review that moves the market under it, because React hands the press on to the row.
  it('a press inside a dialog opened from a row leaves the market alone', async () => {
    await draw();
    const cell = rowsOf('venue-positions')[1]!.querySelector('td')!;
    const dialog = document.createElement('dialog');
    dialog.append(document.createElement('p'));
    cell.append(dialog);
    await act(async () => dialog.querySelector('p')!.click());
    expect(picked).toEqual([]);
    dialog.remove();
  });

  // Catches: a position or an order hidden without a word, so the trader thinks there is none.
  it('a table kept to one market says so and counts the rows it hides, on every tab', async () => {
    await draw({ only: 'ETH-PERP' });
    expect(rowsOf('venue-positions')).toHaveLength(1);
    expect(hidden()).toEqual(['Showing ETH only, 1 row hiddenShow every market']);
    await show('Open orders');
    expect(rowsOf('venue-open-orders')).toHaveLength(2);
    expect(hidden()).toEqual(['Showing ETH only, 2 rows hiddenShow every market']);
    await show('History');
    expect(rowsOf('venue-fills')).toHaveLength(1);
    expect(hidden()).toEqual(['Showing ETH only, 1 row hiddenShow every market']);
  });

  // Catches: a line about hidden rows on a table that hides none, or a switch that does nothing.
  it('a table of every market has no such line, and a desk that picks no rows has neither', async () => {
    await draw();
    expect(hidden()).toEqual([]);
    await draw({ only: 'ETH-PERP', picks: false });
    expect(hidden()).toEqual([]);
    expect(host.querySelector('[role="grid"]')).toBeNull();
  });
});
