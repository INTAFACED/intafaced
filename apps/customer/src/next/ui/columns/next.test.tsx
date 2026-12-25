// @vitest-environment happy-dom
/** What comes next, from a TEST account. No other market event arrives between the reads. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Account, Known, Order, Owned, Plug, Position } from '../../plug.ts';
import type { Alert, Alerts, Asset, MarketsPart } from '../../plug/markets.ts';
import { asked, useAskedTime } from '../glass/asked.tsx';
import { useLines as glassLines } from '../glass/home.tsx';
import { useLines as phoneLines } from '../phone/home.tsx';
import { NextIs } from '../glass/stage-lists.tsx';
import { Soonest } from './below.tsx';
import { soon } from './home.tsx';
import { useKept } from './kept.ts';
import { HouseIs, type House } from './kit.tsx';
import { Next } from './lists.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(fields: Partial<T>) => fields as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });

// Catches: the same list denying a stop on the phone while Glass still checks (#17964).
// An empty orders list alone says nothing about a coin stop, a position's exits or an alert.
test.each([
  ['phone', Next],
  ['Glass', NextIs],
] as const)('%s only announces an empty list once every available source has answered', (_, Page) => {
  const orders = cell<readonly Order[]>(),
    positions = cell<readonly Position[]>(known([])),
    owned = cell<readonly Owned[]>(),
    alerts = cell<Alerts>(),
    none = cell(known([])),
    daily = partial<MarketsPart>({
      alerts: partial<MarketsPart['alerts']>(alerts),
      asset: () => cell<Asset>(),
      assets: none,
      find: () => [],
    }),
    plug = partial<Plug>({
      orders,
      positions,
      owned,
      daily,
      account: cell<Account>(),
      who: cell(known({ as: 'person' as const, name: null, blocked: null })),
      quotes: cell(known({})),
      markets: none,
      events: none,
      holdings: none,
      holds: none,
      dangers: none,
    }),
    box = document.createElement('div'),
    root = createRoot(box),
    empty = () => /no stop/i.test(box.textContent!),
    useLines = Page === Next ? phoneLines : glassLines,
    render = (account: Plug) =>
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug: account })}>
            <article>
              <Page />
            </article>
            <aside>
              <Soonest most={4} />
            </aside>
            {account.daily && <Home />}
            {account.daily && <Question />}
          </HouseIs.Provider>,
        ),
      );
  function Home() {
    useLines(plug);
    return (
      <section>
        {soon(plug)
          .map((x) => x.name)
          .join()}
      </section>
    );
  }
  function Question() {
    const text = 'what are my alerts?',
      current = useAskedTime(plug, text),
      answer = useKept([current], () => asked(plug, text, false));
    return (
      <output>
        {answer?.title}
        {answer?.lines[0]?.words}
      </output>
    );
  }
  try {
    render(plug);
    expect(empty()).toBe(false);
    act(() => orders.set(known([])));
    act(() => alerts.set(known(partial<Alerts>({ list: [] }))));
    expect(empty()).toBe(false);
    const coin = partial<Owned>({ asset: 'ETH', market: 'ETH-USDC', stopsRead: 'unknown' });
    act(() => owned.set(known([coin])));
    expect(empty()).toBe(false);
    act(() => owned.set(known([])));
    expect(empty()).toBe(true);
    act(() => positions.set(known([partial<Position>({ market: 'ETH-PERP', guardsRead: 'old' })])));
    expect(empty()).toBe(false);
    act(() => positions.set(known([])));
    for (const source of [positions, orders, owned]) {
      act(() => source.set({ is: 'old', at: 0, value: [] }));
      expect(empty()).toBe(false);
      act(() => source.set({ is: 'unknown', why: 'No answer.' }));
      expect(empty()).toBe(false);
      act(() => source.set(known([])));
      expect(empty()).toBe(true);
    }
    const stop = { orderId: 'stop', trigger: '3200', result: null, open: null };
    act(() => owned.set(known([{ ...coin, stopsRead: 'known', stop }])));
    for (const el of box.querySelectorAll('article,aside,section')) expect(el.textContent).toMatch(/ETH.*stop/i);
    act(() => owned.set(known([])));
    const answer = () => box.querySelector('output')?.textContent;
    expect(answer()).toMatch(/no price alert/i);
    act(() => alerts.set({ is: 'old', at: 0, value: partial<Alerts>({ list: [] }) }));
    expect(empty()).toBe(false);
    expect(answer()).not.toMatch(/no price alert/i);
    const alert = partial<Alert>({ id: 'one', market: 'ETH-PERP', price: '4000', state: 'watching' });
    act(() => alerts.set(known(partial<Alerts>({ list: [alert] }))));
    for (const el of box.querySelectorAll('article,aside,section')) expect(el.textContent).toContain('ETH');
    expect(answer()).toContain('ETH');
    // Some engines do not support coin stops or alerts at all.
    render(partial<Plug>({ orders, positions, markets: plug.markets, quotes: plug.quotes }));
    expect(empty()).toBe(true);
  } finally {
    act(() => root.unmount());
  }
});
