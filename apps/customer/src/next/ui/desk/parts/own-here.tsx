/** One's own limit orders in the book: which of them wait at each row, each to be seen, and each to be cancelled by itself. */
import { memo } from 'react';
import type { Dec, Market, MarketId, Order } from '../../../plug';
import { cmp, plain, sub, toStep } from '../../../base/dec';
import { Pop } from '../boxes/Pop';
import { Icon, price, units, usePlug, useShell } from '../core';
import { Tool } from '../look';
import './own-here.css';

type Here = ReadonlyMap<Dec, readonly Order[]>;
const NONE: Here = new Map();
/** One's own limit orders by market, sorted out once for each list of orders: both sides of the book ask for them on every tick. */
const byList = new WeakMap<readonly Order[], Map<MarketId, Order[]>>();
function limitsOf(all: readonly Order[], market: MarketId): readonly Order[] {
  let byMarket = byList.get(all);
  if (!byMarket) {
    byMarket = new Map();
    for (const o of all) {
      // One that waits for another order or for a price isn't in the book yet.
      if (o.kind !== 'limit' || !o.price || o.waitsFor || o.trigger) continue;
      const mine = byMarket.get(o.market);
      if (mine) mine.push(o);
      else byMarket.set(o.market, [o]);
    }
    byList.set(all, byMarket);
  }
  return byMarket.get(market) ?? [];
}
/** On one side of the book, by the price of the row they stand in: a joined row holds bids from its price up and asks from its price down, as the book itself joins them. */
export function ownHere(all: readonly Order[] | undefined, market: MarketId, side: Order['side'], step: Dec | undefined): Here {
  if (!all?.length) return NONE;
  const here = new Map<Dec, Order[]>();
  for (const o of limitsOf(all, market)) {
    if (o.side !== side) continue;
    const at = step ? toStep(o.price!, step, side === 'buy' ? 'floor' : 'ceil') : plain(o.price!),
      there = here.get(at);
    if (there) there.push(o);
    else here.set(at, [o]);
  }
  return here;
}
const left = (o: Order): Dec => (typeof o.filled === 'string' ? sub(o.size, o.filled) : o.filled.remaining);
const partly = (o: Order): boolean => typeof o.filled === 'string' && cmp(o.filled, '0') > 0;
const told = (o: Order, m: Market) =>
  `${o.side === 'buy' ? 'Buy' : 'Sell'} ${units(left(o))} ${m.base} at ${price(o.price, m)}` + (partly(o) ? `, of ${units(o.size)}` : '');
export const ownSays = (orders: readonly Order[], m: Market) =>
  orders.length === 1 ? 'Your order: ' + told(orders[0]!, m) : `Your ${orders.length} orders`;

/** Beside the row's price: a cross for one order, and for several how many, with each of them behind it. */
export const OwnHere = memo(function OwnHere({ orders, m }: { orders: readonly Order[]; m: Market }) {
  const { review, popup } = useShell(),
    watching = usePlug().mode === 'watching',
    [only] = orders,
    cancel = (some: readonly Order[]) => review({ do: 'cancel', orders: some.map((o) => o.id), market: m.id });
  if (orders.length === 1 && only) {
    if (watching) return null;
    const label = 'Cancel your order: ' + told(only, m);
    return (
      <button type="button" className="ownHere" aria-label={label} title={label} onClick={() => cancel([only])}>
        <Icon name="close" size={8} />
      </button>
    );
  }
  return (
    <Pop className="ownHere" kind="ownPop" label={`Your ${orders.length} orders here`} face={orders.length > 9 ? '9+' : orders.length}>
      {(close) => (
        <>
          <small className="popName">Your {orders.length} orders here</small>
          {orders.map((o) => (
            <div className="ownLine" key={o.id}>
              <span className={o.side === 'buy' ? 'pos' : 'neg'}>{o.side === 'buy' ? '▲' : '▼'}</span>
              <button
                type="button"
                disabled={watching}
                title="Change order"
                onClick={() => {
                  close();
                  popup({ edit: o });
                }}
              >
                {price(o.price, m)}
              </button>
              <span data-own>
                {units(left(o))}
                {partly(o) && <small> / {units(o.size)}</small>}
              </span>
              {!watching && (
                <Tool
                  name="close"
                  label={'Cancel ' + told(o, m)}
                  click={() => {
                    close();
                    cancel([o]);
                  }}
                />
              )}
            </div>
          ))}
          {!watching && (
            <button
              type="button"
              className="dangerAction"
              onClick={() => {
                close();
                cancel(orders);
              }}
            >
              Cancel all {orders.length}
            </button>
          )}
        </>
      )}
    </Pop>
  );
});
