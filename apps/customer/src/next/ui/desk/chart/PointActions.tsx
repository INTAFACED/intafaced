import type { Draft, Order, Position } from '../../../plug';
import { cash, tone, usePlug, useQuote, useShell } from '../core';
import { atPoint, endWords } from './point';

export function PointActions({ row, price, waiting }: { row: Position; price: string; waiting: readonly Order[] }) {
  const p = usePlug(),
    { review } = useShell(),
    q = useQuote(row.market);
  const at = q.is === 'known' ? atPoint(p, row, price, q.value.mark, waiting) : null;
  if (!at) return null;
  const action = (text: string, draft: Draft, value: string) => (
    <button type="button" onClick={() => review(draft)}>
      {text}
      <span className={tone(value)}>{cash(value, true)}</span>
    </button>
  );
  return (
    <div className="pointActions">
      <small>Est. after fees</small>
      {at.all && action(endWords(at), at.all.draft, at.all.makes)}
      {at.more && (
        <small className="warn">
          Your waiting {row.side === 'long' ? 'buys' : 'sells'} add {cash(at.more, true)}
        </small>
      )}
      {at.half && action('Take half', at.half.draft, at.half.makes)}
    </div>
  );
}
