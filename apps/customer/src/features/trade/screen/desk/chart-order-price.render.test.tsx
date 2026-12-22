// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OrderIntent, VenueMarket } from '../../venue-api';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { DeskViewProvider } from '../futures/desk-view';
import { fakeHost } from '../futures/exit-lines-host.test-util';
import { VenueChartOrders } from './VenueChartOrders';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const asked: OrderIntent[] = [];
const api = {
  preview: (_owner: string, intent: OrderIntent) => {
    asked.push(intent);
    return Promise.resolve({ ok: false, reason: 'refused', code: 'TEST', message: 'TEST stops here' });
  },
};

let host: HTMLDivElement;
let root: Root;
let market: VenueMarket;
beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-19T10:00:00.000Z') });
  const recorded = await recordedVenueAccount('J-cex-spot-01-hl-venue');
  market = { ...recorded.markets.find((m) => m.kind === 'spot')!, tickSize: '0.01', lotSize: '0.1', priceSignificantFigures: 5 };
  asked.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const field = (label: string) =>
  [...document.querySelectorAll<HTMLInputElement>('form input')].find((i) => i.labels?.[0]?.textContent?.includes(label))!;
const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const submit = () =>
  act(async () => {
    document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(10);
  });

// Catches: an order placed from the chart at a price with a sixth significant figure, which the venue refuses; only a market with the venue's own finer tick shows it.
it('a price picked on the chart is the nearest one the venue takes, and one typed between two is refused before it is asked for', async () => {
  const chart = { ...fakeHost(), tickSize: market.tickSize };
  act(() =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-1', api: {} }}>
        <TestVenueProvider api={api}>
          <DeskViewProvider value={{ hideBalances: false }}>
            <VenueChartOrders
              host={chart}
              market={market}
              venueName="TEST Venue"
              movesPostOnly
              owner="0x1111111111111111111111111111111111111111"
              openOrders={[]}
              run={vi.fn()}
              resend={vi.fn()}
              onPlaced={vi.fn()}
              onChanged={vi.fn()}
            />
          </DeskViewProvider>
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
  act(() => void chart.element.dispatchEvent(new MouseEvent('contextmenu', { clientX: 10, clientY: 4000 - 2950.37 })));
  act(() => document.querySelector<HTMLElement>('[role="menuitem"]')!.click());
  expect(field('Limit price').value).toBe('2950.4');
  type(field('Amount'), '1');
  await submit();
  expect(asked.map((o) => o.price)).toEqual(['2950.4']);
  type(field('Limit price'), '2950.37');
  await submit();
  expect(asked).toHaveLength(1);
  expect(document.body.textContent).toContain('tick size 0.1');
});
