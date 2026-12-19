import * as React from 'react';
import { clsx } from 'clsx';

export type BookLevel = { readonly price: string; readonly amount: string; readonly depth?: string };
export type BookSide = 'bid' | 'ask';
type Marks = Record<`data-${string}`, string | undefined>;

export type BookLadderProps = {
  asks: readonly BookLevel[];
  bids: readonly BookLevel[];
  formatPrice: (value: string) => string;
  formatAmount: (value: string) => string;
  labels: {
    caption: string;
    price: string;
    amount: string;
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
      </tr>
    );
  };
  return (
    <table className={clsx('lt-book', className)}>
      <caption className="lit-sr">{labels.caption}</caption>
      <thead>
        <tr>
          <th scope="col">{labels.price}</th>
          <th scope="col">{labels.amount}</th>
        </tr>
      </thead>
      <tbody className="lt-book-asks">{[...asks].reverse().map((l) => row(l, 'ask'))}</tbody>
      <tbody className="lt-book-mid">
        {last !== undefined ? (
          <tr className="lt-book-last">
            <td className="lt-book-price lt-num">
              {onPickLast ? (
                <button
                  type="button"
                  className="lt-book-last-price"
                  aria-label={labels.pickLast?.(formatPrice(last))}
                  onClick={() => onPickLast(last)}
                  {...lastMarks}
                >
                  {formatPrice(last)}
                </button>
              ) : (
                <span className="lt-book-last-price" {...lastMarks}>
                  {formatPrice(last)}
                </span>
              )}
            </td>
            <td className="lt-book-last-label">{labels.last}</td>
          </tr>
        ) : null}
        <tr>
          <th scope="row">{labels.spread}</th>
          <td className="lt-num">{spread ?? '—'}</td>
        </tr>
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
