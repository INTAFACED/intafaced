import { abs, cmp } from '../../../base/dec';
import { distanceAsked, moveOf } from '../../../base/trade-risk';
import type { Market, Position } from '../../../plug';
import { Percent } from '../../first/percent.tsx';
import { cash, tone, usePlug } from '../core';
import { useAsked } from './Borrowed';

/** "If ETH falls 5%, this trade loses $2,140.18", for the trade in front. */
export function IfItMoves({ m, trade }: { m: Market; trade: Position }) {
  const p = usePlug(),
    [{ move }, ask] = useAsked(),
    distance = distanceAsked(move, trade),
    up = distance > 0 || (distance === 0 && trade.side === 'short');
  const { change, joins, ends } = moveOf(p.whatIf, trade, distance);
  const direction = change === null ? 0 : cmp(change, '0');
  return (
    <div className="ifMoves">
      <p>
        If {m.base}{' '}
        <button type="button" title="Turn it around" onClick={() => ask({ move: distance === 0 ? (up ? -5 : 5) : -distance })}>
          {up ? 'rises' : 'falls'}
        </button>{' '}
        <Percent label="Price change in percent" value={Math.abs(distance)} change={(n) => ask({ move: up ? n : -n })} />{' '}
        {change === null ? (
          'the result is unknown.'
        ) : (
          <>
            this trade {direction < 0 ? 'loses' : direction > 0 ? 'gains' : 'stays at'} <b className={tone(change)}>{cash(abs(change))}</b>
          </>
        )}
      </p>
      <small>
        From now, before fees
        {ends && ends !== 'liquidation' ? ` · ends at its ${ends}` : ''}
        {joins ? ` · ${joins} waiting ${joins === 1 ? 'order fills' : 'orders fill'} on the way` : ''}
      </small>
      {ends === 'liquidation' ? <small className="warn">It would be liquidated on the way. The exchange may keep more.</small> : null}
    </div>
  );
}
