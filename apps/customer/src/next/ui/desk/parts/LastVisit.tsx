/**
 * What was open and what rested at the last visit, while the newest can't be told. Its time stands in the head of the list. One of them may be gone by
 * now, so no row here closes, halves, protects, changes or cancels anything.
 */
import { madeInCents } from '../../../base/total.ts';
import type { ReactNode } from 'react';
import type { Known, Order, Position } from '../../../plug';
import { base, calmly, cash, doneAt, pct, price, tone, units, useMarket, useShell } from '../core';

/** `table`: false where there was nothing. That is said as what it was then, never as an empty account. */
export function LastVisit({ now, none, table }: { now: Known<unknown>; none: string; table: ReactNode }) {
  const why = now.is === 'unknown' ? calmly(now.why) : null;
  return (
    <>
      {table}
      {(why || !table) && (
        <div className="pending">
          <span className="muted">{[table ? null : `${none} then.`, why].filter(Boolean).join(' ')}</span>
        </div>
      )}
    </>
  );
}

function Row({ row: r }: { row: Position }) {
  const { market, go } = useShell(),
    m = useMarket(r.market);
  return (
    <tr className={market === r.market ? 'selected' : ''}>
      <td>
        <button className="marketLink" onClick={() => go('desk', r.market)}>
          <b>{base(r.market)}</b>
          <small className={r.side === 'long' ? 'pos' : 'neg'}>
            {r.side === 'long' ? '▲ Long' : '▼ Short'} {r.leverage}×
          </small>
        </button>
      </td>
      <td>
        {units(r.size)} {base(r.market)}
      </td>
      <td className="extra">{cash(r.value)}</td>
      <td className="entryPrice">{price(r.entry, m)}</td>
      <td>{price(r.mark, m)}</td>
      <td className={tone(madeInCents(r))}>
        {cash(madeInCents(r), true)} <span>{pct(r.share, 1)}</span>
      </td>
    </tr>
  );
}
export function LastPositions({ rows }: { rows: readonly Position[] }) {
  return (
    <table className="openPositions" data-last aria-label="Positions at the last visit">
      <thead>
        <tr>
          <th>Market</th>
          <th>Size</th>
          <th className="extra">Value</th>
          <th className="entryPrice">Entry</th>
          <th>Mark</th>
          <th>
            Unrealized PnL<span className="roe"> / ROE</span>
            <small> before fees</small>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <Row key={r.market} row={r} />
        ))}
      </tbody>
    </table>
  );
}
function OrderThen({ row: r }: { row: Order }) {
  const { market, go } = useShell(),
    m = useMarket(r.market);
  return (
    <tr className={market === r.market ? 'selected' : ''}>
      <td>
        <button onClick={() => go('desk', r.market)}>
          <b>{base(r.market)}</b>
        </button>
      </td>
      <td className={r.side === 'buy' ? 'pos' : 'neg'}>{r.side === 'buy' ? '▲ Buy' : '▼ Sell'}</td>
      <td className="capitalize">
        {r.role === 'entry' && r.kind === 'stop' ? 'Stop entry' : r.kind}
        {r.waitsFor ? ' · Waiting' : ''}
      </td>
      <td>{price(r.trigger ?? r.price, m)}</td>
      <td>{typeof r.filled === 'string' ? units(r.size) : `${units(r.filled.remaining)} left`}</td>
      <td>{typeof r.filled === 'string' ? units(r.filled) : 'Unknown'}</td>
      <td>{r.closesOnly ? 'Yes' : 'No'}</td>
      <td>{r.undated ? 'Unknown' : doneAt(r.at)}</td>
    </tr>
  );
}
export function LastOrders({ rows }: { rows: readonly Order[] }) {
  return (
    <table className="openOrders" data-last aria-label="Open orders at the last visit">
      <thead>
        <tr>
          {['Market', 'Side', 'Type', 'Price', 'Size', 'Filled', 'Reduce only', 'Placed'].map((l) => (
            <th key={l}>{l}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <OrderThen key={r.id} row={r} />
        ))}
      </tbody>
    </table>
  );
}
