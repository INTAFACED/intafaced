import { useResizeObserver, useWhenSet } from '../../../../shared/outside';
import { UNKNOWN } from '../../../../data';
import { useRef } from 'react';
import { Button, type BookLadderProps } from '@intafaced/ui/lit';
import { formatAmount, parseAmount } from '../../../../shared/money';
import { perpsChartCopy } from '../perps/chart-copy';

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
  function centre() {
    const viewport = scroll.current,
      mark = mid.current;
    if (!viewport || !mark) return;

    const visible = viewport.clientHeight;
    const head = viewport.querySelector('thead')?.offsetHeight ?? 0;
    // Centre the spread on whole levels so the sticky heading never cuts through the first price.
    const row = viewport.querySelector<HTMLElement>('tr[data-book-side]')?.offsetHeight;
    const above = Math.max(0, (visible - head - mark.offsetHeight) / 2);
    viewport.scrollTop = mark.offsetTop - head - (row ? Math.floor(above / row) * row : above);
  }
  useResizeObserver(scroll, centre);
  useWhenSet(asks.length + '/' + bids.length, centre);
  function rows(levels: typeof asks, side: 'ask' | 'bid') {
    const list = depthTotals(levels);
    if (side === 'ask') list.reverse();
    return list.map(({ level, total }) => {
      const price = formatPrice(level.price);
      const style = { '--lt-depth': level.depth ?? '0' } as React.CSSProperties;
      return (
        <tr key={side + level.price} data-book-side={side} style={style} {...props.rowMarks?.(level, side)}>
          <td {...props.priceMarks}>
            <Button
              tone="bare"
              type="button"
              aria-label={labels.pick?.(price, side, level)}
              onClick={() => props.onPick?.(level.price, side)}
            >
              {price}
            </Button>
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
                <Button
                  tone="bare"
                  type="button"
                  {...props.lastMarks}
                  aria-label={labels.pickLast?.(formatPrice(last))}
                  onClick={() => props.onPickLast?.(last)}
                >
                  {formatPrice(last)}
                </Button>
              </td>
              <td colSpan={2}>{labels.last}</td>
            </tr>
          )}
          <tr>
            <th scope="row">{labels.spread}</th>
            <td colSpan={2}>{spread ?? UNKNOWN}</td>
          </tr>
        </tbody>
        <tbody>{rows(bids, 'bid')}</tbody>
      </table>
    </div>
  );
}
