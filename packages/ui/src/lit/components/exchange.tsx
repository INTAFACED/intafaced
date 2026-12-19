import * as React from 'react';
import { clsx } from 'clsx';
import { UNKNOWN } from './b2-values.js';

export type BookLevel = { readonly price: string; readonly amount: string; readonly depth?: string; readonly total?: string };
export type BookSide = 'bid' | 'ask';
type Marks = Record<`data-${string}`, string | undefined>;

export type BookLadderProps = {
  asks: readonly BookLevel[];
  bids: readonly BookLevel[];
  formatPrice: (value: string) => string;
  formatAmount: (value: string) => string;
  formatTotal?: (value: string) => string;
  labels: {
    caption: string;
    price: string;
    amount: string;
    total?: string;
    spread: string;
    last?: string;
    pick?: (price: string, side: BookSide, level: BookLevel) => string;
    pickLast?: (price: string) => string;
  };
  last?: string;
  lastMarks?: Marks;
  spread?: React.ReactNode;
  onPick?: (price: string, side: BookSide) => void;
  onPickLast?: (price: string) => void;
  rowMarks?: (level: BookLevel, side: BookSide) => Marks;
  priceMarks?: Marks;
  amountMarks?: Marks;
  className?: string;
};

export function BookLadder({
  asks,
  bids,
  formatPrice,
  formatAmount,
  formatTotal,
  labels,
  spread,
  last,
  lastMarks,
  onPick,
  onPickLast,
  rowMarks,
  priceMarks,
  amountMarks,
  className,
}: BookLadderProps) {
  const row = (level: BookLevel, side: BookSide) => {
    const style: React.CSSProperties & Record<`--${string}`, string> = { '--lt-depth': level.depth ?? '0' };
    return (
      <tr key={`${side}:${level.price}`} className="lt-book-row" data-book-side={side} style={style} {...rowMarks?.(level, side)}>
        <td className="lt-book-price lt-num" {...priceMarks}>
          {onPick ? (
            <button
              type="button"
              className="lt-book-pick"
              onClick={() => onPick(level.price, side)}
              aria-label={labels.pick?.(formatPrice(level.price), side, level)}
            >
              {formatPrice(level.price)}
            </button>
          ) : (
            formatPrice(level.price)
          )}
        </td>
        <td className="lt-book-amount lt-num" {...amountMarks}>
          {formatAmount(level.amount)}
        </td>
        {labels.total ? (
          <td className="lt-book-total lt-num">{level.total ? (formatTotal ?? formatAmount)(level.total) : UNKNOWN}</td>
        ) : null}
      </tr>
    );
  };
  const lastPrice = (price: string) =>
    onPickLast ? (
      <button
        type="button"
        className="lt-book-last-price lt-last-pick"
        aria-label={labels.pickLast?.(formatPrice(price))}
        onClick={() => onPickLast(price)}
        {...lastMarks}
      >
        {formatPrice(price)}
      </button>
    ) : (
      <span className="lt-book-last-price" {...lastMarks}>
        {formatPrice(price)}
      </span>
    );
  const apart = spread ?? UNKNOWN;
  const spreadCell = (
    <td className="lt-book-spread lt-num" colSpan={2}>
      {labels.spread} {apart}
    </td>
  );
  return (
    <table className={clsx('lt-book', className)} data-columns={labels.total ? 3 : undefined}>
      <caption className="lit-sr">{labels.caption}</caption>
      <thead>
        <tr>
          <th scope="col">{labels.price}</th>
          <th scope="col">{labels.amount}</th>
          {labels.total ? <th scope="col">{labels.total}</th> : null}
        </tr>
      </thead>
      <tbody className="lt-book-asks">{[...asks].reverse().map((l) => row(l, 'ask'))}</tbody>
      <tbody className="lt-book-mid">
        {last !== undefined ? (
          <tr className="lt-book-last">
            <td className="lt-book-price lt-num">
              {labels.total && labels.last ? <span className="lit-sr">{labels.last} </span> : null}
              {lastPrice(last)}
            </td>
            {labels.total ? spreadCell : <td className="lt-book-last-label">{labels.last}</td>}
          </tr>
        ) : null}
        {labels.total && last !== undefined ? null : (
          <tr>
            <th scope="row">{labels.spread}</th>
            <td className="lt-num" colSpan={labels.total ? 2 : undefined}>
              {apart}
            </td>
          </tr>
        )}
      </tbody>
      <tbody className="lt-book-bids">{bids.map((l) => row(l, 'bid'))}</tbody>
    </table>
  );
}

export type TapePrint = {
  readonly id: string;
  readonly price: string;
  readonly amount: string;
  readonly side: 'buy' | 'sell' | null;
  readonly time: string;
};

export type TradeTapeProps = {
  prints: readonly TapePrint[];
  formatPrice: (value: string) => string;
  formatAmount: (value: string) => string;
  labels: { caption: string; time: string; price: string; amount: string; side: (side: TapePrint['side']) => string };
  onPick?: (price: string) => void;
  rowMarks?: (print: TapePrint) => Marks;
  priceMarks?: Marks;
  amountMarks?: Marks;
  className?: string;
};

export function TradeTape({
  prints,
  formatPrice,
  formatAmount,
  labels,
  onPick,
  rowMarks,
  priceMarks,
  amountMarks,
  className,
}: TradeTapeProps) {
  return (
    <table className={clsx('lt-tape', className)}>
      <caption className="lit-sr">{labels.caption}</caption>
      <thead>
        <tr>
          <th scope="col">{labels.price}</th>
          <th scope="col">{labels.amount}</th>
          <th scope="col">{labels.time}</th>
        </tr>
      </thead>
      <tbody>
        {prints.map((p) => (
          <tr key={p.id} className="lt-tape-row" data-taker={p.side ?? 'unknown'} {...rowMarks?.(p)}>
            <td className="lt-tape-price lt-num" {...priceMarks}>
              {onPick ? (
                <button type="button" className="lt-book-pick" onClick={() => onPick(p.price)}>
                  {formatPrice(p.price)}
                </button>
              ) : (
                formatPrice(p.price)
              )}
            </td>
            <td className="lt-num" {...amountMarks}>
              {formatAmount(p.amount)}
            </td>
            <td className="lt-num lt-tape-time">
              {p.time}
              <span className="lit-sr"> {labels.side(p.side)}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
