import { cmp } from '../../../base/dec';
import type { Draft, Order, Position } from '../../../plug';
import { cash, tone, usePlug, useQuote, useShell } from '../core';
import { coverage, waitingAtStop } from '../protection';
import { exitAt } from './marks';

/** Reprice the exit itself. whatIf observes the existing stop on the way,
 * which is a different answer from replacing that stop. */
export function PointActions({ row, price, waiting }: { row: Position; price: string; waiting: readonly Order[] }) {
  const p = usePlug(),
    { review } = useShell(),
    market = row.market,
    q = useQuote(market);
  if (
    p.mode === 'watching' ||
    q.is !== 'known' ||
    cmp(price, q.value.mark) === 0 ||
    row.guardsRead === 'old' ||
    row.guardsRead === 'unknown'
  )
    return null;
  const stop = exitAt(row, price, q.value.mark) === 'stop';
  const exit = coverage(row, stop ? 'stop' : 'target');
  const full: Draft = { do: 'protect', market, stop: stop ? price : 'keep', target: stop ? 'keep' : price };
  const half: Draft = { do: 'close', market, kind: 'limit', price, share: '0.5' };
  const result = p.preview(full),
    net = result.fromEntry;
  const targetFirst = exit.full && exit.trigger && cmp(price, exit.trigger) * (row.side === 'long' ? 1 : -1) >= 0;
  const part = !stop && !targetFirst ? p.preview(half) : null;
  const take = !result.problems.some((x) => x.weight === 'stops') && net != null && exit.trigger !== price;
  const split = part && part.effect === 'shrinks' && !part.problems.some((x) => x.weight === 'stops') ? part.fromEntry : null;
  if (!take && !split) return null;
  const action = (text: string, draft: Draft, value: string) => (
    <button type="button" onClick={() => review(draft)}>
      {text}
      <span className={tone(value)}>{cash(value, true)}</span>
    </button>
  );
  const more = stop ? waitingAtStop(waiting, price) : null;
  return (
    <div className="pointActions">
      <small>Est. after fees</small>
      {take && action(stop ? 'Stop here' : cmp(net, '0') > 0 ? 'Take profit' : 'Close here', full, net)}
      {take && more && (
        <small className="warn">
          Your waiting {row.side === 'long' ? 'buys' : 'sells'} add {cash(more, true)}
        </small>
      )}
      {split && action('Take half', half, split)}
    </div>
  );
}
