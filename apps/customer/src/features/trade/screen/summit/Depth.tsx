import { useLayoutEffect, useRef } from 'react';
import type { BookLadderProps } from '@intafaced/ui/lit';
import { formatAmount, parseAmount } from '../../../../shared/money';
import { perpsChartCopy } from '../perps/chart-copy';

// Sum best price first on both sides. Only the display order of the asks reverses.
export function depthTotals(levels: BookLadderProps['asks']) {
  let total = 0n;
  return levels.map((level) => {
    total += parseAmount(level.amount);
    return { level, total: formatAmount(total) };
  });
}
export function Depth(props: BookLadderProps) {
  const { asks, bids, labels, formatPrice, formatAmount: quantity, last, spread } = props;
  const { t } = perpsChartCopy.useCopy();
  const scroll = useRef<HTMLDivElement>(null);
  const mid = useRef<HTMLTableSectionElement>(null);
  useLayoutEffect(() => {
    const viewport = scroll.current,
      mark = mid.current;
    if (!viewport || !mark) return;
    const centre = () => {
      const visible = viewport.clientHeight;
      const head = viewport.querySelector('thead')?.offsetHeight ?? 0;
      viewport.scrollTop = mark.offsetTop - (visible + head - mark.offsetHeight) / 2;
    };
    centre();
    const observer = new ResizeObserver(centre);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [asks.length, bids.length]);
  function rows(levels: typeof asks, side: 'ask' | 'bid') {
    const list = depthTotals(levels);
    if (side === 'ask') list.reverse();
    return list.map(({ level, total }) => {
      const price = formatPrice(level.price);
      const style = { '--lt-depth': level.depth ?? '0' } as React.CSSProperties;
      return (
        <tr key={side + level.price} data-book-side={side} style={style} {...props.rowMarks?.(level, side)}>
          <td {...props.priceMarks}>
            <button type="button" aria-label={labels.pick?.(price, side, level)} onClick={() => props.onPick?.(level.price, side)}>
              {price}
            </button>
          </td>
          <td {...props.amountMarks}>{quantity(level.amount)}</td>
          <td>{quantity(total)}</td>
        </tr>
      );
    });
  }
  return (
    <div className="sm-depth" ref={scroll}>
      <table aria-label={labels.caption}>
        <thead>
          <tr>
            <th scope="col">{labels.price}</th>
            <th scope="col">{labels.amount}</th>
            <th scope="col">{t('Total')}</th>
          </tr>
        </thead>
        <tbody>{rows(asks, 'ask')}</tbody>
        <tbody ref={mid} className="sm-mid">
          {last !== undefined && (
            <tr>
              <td>
                <button
                  type="button"
                  {...props.lastMarks}
                  aria-label={labels.pickLast?.(formatPrice(last))}
                  onClick={() => props.onPickLast?.(last)}
                >
                  {formatPrice(last)}
                </button>
              </td>
              <td colSpan={2}>{labels.last}</td>
            </tr>
          )}
          <tr>
            <th scope="row">{labels.spread}</th>
            <td colSpan={2}>{spread ?? '—'}</td>
          </tr>
        </tbody>
        <tbody>{rows(bids, 'bid')}</tbody>
      </table>
    </div>
  );
}
