import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { Book, Dec, Market, Plug, Side } from '../../../plug';
import { add, cmp, div, min, mul } from '../../../base/dec';
import { compact, number, Pair, State, useFeed, usePlug, val } from '../core';

const sizes = ['25000', '100000', '500000', '1000000'],
  ladders = [sizes, ['5000', '25000', '100000', '250000'], ['5000', '10000', '50000', '100000'], ['1000', '5000', '10000', '25000']];
/** Sizes this book can answer: in a thin market a million says nothing three times over. Chosen once for each market, so no row jumps. */
function ladder(book: Book) {
  const worth = (side: Book['asks']) => add('0', ...side.map((l) => mul(l.price, l.size, 'floor'))),
    seen = min(worth(book.asks), worth(book.bids));
  return ladders.find((l) => cmp(mul(l[3]!, '1.2', 'floor'), seen) <= 0) ?? ladders[3]!;
}
/** A preview is the only fallback when the engine has no depth study. Check the entire
 * quote size, since a partial fill can have zero slippage and still leave most of it behind. */
type Cost = Dec | null;
function bps(p: Plug, m: Market, book: Book, side: Side, amount: Dec): Cost {
  const cost = book.slippageBps?.[amount];
  if (cost) return cost[side === 'long' ? 'buy' : 'sell'];
  if (!m.open || !(side === 'long' ? book.asks : book.bids).length) return null;
  const v = p.preview({ do: 'open', market: m.id, side, size: { in: 'quote', amount }, kind: 'market', stop: 'none', target: 'none' });
  if (!v.price || !v.value || v.slippage == null || cmp(v.value, '0') <= 0) return null;
  if (cmp(add(v.value, mul(v.price, m.sizeStep, 'ceil')), amount) < 0) return null;
  return mul(div(v.slippage, v.value, 'half-up'), '10000', 'half-up');
}
/** A size the prices in sight can't fill has no figure: a dash, and the reason behind it. */
const say = (v: Cost | undefined) =>
  v === undefined ? (
    ''
  ) : v === null ? (
    <span className="muted" title="More than the prices in sight can fill">
      –
    </span>
  ) : (
    number(v, 2)
  );
export const DepthCost = memo(function DepthCost({ m }: { m: Market }) {
  const p = usePlug(),
    s = useFeed(useMemo(() => p.book(m.id), [p, m.id]));
  const data = val(s);
  // Eight whole orders walked through the book: after the picture and once a second, never in the press that opens a market.
  const [study, show] = useState<{ id: string; sizes: readonly Dec[]; rows: readonly (readonly [Dec, Cost, Cost])[] } | null>(null),
    now = useRef({ m, data, live: false }),
    last = useRef(0),
    waits = useRef(0);
  now.current = { m, data, live: s.is === 'known' };
  const mine = study?.id === m.id;
  useEffect(() => {
    if (!data || s.is !== 'known' || waits.current) return;
    waits.current = window.setTimeout(
      () => {
        waits.current = 0;
        const { m, data, live } = now.current;
        if (!data || !live) return;
        last.current = Date.now();
        show((was) => {
          const sizes = was?.id === m.id ? was.sizes : ladder(data);
          const rows = sizes.map((n) => [n, bps(p, m, data, 'long', n), bps(p, m, data, 'short', n)] as const);
          // While an order waits for its answer nothing can be tried in this market: what was just measured stays.
          return was?.id === m.id && rows.every((r) => r[1] === null && r[2] === null) ? was : { id: m.id, sizes, rows };
        });
      },
      mine ? Math.max(0, last.current + 1000 - Date.now()) : 60,
    );
  }, [p, m, data, s.is, mine]);
  useEffect(
    () => () => {
      window.clearTimeout(waits.current);
      waits.current = 0;
    },
    [],
  );
  const rows = s.is !== 'known' ? null : mine ? study!.rows : sizes.map((n) => [n, undefined, undefined] as const);
  // What a size costs in this market nobody can say here: then the question isn't asked eight times.
  const said = rows?.filter(([, buy, sell]) => buy !== null || sell !== null);
  if (said && !said.length) return null;
  // A replay has the prices of that time and no book: nothing is on its way.
  if (!said && p.replayAt !== undefined) return null;
  return (
    <div className="slips">
      <Pair name={<b>Slippage</b>}>
        <small>{s.is === 'known' ? 'Est. in bps' : <State of={s} />}</small>
      </Pair>
      {said ? (
        <table>
          <thead>
            <tr>
              <th>Size</th>
              <th>Buy</th>
              <th>Sell</th>
            </tr>
          </thead>
          <tbody>
            {said.map(([amount, buy, sell]) => (
              <tr key={amount}>
                <td data-open>{compact(amount)}</td>
                <td>{say(buy)}</td>
                <td>{say(sell)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <small>Waiting for depth</small>
      )}
    </div>
  );
});
