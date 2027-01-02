import type { Draft, Preview } from '../../../plug';
import { add, cmp } from '../../../base/dec';
import { waitingSize } from '../../../base/waiting-size';
import { moment } from '../../../base/moment';
import { waitingAtStop } from '../protection';
import { base, makes, Pair, units, useFeed, useMarket, useNow, usePlug, useShell } from '../core';
import { newYork, nyTime, usListed } from '../../../base/sessions';

/** Orders at the exchange only. Exit guards and unfilled reduce-only
 * orders cannot add exposure, and a partial fill is already in Positions. */
export function Exposure({ draft: d, preview: v, id, busy }: { draft: Draft | null; preview: Preview | null; id: string; busy?: boolean }) {
  const p = usePlug(),
    m = useMarket(id),
    orders = useFeed(p.orders),
    positions = useFeed(p.positions),
    { review, popup } = useShell();
  const now = useNow(30000),
    session = newYork(now);
  const stock = m?.group === 'stock',
    known = stock && usListed.has(m.base) && !!session.next;
  // New York's hours are the calendar's; every other home market's come with the market. A reopening that is over says nothing about now.
  const home = m?.home && (m.home.opens === null || m.home.opens > now) ? m.home : null;
  const exchange = stock && (known ? !session.open : !home?.open);
  const row = positions.is === 'known' ? positions.value.find((r) => r.market === id) : undefined;
  const side = (d?.do === 'open' && !d.closesOnly) || d?.do === 'ladder' ? d.side : null;
  const pending =
    side && orders.is === 'known'
      ? orders.value.filter(
          (o) =>
            o.market === id &&
            o.side === (side === 'long' ? 'buy' : 'sell') &&
            !o.closesOnly &&
            !o.waitsFor &&
            o.role !== 'stop' &&
            o.role !== 'target' &&
            cmp(waitingSize(o), '0') > 0,
        )
      : [];
  const amount = add(...pending.map(waitingSize));
  const total =
    v?.size && positions.is === 'known' ? add(amount, v.size, row ? (row.side === side ? row.size : '-' + row.size) : '0') : null;
  const grows = !!side && !!total && cmp(total, '0') > 0 && pending.length > 0;
  // What those would lose until the stop: the figure beside the stop counts only what is open and this order.
  const more = grows ? waitingAtStop(pending, v?.exits?.stop) : null;
  if (!exchange && !grows) return null;
  return (
    <div className="exposure">
      {exchange &&
        (known ? (
          <Pair name="New York closed">
            <small>Opens {nyTime(session.next)} ET</small>
          </Pair>
        ) : (
          <Pair name="Home exchange">
            <small>{!home ? 'Hours unknown' : home.opens === null ? 'Off hours' : 'Off hours · opens ' + moment(home.opens, now)}</small>
          </Pair>
        ))}
      {grows && (
        <>
          <Pair name={units(amount) + ' ' + base(id) + ' already waiting'}>
            <b>{units(total)} in total</b>
          </Pair>
          {more && (
            <Pair name="If those fill, at your stop">
              <span className="neg">{makes(more)} more</span>
            </Pair>
          )}
          <button
            type="button"
            disabled={busy}
            className="dangerAction"
            onClick={() => {
              // A cancellation gets a separate ordinary review. Never send the addition with it.
              popup(null);
              review({ do: 'cancel', orders: pending.map((o) => o.id) });
            }}
          >
            Cancel those
          </button>
        </>
      )}
    </div>
  );
}
