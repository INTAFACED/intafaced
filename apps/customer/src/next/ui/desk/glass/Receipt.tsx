/** What an order of the account in this browser became, in the same two lines. It leaves by itself: the desk behind it shows all of it. */
import { useEffect, useRef, useState } from 'react';
import { cmp } from '../../../base/dec';
import { stopCap } from '../../../base/stop-words';
import type { Draft, Outcome, Reviewed } from '../../../plug';
import { base, Icon, makes, price, units } from '../core';
import { Return } from './Return';

/** Long enough to read two lines. */
const STAYS_MS = 2600;
/** The second click of a double click on "Place order" lands here and does nothing. */
const BLIND_MS = 600;
/** A limit order that stands in the book whole: nothing of it filled yet, and the exchange named it. */
export const isWaiting = (d: Draft, out: Extract<Outcome, { result: 'accepted' }>): boolean =>
  (d.do === 'open' || d.do === 'close') && d.kind === 'limit' && cmp(out.filled, '0') === 0 && out.orders.length > 0;
export function GlassReceipt({
  out,
  sealed,
  close,
}: {
  out: Extract<Outcome, { result: 'accepted' }>;
  sealed: Reviewed;
  close: () => void;
}) {
  const { draft: d, preview: v } = sealed,
    [born] = useState(() => performance.now()),
    [held, hold] = useState(false),
    shut = useRef(close);
  shut.current = close;
  useEffect(() => {
    if (held) return;
    const t = setTimeout(() => shut.current(), STAYS_MS);
    return () => clearTimeout(t);
  }, [held]);
  const market = 'market' in d && d.market ? d.market : '',
    at = out.price ? ' at ' + price(out.price) : '';
  const [title, says] = isWaiting(d, out)
    ? [
        `Order placed: ${d.do === 'open' && d.side === 'short' ? 'sell' : d.do === 'open' ? 'buy' : 'close'} ${v.size ? units(v.size) + ' ' : ''}${base(market)}${'price' in d && d.price ? ' at ' + price(d.price) : ''}`,
        'It waits in Open orders' +
          (d.do !== 'open' ? '' : d.stop === 'none' ? ' · No stop' : ` · ${stopCap(d.side)} ${price(d.stop)} is set when it fills`),
      ]
    : d.do === 'open'
      ? [
          `${d.side === 'long' ? 'Bought' : 'Sold'} ${units(out.filled)} ${base(market)}${at}`,
          d.stop === 'none' ? 'It has no stop.' : `${stopCap(d.side)} ${price(d.stop)} is set`,
        ]
      : d.do === 'close'
        ? [
            `Closed ${units(out.filled)} ${base(market)}${at}`,
            out.left
              ? `${units(out.left.size)} ${base(market)} still open`
              : v.earns
                ? `About ${makes(v.earns.amount)} after fees`
                : 'Nothing is open there any more',
          ]
        : ['Stop saved', d.do === 'protect' && cmp(d.stop, '0') > 0 ? `It stands at ${price(d.stop)}` : ''];
  return (
    <div className="glassReceipt" role="status" onPointerEnter={() => hold(true)} onPointerLeave={() => hold(false)}>
      <div className="glassSays">
        <Icon name="check" size={15} />
        <p>{title}</p>
      </div>
      <div className="glassDoes">
        <small>{says}</small>
        <button
          type="button"
          autoFocus
          onClick={() => {
            if (performance.now() - born > BLIND_MS) close();
          }}
        >
          Done <Return />
        </button>
      </div>
    </div>
  );
}
