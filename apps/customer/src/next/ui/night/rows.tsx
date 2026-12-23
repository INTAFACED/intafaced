/** Each row holds the same exact figures as its position sheet. */
import { memo, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { chartValue } from '../../../shared/chart-value';
import type { Order } from '../../night';
import type { Answer, NightRow, Nights } from '../../night/answer';
import { shortName } from '../../night/sums';
import { Coin } from './art';
import { cash, change, minus, price, quantity, stopWord, tone, way } from './say';

const headers = ['Position', 'Side', 'Worth', 'Open P&L', 'Price now', '24 h', 'Stop', 'Ring at', 'Forced close', 'Away', 'Hits'];
const Spark = memo(function Spark({ prices }: { prices: readonly number[] | undefined }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const g = ref.current?.getContext('2d');
    if (!g || !prices || prices.length < 2) return;
    const hi = Math.max(...prices);
    const span = hi - Math.min(...prices) || 1;
    g.clearRect(0, 0, 144, 36);
    g.lineWidth = 2;
    g.strokeStyle = prices.at(-1)! >= prices[0]! ? '#74e1aa' : '#ff9382';
    g.beginPath();
    prices.forEach((v, i) => g.lineTo((i * 144) / (prices.length - 1), 4 + (28 * (hi - v)) / span));
    g.stroke();
  }, [prices]);
  return !prices || prices.length < 2 ? null : <canvas width={144} height={36} aria-hidden="true" ref={ref} />;
});
interface Props {
  answer: Answer;
  nights: Nights | null;
  orders: readonly Order[];
  chosen: string | null;
  choose(id: string): void;
  clock: string;
  complete: boolean;
}
export function Rows({ answer: { rows, hold }, orders, chosen, choose, nights, clock, complete }: Props) {
  const [tab, show] = useState<'positions' | 'orders'>('positions');
  const positions = tab === 'positions';
  const names = rows.map((r) => shortName(r.market));
  return (
    <section id="ledger" className="separator" aria-label="Positions and waiting orders">
      <div className="ledger-head">
        <div className="tabs" role="group" aria-label="Show">
          <button type="button" aria-pressed={positions} onClick={() => show('positions')}>
            Positions <small>{complete ? rows.length : '—'}</small>
          </button>
          <button type="button" aria-pressed={!positions} onClick={() => show('orders')}>
            Waiting orders <small>{orders.length}</small>
          </button>
        </div>
      </div>
      {positions ? (
        <>
          {rows.length > 0 && (
            <div className="row header" aria-hidden="true">
              {headers.map((s, i) => (
                <span key={s} className={'c' + i}>
                  {s}
                </span>
              ))}
            </div>
          )}
          {rows.map((row) => (
            <Row
              key={row.market}
              row={row}
              chosen={chosen === row.market}
              choose={choose}
              duplicate={names.indexOf(shortName(row.market)) !== names.lastIndexOf(shortName(row.market))}
              hits={nights?.nights.length ? nights.touched[row.market] : undefined}
              prices={nights?.day[row.market]}
            />
          ))}
          {!complete && <p>Some positions have no current price. I can’t show their figures.</p>}
          {!rows.length && complete && <p className="no-rows">Nothing is open.</p>}
        </>
      ) : (
        <Orders orders={orders} />
      )}
      <div className="balance">
        <span>
          {positions ? (rows.length ? 'Hits count stops, targets and forced closes.' : '') : 'Prices show the trigger when there is one.'}
        </span>
        {rows.length > 0 && complete && (
          <span>
            Funding at today’s rate to {clock}
            <b className={tone(minus(hold))}>{cash(minus(hold), true)}</b>
          </span>
        )}
      </div>
    </section>
  );
}
interface RowProps {
  row: NightRow;
  duplicate: boolean;
  prices: readonly number[] | undefined;
  hits: number | undefined;
  chosen: boolean;
  choose(id: string): void;
}
const Row = memo(function Row({ row: r, duplicate, prices, hits, chosen, choose }: RowProps) {
  const name = shortName(r.market);
  const label = duplicate ? r.market : name;
  const stop = r.missing === null ? price(r.stop) : stopWord(r.missing);
  const side = (r.side === 'long' ? 'Long ' : 'Short ') + r.leverage + '×';
  const away = r.missing === null ? r.toStop : r.room;
  const target = r.missing === null ? 'stop' : 'forced close';
  const ring = price(r.ring?.price ?? null);
  const distance = way(away);
  const gain = cash(r.gain, true);
  return (
    <button
      type="button"
      className="row"
      aria-pressed={chosen}
      onClick={() => choose(r.market)}
      aria-label={`${label} ${side}, worth ${cash(r.value)}, open profit or loss ${gain}, price ${price(r.mark)}, 24 hours ${change(r.change24h)}, stop ${stop}, ring at ${ring}, forced close ${price(r.forced)}, distance to ${target} ${distance}, hits ${hits ?? 'unknown'}`}
    >
      <span className="instrument c0">
        <Coin name={name} />
        <b title={r.market}>{label}</b>
        <small>{side}</small>
      </span>
      <span className="c1">{side}</span>
      <span className="c2">{cash(r.value)}</span>
      <span className={'c3 ' + tone(r.gain)}>{gain}</span>
      <span className="c4 mark">
        <Spark prices={prices} />
        {price(r.mark)}
      </span>
      <span className={'c5 ' + tone(r.change24h)}>{change(r.change24h)}</span>
      <span className={'c6 ' + (r.missing ? 'amber' : '')}>{stop}</span>
      <span className={'c7 ' + (r.ring?.set ? 'amber' : '')}>{ring}</span>
      <span className="c8">{price(r.forced)}</span>
      <span className="c9" title={'Distance to ' + target}>
        <i style={{ '--share': Math.min(1, Math.sqrt(chartValue(away ?? '0'))) } as CSSProperties} />
        {distance}
      </span>
      <span className={'c10 ' + (hits ? 'amber' : 'dim')}>{hits ?? '—'}</span>
    </button>
  );
});

function Orders({ orders }: { orders: readonly Order[] }) {
  if (!orders.length) return <p className="no-rows">No waiting orders.</p>;
  return (
    <>
      <div className="order header" aria-hidden="true">
        <span>Market</span>
        <span>Side</span>
        <span>Size</span>
        <span>Price</span>
        <span>Kind</span>
        <span>Can open</span>
      </div>
      {orders.map((o) => (
        <div className="order" key={o.id}>
          <span className="instrument">
            <Coin name={shortName(o.market)} />
            <b>{o.market}</b>
          </span>
          <span>{o.side}</span>
          <span>
            <span className="sr">Size </span>
            {o.size === '0' ? 'Whole position' : quantity(o.size)}
          </span>
          <span>
            <span className="sr">Price </span>
            {price(o.price)}
          </span>
          <span>
            {o.kind}
            {o.limit && o.kind !== 'limit' ? ' limit' : ''}
          </span>
          <span className={o.canOpen ? 'amber' : ''}>{o.canOpen ? 'Can open' : o.closesOnly ? 'Close only' : 'Outside this check'}</span>
        </div>
      ))}
    </>
  );
}
