/**
 * A public account that somebody borrowed, on the desk. The question they asked on Home goes on here, about the same trade and
 * the same percent (`Plug.borrowed`), and its answer is the same sum. The line that says whose it isn't is `LookOnly.tsx`.
 */
import { useMemo } from 'react';
import { abs, cmp } from '../../../base/dec';
import { still } from '../../../base/known';
import { byLoss, distanceAsked, moveOf, percentAsked } from '../../../base/trade-risk';
import { Percent } from '../../first/percent.tsx';
import type { Dec, Live, Market, Position } from '../../../plug';
import type { Asked } from '../../../plug/copy';
import { cash, tone, useFeed, usePlug, val } from '../core';
import './borrowed.css';

const FIRST: Asked = { market: null, move: null, all: false };
const NOTHING_ASKED: Live<Asked> = still<Asked>({ is: 'known', value: FIRST, at: 0 });
export function useAsked(): [Asked, (part: Partial<Asked>) => void] {
  const asked = usePlug().borrowed?.asked,
    now = val(useFeed(asked ?? NOTHING_ASKED)) ?? FIRST;
  return [now, (part) => asked?.set({ ...now, ...part })];
}

/** What each trade makes if its own price moves against it, for its row. Null: this isn't a borrowed account. */
export function useAgainst(positions: readonly Position[] | undefined): { percent: number; of: ReadonlyMap<string, Dec | null> } | null {
  const p = usePlug(),
    [{ move }] = useAsked(),
    percent = percentAsked(move),
    on = !!p.borrowed;
  return useMemo(
    () =>
      on ? { percent, of: new Map(byLoss(p.whatIf, positions ?? [], percent).map(({ trade, change }) => [trade.market, change])) } : null,
    [on, p, positions, percent],
  );
}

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
      {ends === 'liquidation' ? <small className="warn">It is closed by force on the way. The exchange may keep more.</small> : null}
    </div>
  );
}
