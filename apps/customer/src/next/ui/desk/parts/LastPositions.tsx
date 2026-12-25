/** The positions of the last visit, while the newest are read. One of them may be closed by now, so no row here closes, halves or protects anything. */
import type { Position } from '../../../plug';
import { base, cash, pct, price, tone, units, useMarket, useShell } from '../core';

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
      <td className={tone(r.profit)}>
        {cash(r.profit, true)} <span>{pct(r.share, 1)}</span>
      </td>
    </tr>
  );
}
export function LastPositions({ rows }: { rows: readonly Position[] }) {
  return (
    <table className="openPositions" aria-label="Positions at the last visit">
      <thead>
        <tr>
          <th>Market</th>
          <th>Size</th>
          <th className="extra">Value</th>
          <th className="entryPrice">Entry</th>
          <th>Mark</th>
          <th>
            Open P&amp;L<span className="roe"> / ROE</span>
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
