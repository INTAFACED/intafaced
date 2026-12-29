/**
 * A public account that somebody borrowed, on the desk. The question they asked on Home goes on here, about the same trade and
 * the same percent (`Plug.borrowed`), and its answer is the same sum. The line that says whose it isn't is `LookOnly.tsx`.
 */
import { useMemo } from 'react';
import { still } from '../../../base/known';
import { byLoss, percentAsked } from '../../../base/trade-risk';
import { later, Waits } from '../../columns/later.tsx';
import type { Dec, Live, Market, Position } from '../../../plug';
import type { Asked } from '../../../plug/copy';
import { useFeed, usePlug, val } from '../core';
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

const Moves = later<{ m: Market; trade: Position }>(() => import('./IfItMoves').then((it) => it.IfItMoves));
/** What the trade in front would make at another price. Only a borrowed account has this line, so it comes with one, and its place is kept until then. */
export function IfItMoves(is: { m: Market; trade: Position }) {
  const way = Moves.useWay(true);
  if (way.is) return <way.is {...is} />;
  return (
    <div className="ifMoves">
      {way.failed ? (
        <Waits way={way} />
      ) : (
        <>
          <p>If {is.m.base} moves…</p>
          <small>From now, before fees</small>
        </>
      )}
    </div>
  );
}
