// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Known, Order, Plug, Quote } from '../../plug.ts';
import type { Alert, Alerts, Asset, Board, Figures, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Tiles } from './tiles.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('./small.tsx', () => ({ Small: () => null, useSinceTone: () => undefined }));

const partial = <T,>(value: Partial<T>): T => value as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const all = [
  'BTC',
  'ETH',
  'SOL',
  'HYPE',
  'NEAR',
  'LINK',
  'ADA',
  'SP500',
  'GOLD',
  'CL',
  'XYZ100',
  'EUR',
  'SILVER',
  'AAPL',
  'TSLA',
  'MSFT',
].map((id) => partial<Asset>({ id, symbol: id, name: id, main: id + '-PERP', markets: [id + '-PERP'] }));
const rows = (week: string) => known(partial<Board>({ rows: Object.fromEntries(all.map((a) => [a.id, partial<Figures>({ week })])) }));

// Catches: a market is present in the DOM, but after the four slots shown on a laptop (#20314).
test('a saved list arriving after examples takes the first four slots on Home after Skip and on a new visit', async () => {
  vi.useFakeTimers();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const list = cell<readonly string[]>(),
    assets = cell(known(all)),
    board = cell(rows('0.1'));
  const orders = cell<readonly Order[]>(known([])),
    alerts = cell(known(partial<Alerts>({ list: [] })));
  const visit = () =>
    partial<Plug>({
      markets: cell(known([])),
      quotes: cell(known({})),
      quote: () => cell(known(partial<Quote>({ mark: '100' }))),
      watchlist: { ...list, set: () => undefined },
      orders,
      daily: partial<MarketsPart>({
        assets,
        board,
        alerts: partial<MarketsPart['alerts']>(alerts),
        asset(id) {
          const now = assets.read();
          const a = 'value' in now && now.value.find((x) => x.id === id || x.main === id);
          return a ? cell(known(a)) : cell<Asset>();
        },
      }),
    });
  const first = () =>
    [...host.querySelectorAll('.watch > .tile:nth-child(-n+4) .t-top b .fits > span:first-child')].map((el) => el.textContent);
  const show = async (plug: Plug, begins: boolean) => {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Tiles many={9} mine={new Set()} begins={begins} />
        </HouseIs.Provider>,
      ),
    );
    await act(async () => vi.advanceTimersByTimeAsync(501));
  };
  const follow = (ids: string[]) => act(async () => list.set(known(ids.map((id) => id + '-PERP'))));
  const saved = ['BTC', 'ETH', 'SOL', 'HYPE'];
  try {
    const home = visit();
    await show(home, false);
    expect(first()).toHaveLength(4);
    await follow(saved);
    await show(home, true);
    expect(first()).toEqual(saved);

    await act(async () => root.render(null));
    list.set({ is: 'loading' });
    const reload = visit();
    await show(reload, true);
    expect(first()).not.toContain('HYPE');
    await follow(saved);
    expect(first()).toEqual(saved);
    await act(async () => board.set(rows('0.3')));
    expect(first()).toEqual(saved);

    await follow(['HYPE', 'SOL', 'ETH', 'BTC']);
    expect(first()).toEqual(['HYPE', 'SOL', 'ETH', 'BTC']);
    // Another person on the same page. The saved choices arrive after the old ones leave.
    await act(async () => list.set({ is: 'loading' }));
    expect(first()).not.toContain('HYPE');
    await follow(['NEAR']);
    expect(first()[0]).toBe('NEAR');
    expect(first()).not.toContain('HYPE');
    await show(reload, false);
    await act(async () => orders.set(known([partial<Order>({ market: 'LINK-PERP', price: '99' })])));
    expect(first().slice(0, 2)).toEqual(['LINK', 'NEAR']);
    await act(async () =>
      alerts.set(known(partial<Alerts>({ list: [partial<Alert>({ state: 'watching', market: 'ADA-PERP', price: '98' })] }))),
    );
    expect(first().slice(0, 3)).toEqual(['LINK', 'ADA', 'NEAR']);
    await act(async () => assets.set(known(all.filter((a) => a.id !== 'NEAR'))));
    expect(first()).not.toContain('NEAR');
    await act(async () => assets.set(known(all.filter((a) => a.id !== 'HYPE'))));
    expect(first().slice(0, 3)).toEqual(['LINK', 'ADA', 'NEAR']);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
  }
});
