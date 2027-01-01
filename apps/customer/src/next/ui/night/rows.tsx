import { memo, useState } from 'react';
import type { Order } from '../../night';
import type { Answer, NightRow, Nights, Reason } from '../../night/answer';
import { stopCap, stopNoun } from '../../base/stop-words.ts';
import { parse, shortName } from '../../night/sums';
import { Coin, Icon } from './art';
import { Repair } from './missing';
import { Key, Prices, Ruler, RulerHead } from './prices';
import { cash, change, minus, price, quantity, stopWord, tone, way } from './say';

interface Props {
  answer: Answer;
  nights: Nights | null;
  orders: readonly Order[];
  chosen: string | null;
  choose(id: string): void;
  clock: string;
  complete: boolean;
  old: boolean;
  repairs: readonly Reason[];
}
/** What could cost most stands first, and above all the trade that the answer names. */
function worstFirst({ rows, badNight }: Answer, named: string | null | undefined): readonly NightRow[] {
  const cost = ({ market }: NightRow) => parse(badNight?.each[market] ?? '0');
  const late = ({ market, missing }: NightRow) => (market === named ? 0 : missing ? 1 : 2);
  return [...rows].sort((a, b) => late(a) - late(b) || (cost(a) > cost(b) ? -1 : cost(a) < cost(b) ? 1 : 0));
}
export function Rows({ answer, orders, chosen, choose, nights, clock, complete, old, repairs }: Props) {
  const [tab, show] = useState<'positions' | 'orders'>('positions');
  const positions = tab === 'positions';
  const { rows, hold, line, badNight } = answer;
  const ordered = worstFirst(answer, repairs[0]?.market);
  const names = rows.map((r) => shortName(r.market));
  const canShow = (r: Reason) => positions && rows.some((row) => row.market === r.market);
  return (
    <section id="ledger" aria-label="Positions and waiting orders">
      <div className="ledger-head">
        <div className="tabs" role="group" aria-label="Show">
          <button type="button" aria-pressed={positions} onClick={() => show('positions')}>
            Positions <small>{complete ? rows.length : '—'}</small>
          </button>
          <button type="button" aria-pressed={!positions} onClick={() => show('orders')}>
            Waiting orders <small>{orders.length}</small>
          </button>
        </div>
        {old ? (
          <b className="amber">Last reading · prices may be old</b>
        ) : (
          positions &&
          rows.length > 0 && <small className="scale-label">Dashed line · mark &nbsp; &nbsp; Move against you · log scale</small>
        )}
        {positions && rows.length > 0 && complete && !old && (
          <small className="funding">
            Funding at today’s rate to {clock} <b className={tone(minus(hold))}>{cash(minus(hold), true)}</b>
          </small>
        )}
      </div>
      {repairs
        .filter((r) => !canShow(r))
        .map((reason) => (
          <Repair key={reason.id} reason={reason} line={line} />
        ))}
      {positions ? (
        <>
          {rows.length > 0 && (
            <div className="row header" aria-hidden="true">
              <span>Position</span>
              <span>Value / Unrealized PnL</span>
              <span className="wide">Entry</span>
              <span className="history">{old ? '' : 'Hourly closes'}</span>
              <span>{old ? 'Last mark' : 'Mark'} / 24h</span>
              <RulerHead />
              <span>
                <Key kind="stop" /> {'Stop loss'}
              </span>
              <span>Bad night</span>
              <span>
                <Key kind="forced" /> Liq. price
              </span>
              <span className="wide">{old ? 'Last funding' : <>Funding to {clock}</>}</span>
              <span className="wide" title={`Nights with a stop loss, take profit or liquidation`}>
                Hits
              </span>
              <span />
            </div>
          )}
          {ordered.map((row) => {
            const issues = repairs.filter((r) => r.market === row.market);
            return (
              <article key={row.market} className={issues.length ? 'problem' : ''}>
                <Row
                  row={row}
                  chosen={chosen === row.market}
                  choose={choose}
                  duplicate={names.indexOf(shortName(row.market)) !== names.lastIndexOf(shortName(row.market))}
                  hits={nights?.nights.length ? nights.touched[row.market] : undefined}
                  prices={nights?.day[row.market]}
                  pending={!nights || nights.reading.includes(row.market)}
                  old={old}
                  night={old ? undefined : badNight?.each[row.market]}
                />
                {issues.map((reason) => (
                  <Repair key={reason.id} reason={reason} line={line} />
                ))}
              </article>
            );
          })}
          {!complete && <p className="waiting">Some positions have no current price. I can’t show their figures.</p>}
          {!rows.length && complete && <p className="waiting">{old ? 'Nothing was open at the last reading.' : 'Nothing is open.'}</p>}
        </>
      ) : (
        <>
          <Orders orders={orders} />
          {orders.length > 0 && <p className="order-note">Prices show the trigger when there is one.</p>}
        </>
      )}
    </section>
  );
}
interface RowProps {
  row: NightRow;
  duplicate: boolean;
  prices: readonly number[] | undefined;
  hits: number | undefined;
  pending: boolean;
  chosen: boolean;
  choose(id: string): void;
  old: boolean;
  /** What a bad night could take from this one. */
  night: string | undefined;
}
const Row = memo(function Row({ row: r, duplicate, prices, hits, chosen, choose, old, pending, night }: RowProps) {
  const name = shortName(r.market);
  const label = duplicate ? r.market : name;
  const stop = r.missing !== null ? stopWord(r.missing, r.side) : price(r.stop);
  const side = (r.side === 'long' ? 'Long ' : 'Short ') + r.leverage + '×';
  const gain = cash(r.gain, true);
  return (
    <button
      type="button"
      className="row"
      disabled={old}
      aria-pressed={chosen}
      onClick={() => choose(r.market)}
      aria-label={`${label} ${side}, worth ${cash(r.value)}, open profit or loss ${gain}, ${night === undefined ? '' : `a bad night could cost ${cash(night)}, `}${old ? 'last ' : ''}price ${price(r.mark)}, 24 hours ${change(r.change24h)}, ${stopNoun(r.side)} ${stop}, distance ${way(r.toStop)}, liquidation price ${price(r.forced)}, distance ${way(r.room)}, hits ${hits ?? 'unknown'}`}
    >
      <span className="pair instrument">
        <span>
          <b title={r.market}>{label}</b>{' '}
          <span className={r.side === 'long' ? 'up' : 'dn'}>
            {r.side === 'long' ? '↗' : '↘'} {side}
          </span>
        </span>
        <small>
          {quantity(r.size)} {name}
        </small>
      </span>
      <span className="pair money">
        <b>{cash(r.value)}</b>
        <span className={tone(r.gain)}>{gain}</span>
      </span>
      <span className="pair wide">
        <b>{price(r.entry)}</b>
      </span>
      <span className="history">
        {pending ? <span className="dim">{old ? 'Last reading' : 'Reading past prices…'}</span> : <Prices values={prices} mark={r.mark} />}
      </span>
      <span className="pair mark">
        <b>{price(r.mark)}</b>
        <span className={tone(r.change24h)}>{change(r.change24h)}</span>
      </span>
      <Ruler row={r} />
      <span className="pair level-stop">
        <small className="label">
          <Key kind="stop" /> {stopCap(r.side)}
        </small>
        <b className={r.missing ? 'amber' : ''}>{stop}</b>
        <small>{r.missing && r.stop !== null ? price(r.stop) : way(r.toStop)}</small>
      </span>
      <span className="pair level-night">
        <small className="label">Bad night</small>
        <b>{night === undefined ? '—' : cash(minus(night))}</b>
      </span>
      <span className="pair level-close">
        <small className="label">
          <Key kind="forced" /> Liq. price
        </small>
        <b className={r.forced === null ? 'dim' : ''}>{r.forced === null ? 'Not quoted' : price(r.forced)}</b>
        <small>{way(r.room)}</small>
      </span>
      <span className={'wide ' + tone(minus(r.hold))}>{cash(minus(r.hold), true)}</span>
      <span className="wide">{hits ?? '—'}</span>
      <span className="chevron">
        <Icon of="right" size={14} />
      </span>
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
