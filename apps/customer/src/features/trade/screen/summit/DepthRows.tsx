import { memo, type CSSProperties } from 'react';
import { Button } from '@intafaced/ui/lit';
import type { DepthSide } from './depth-rows';

export const ROW_REM = 1.5;
export const HEAD_REM = 1.375;
export const MIDDLE_REM = 2;

const shareStyle = (share: string): CSSProperties & Record<`--${string}`, string> => ({ '--dp-share': share });

export interface BookRowProps {
  side: DepthSide;
  price: string;
  priceWords: string;
  size: string;
  exact: string;
  total: string | null;
  share: string;
  mine: string | null;
  showMine: boolean;
  entry: string | null;
  best: boolean;
  label: string;
  verb: string;
}

export const BookRow = memo(function BookRow(row: BookRowProps) {
  return (
    <tr
      data-testid="perps-book-row"
      data-side={row.side}
      data-best={row.best || undefined}
      data-entry={row.entry ? '' : undefined}
      style={shareStyle(row.share)}
    >
      <td data-testid="perps-book-price">
        <Button
          tone="bare"
          className="dp-pick"
          type="button"
          tabIndex={row.best ? 0 : -1}
          aria-label={row.label}
          data-pick={row.side === 'ask' ? 'buy' : 'sell'}
          data-at={row.price}
        >
          {row.priceWords}
        </Button>
        {row.mine ? null : (
          <span className="dp-verb" aria-hidden="true">
            {row.verb}
          </span>
        )}
      </td>
      {row.showMine ? (
        <td className="dp-mine" data-testid={row.mine ? 'perps-book-mine' : undefined}>
          {row.mine ?? (row.entry ? <span className="dp-entry">{row.entry}</span> : null)}
        </td>
      ) : null}
      <td data-testid="perps-book-amount" data-size={row.exact}>
        {row.size}
      </td>
      {row.total === null ? null : <td data-testid="perps-book-total">{row.total}</td>}
    </tr>
  );
});

export const EmptyRow = ({ words }: { words?: string }) =>
  words ? (
    <tr data-empty="words">
      <td colSpan={4}>{words}</td>
    </tr>
  ) : (
    <tr data-empty="" aria-hidden="true">
      <td colSpan={4} />
    </tr>
  );

export interface LadderCell {
  size: string | null;
  share: string;
  mine: string | null;
  label: string;
  verb: string;
}
export interface LadderRowProps {
  price: string;
  priceWords: string;
  side: DepthSide | 'gap';
  best: DepthSide | null;
  last: string | null;
  entry: string | null;
  entryLane: 'buy' | 'sell' | null;
  tabbable: boolean;
  buySize: string | null;
  buyShare: string;
  buyMine: string | null;
  buyLabel: string;
  buyVerb: string;
  sellSize: string | null;
  sellShare: string;
  sellMine: string | null;
  sellLabel: string;
  sellVerb: string;
}

export const LadderRow = memo(function LadderRow(row: LadderRowProps) {
  const cell = (pick: 'buy' | 'sell') => {
    const buy = pick === 'buy';
    const mine = buy ? row.buyMine : row.sellMine;
    return (
      <td data-lane={pick} data-testid="perps-book-amount" style={shareStyle(buy ? row.buyShare : row.sellShare)}>
        <Button
          tone="bare"
          className="dp-pick"
          type="button"
          tabIndex={row.tabbable && buy ? 0 : -1}
          aria-label={buy ? row.buyLabel : row.sellLabel}
          data-pick={pick}
          data-at={row.price}
        >
          <span>{buy ? row.buySize : row.sellSize}</span>
        </Button>
        {mine ? (
          <span className="dp-mine" data-testid="perps-book-mine">
            {mine}
          </span>
        ) : row.entry && row.entryLane === pick ? (
          <span className="dp-entry">{row.entry}</span>
        ) : (
          <span className="dp-verb" aria-hidden="true">
            {buy ? row.buyVerb : row.sellVerb}
          </span>
        )}
      </td>
    );
  };
  return (
    <tr data-testid="perps-book-row" data-side={row.side} data-best={row.best ?? undefined} data-entry={row.entry ? '' : undefined}>
      {cell('buy')}
      <th scope="row" data-testid="perps-book-price" data-last={row.last ? '' : undefined}>
        {row.priceWords}
        {row.last ? <span className="lit-sr"> {row.last}</span> : null}
      </th>
      {cell('sell')}
    </tr>
  );
});
